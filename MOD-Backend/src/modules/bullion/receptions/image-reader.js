// "Create a reception from an image" (B24, 2026-12-17; reduced to the bars 2026-12-18). The user uploads photos,
// screenshots or PDFs of what the supplier or customer gave (a weigh slip, a handwritten note, an invoice, a
// screenshot of the old program). Claude reads ONLY the bars: the weight and the carat of each. Nothing else is
// read or filled (no supplier, date, density, water weight, prices, notes): the owner asked for just that.
// The result is a DRAFT: the New reception form gets its bars, the user checks every value and saves as usual.
// A printed total weight, when the paper has one, is read only to warn when the bars do not add up to it.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { can, PERMISSIONS } from '../../../permissions/permissions.js';
import { forbidden } from '../../../utils/errors.js';
import { writeAudit } from '../../../utils/audit.js';
import { aiLimiter, contentOf, readFilesFrom, readStructured, setAiClient, sniff } from '../../../utils/ai.js';

export { setAiClient, sniff };

// ---- what Claude must return ----------------------------------------------------------------------

// Nothing is nullable (Claude accepts at most 16 optional fields in a format): "not shown" is 0.
// normalizeReading turns the 0s back into null before the checks. A test keeps the format small.
const piece = z.object({
  weight_g: z.number(),
  karat: z.number(),
  uncertain: z.boolean(),
});
export const readingSchema = z.object({
  pieces: z.array(piece),
  stated_total_weight_g: z.number(),
});

/** The reading with "not shown" (0) as null. */
export function normalizeReading(r) {
  const none = (v) => (v === 0 || v === '' || v === undefined ? null : v);
  return {
    pieces: (r.pieces ?? []).map((p) => ({ weight_g: none(p.weight_g), karat: none(p.karat), uncertain: Boolean(p.uncertain) })),
    stated_total_weight_g: none(r.stated_total_weight_g),
  };
}

const SYSTEM = `You read papers and screens that come with gold or silver bullion delivered to a bullion trading company in West Africa. The papers are often in French, sometimes English: printed or typed invoices, a photo of a screen of an accounting program, a spreadsheet, or a handwritten note lying beside the bars.

Return ONLY the bars: for each bar its weight in grams and its carat. Nothing else.

Rules:
- One entry in "pieces" per bar (ingot, lingot, barre) or table row, in the order shown. If the paper shows only a total and no individual bars, return no pieces.
- weight_g is the weight of the bar in grams ("Poids", "Poids brut", "Pds", "Poid", "P", "P:"). Not the weight in water ("Eau", "Eaux"), not the pure weight ("Poids pur", "P.PURE"), not a total.
- karat is the carat of the bar ("Carat", "Car", "C"), a number up to 24, such as 22.50. If the paper gives one carat for the whole lot, use it on every bar. Do not use a purity per thousand (995, 999.9) as a carat.
- Numbers can use a comma or a dot as the decimal mark and spaces or dots as thousands separators ("568,04", "1 000,01", "1.137,32"). Return plain numbers: 568.04, 1000.01, 1137.32.
- Ignore everything else: names, dates, prices, rates, amounts, densities, water weights, pure weights, remarks.
- stated_total_weight_g is the total weight the paper prints for all the bars ("Poids Total", a written total). Never add the bars up yourself. Use 0 when no total is printed.
- When a bar's weight or carat is not shown or you cannot read it, use 0 for it. When you are not sure of a digit, still give your best reading and set uncertain to true on that bar.
- Several images belong to the same delivery: combine them and do not repeat a bar that appears on two images.`;

// ---- the model call -------------------------------------------------------------------------------

/** Reads files into a raw reading (used by the route and by the real-paper test script). */
export const askClaude = async (files) => {
  const content = [...contentOf(files), { type: 'text', text: 'Read the bars (weight and carat) on this delivery.' }];
  const { parsed, usage, model } = await readStructured({ system: SYSTEM, content, schema: readingSchema });
  return { reading: normalizeReading(parsed), usage, model };
};

// ---- turning the reading into a draft -------------------------------------------------------------

const TOTAL_TOLERANCE_G = 0.05;
const round3 = (n) => String(Number(n.toFixed(3)));

export function buildDraft(reading) {
  const warnings = [];
  const pieces = reading.pieces.map((p, i) => {
    const n = i + 1;
    const weight = p.weight_g != null && p.weight_g > 0 ? p.weight_g : null;
    const karat = p.karat != null && p.karat > 0 && p.karat <= 24 ? p.karat : null;
    let uncertain = Boolean(p.uncertain);
    if (weight == null) {
      uncertain = true;
      warnings.push({ code: 'NO_WEIGHT', piece: n, message: `Bar ${n}: no weight could be read.` });
    }
    if (p.karat != null && karat == null) {
      uncertain = true;
      warnings.push({ code: 'BAD_KARAT', piece: n, message: `Bar ${n}: the carat ${p.karat} is not between 0 and 24.` });
    } else if (karat == null) {
      warnings.push({ code: 'NO_KARAT', piece: n, message: `Bar ${n}: no carat could be read.` });
    }
    return { weight: weight == null ? null : round3(weight), karat: karat == null ? null : round3(karat), uncertain };
  });
  const sum = pieces.reduce((t, p) => t + (p.weight ? Number(p.weight) : 0), 0);
  const total = reading.stated_total_weight_g;
  if (total != null && pieces.length && Math.abs(sum - total) > TOTAL_TOLERANCE_G) {
    warnings.push({ code: 'TOTAL_MISMATCH', message: `The bars add up to ${sum.toFixed(2)} g but the paper states ${total} g. Check the weights.` });
  }
  if (!pieces.length) warnings.push({ code: 'NO_PIECES', message: 'No individual bars were found on the paper.' });
  return { pieces, stated_total_weight_g: total == null ? null : round3(total), warnings };
}

// ---- route (mounted at /bullion/receptions/read-image, before the reception routes) ---------------

const router = Router();
router.use(signedIn);
// Whoever can create a reception, or a purchase invoice (which can bring its own bars, 2026-12-19).
const mayRead = (req, _res, next) => {
  if (!can(req.user, PERMISSIONS.BULLION_RECEPTION_MANAGE, 'bullion') && !can(req.user, PERMISSIONS.BULLION_INVOICE_MANAGE, 'bullion')) throw forbidden();
  next();
};
router.post('/', mayRead, aiLimiter(), ...readFilesFrom({ maxFiles: 6, maxPdfMb: 20 }), async (req, res) => {
  const files = req.readFiles;
  const { reading, usage, model } = await askClaude(files);
  const draft = buildDraft(reading);
  await writeAudit(prisma, {
    userId: req.user.id,
    action: 'ai_read',
    tableName: 'bullion_reception',
    changes: { files: files.length, model, pieces: draft.pieces.length, input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null },
  });
  res.json({ data: draft });
});

export default router;
