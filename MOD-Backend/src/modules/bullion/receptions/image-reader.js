// "Create a reception from an image" (B24, 2026-12-17). The user uploads photos, screenshots or PDFs of what
// the supplier or customer gave (a weigh slip, a handwritten note, an invoice, a screenshot of the old
// program). Claude reads them and returns a DRAFT: date, supplier/customer name (with the best matches in
// our own list), agreed carat, and the bars (weight, carat, water weight, density). Nothing is saved here:
// the New reception form opens filled in, the user checks and corrects every value, then saves as usual.
// Prices, bases and amounts on the paper are not reception data; they come back as `notes`.
import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { writeAudit } from '../../../utils/audit.js';
import { AppError, badRequest } from '../../../utils/errors.js';

const MAX_FILES = 6;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // the API takes images up to 5 MB each
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

// ---- what Claude must return ----------------------------------------------------------------------

const piece = z.object({
  ref: z.string().nullable(),
  weight_g: z.number().nullable(),
  karat: z.number().nullable(),
  pure_weight_g: z.number().nullable(),
  eaux_g: z.number().nullable(),
  density: z.number().nullable(),
  uncertain: z.boolean(),
  note: z.string().nullable(),
});
export const readingSchema = z.object({
  document_kind: z.enum(['supplier_invoice', 'weigh_slip', 'handwritten_note', 'other']),
  document_date: z.string().nullable(),
  document_number: z.string().nullable(),
  transaction_label: z.string().nullable(),
  issuer_name: z.string().nullable(),
  party_name: z.string().nullable(),
  party_phone: z.string().nullable(),
  delivered_by_name: z.string().nullable(),
  metal: z.enum(['gold', 'silver']).nullable(),
  agreed_karat: z.number().nullable(),
  agreed_purity_ppt: z.number().nullable(),
  stated_bar_count: z.number().nullable(),
  stated_total_weight_g: z.number().nullable(),
  stated_total_pure_weight_g: z.number().nullable(),
  stated_total_eaux_g: z.number().nullable(),
  pieces: z.array(piece),
  notes: z.string().nullable(),
});

const SYSTEM = `You read papers and screens that come with gold or silver bullion delivered to a bullion trading company in West Africa, and you fill in a structured draft of a "reception" (the record of the bars received). The papers are often in French, sometimes English: printed or typed invoices, a photo of a screen of an accounting program, a spreadsheet, or a handwritten note lying beside the bars.

Rules:
- Read only what is on the paper. Never invent a value. If something is not shown or you cannot read it, use null.
- One entry in "pieces" per bar (ingot, lingot, barre) or table row, in the order shown. If the paper shows only a total and no individual bars, return no pieces and put the total in stated_total_weight_g.
- Weights are in grams. "Poids", "Poids brut", "Pds", "Poid", "P" or "P:" is the weight of the bar (weight_g). "Poids pur", "P.PURE" or "Fin" is the pure (fine) weight printed for the bar (pure_weight_g): copy it, do not calculate it. "Carat", "Car" or "C" is the karat, a number up to 24 such as 22.50 (karat). Do not confuse karat with purity per thousand (995, 999.9), which goes in agreed_purity_ppt.
- "Eau" or "Eaux" is the weight lost in water, in grams (eaux_g): copy the printed number. "Densité" or "Densite" or "D" is the density (density): copy it. Do not calculate either.
- Numbers can use a comma or a dot as the decimal mark and spaces or dots as thousands separators ("73 600,00", "205.473.755", "568,04", "1 359,01g"). Return plain numbers: 568.04, 73600, 205473755, 1359.01.
- Table columns can be in any order and can have other names. A row label such as "Barre 1", "Ref 3" or an "OP" number goes in ref.
- stated_bar_count is the count printed on the paper ("Nombre Barres", "NBR DE BARRES" with a number, "(3)"). It is a number the paper states, not the count of rows you see.
- stated_total_weight_g, stated_total_pure_weight_g and stated_total_eaux_g are the totals printed on the paper ("Poids Total", "Totaux", "Eaux Total", a written total). Never add the bars up yourself.
- agreed_karat is set only when ONE karat is stated for the whole delivery. If the bars show different karats, leave it null and put each karat on its bar.
- Base, "U/BASE", unit prices ("Prix unit."), rates, "Montant", "Total" in money, "BAMBARA", "Relicat", amounts paid and amounts written in words are prices and accounting, not reception data: never put them in pieces. Mention the important ones briefly in "notes", together with anything else notable (handwritten calculations, remarks), in the paper's language.
- Letterhead: the company printed at the top (name, address, phones, logo) is the one that issued the paper: put it in issuer_name. party_name is the supplier or customer named on the "Mr/Me", "Client", "Informations client" or "Fournisseur" line, or a name handwritten on a note, exactly as written (join the parts if the name is split over two cells, for example "STE FANTA" and "DIABY"). If there is no such line, use null. party_phone is the phone printed next to that name, not the letterhead's phones.
- transaction_label is the kind of document as printed ("ACHAT", "VENTE", "FACTURE D'ACHAT"). document_number is the document number as printed, with every part, for example "AC-261217-417" or "00-2026 5204".
- document_date is the date on the paper in YYYY-MM-DD. Read day/month/year unless the paper is clearly month first. If the year has two digits, assume 20xx.
- When you are not sure of a digit or word, still give your best reading but set uncertain to true on that bar and say why in its note.
- Several images belong to the same delivery: combine them into one reading and do not repeat a bar that appears on two images.
- metal is "gold" unless the paper clearly says silver ("argent").`;

// ---- the model call -------------------------------------------------------------------------------

let client = null;
/** For tests: replace the Claude client with a fake. */
export function setAiClient(fake) {
  client = fake;
}
function getClient() {
  if (client) return client;
  if (!env.ANTHROPIC_API_KEY) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'Reading images is not switched on yet: the Claude API key is missing on the server.');
  }
  client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 120_000 });
  return client;
}

async function askClaude(files) {
  const content = files.map((f) =>
    f.kind === 'pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.buffer.toString('base64') } }
      : { type: 'image', source: { type: 'base64', media_type: f.mime, data: f.buffer.toString('base64') } }
  );
  content.push({ type: 'text', text: 'Read this delivery and fill in the draft.' });
  let res;
  try {
    res = await getClient().beta.messages.parse({
      model: env.AI_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: env.AI_EFFORT, format: zodOutputFormat(readingSchema) },
      messages: [{ role: 'user', content }],
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err?.status === 429) throw new AppError(429, 'AI_BUSY', 'The reading service is busy. Try again in a minute.');
    if (err?.status === 401 || err?.status === 403) throw new AppError(503, 'AI_NOT_CONFIGURED', 'The Claude API key on the server was refused.');
    console.error('Claude image reading failed:', err?.status, err?.message);
    throw new AppError(502, 'AI_FAILED', 'The image could not be read. Try again, or enter the reception by hand.');
  }
  if (res.stop_reason === 'refusal') throw new AppError(422, 'AI_REFUSED', 'The image could not be read. Enter the reception by hand.');
  if (!res.parsed_output) throw new AppError(502, 'AI_FAILED', 'The image could not be read. Try again, or enter the reception by hand.');
  return { reading: res.parsed_output, usage: res.usage, model: res.model ?? env.AI_MODEL };
}

// ---- turning the reading into a draft -------------------------------------------------------------

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const round = (n, d) => (n == null || !Number.isFinite(n) ? null : String(Number(n.toFixed(d))));

/** Best matches for the names (and phone) read from the paper among our active suppliers/customers: { id, name, party_code, score 0-1 }. */
export async function matchParties(names, phone, db = prisma) {
  const list = (Array.isArray(names) ? names : [names]).filter(Boolean);
  const tail = digits(phone).slice(-8);
  const tokensOf = list.map((n) => [...new Set(words(n))]).filter((t) => t.length);
  if (!tokensOf.length && tail.length < 8) return [];
  const base = { is_active: true, approval_status: { not: 'rejected' } };
  const pick = { id: true, name: true, party_code: true, phone: true };
  const all = [...new Set(tokensOf.flat())];
  const byName = all.length ? await db.party.findMany({ where: { ...base, OR: all.map((w) => ({ name: { contains: w, mode: 'insensitive' } })) }, select: pick, take: 80 }) : [];
  // phone numbers are stored with spaces and signs, so they are compared by their digits
  const byPhone = tail.length >= 8 ? (await db.party.findMany({ where: { ...base, phone: { not: null } }, select: pick, take: 5000 })).filter((p) => digits(p.phone).endsWith(tail)) : [];
  const rows = [...new Map([...byName, ...byPhone].map((p) => [p.id, p])).values()];
  const scored = rows.map((p) => {
    const have = new Set(words(p.name));
    let score = 0;
    for (const tokens of tokensOf) {
      const hit = tokens.filter((w) => have.has(w) || [...have].some((h) => h.startsWith(w) || w.startsWith(h))).length;
      score = Math.max(score, hit / tokens.length);
    }
    if (tail.length >= 8 && digits(p.phone).endsWith(tail)) score = Math.max(score, 0.95);
    return { id: p.id, name: p.name, party_code: p.party_code, score: Number(score.toFixed(2)) };
  });
  return scored.filter((p) => p.score >= 0.5).sort((x, y) => y.score - x.score || x.name.localeCompare(y.name)).slice(0, 5);
}

// How far the figures on a paper may differ before we say they do not agree (rounding on the paper).
const PURE_TOLERANCE_G = 0.06;
const DENSITY_TOLERANCE = 0.02;
const TOTAL_TOLERANCE_G = 0.05;

export function buildDraft(reading, matches) {
  const warnings = [];
  const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });
  const pieces = reading.pieces.map((p, i) => {
    const n = i + 1;
    const karat = p.karat != null && p.karat > 0 && p.karat <= 24 ? p.karat : null;
    const w = p.weight_g != null && p.weight_g > 0 ? p.weight_g : null;
    const eaux = p.eaux_g != null && p.eaux_g > 0 ? p.eaux_g : null;
    let density = p.density != null && p.density > 0 ? p.density : null;
    let uncertain = p.uncertain || w == null;
    if (p.karat != null && karat == null) {
      uncertain = true;
      warn('BAD_KARAT', `Bar ${n}: the carat ${p.karat} is not between 0 and 24.`, { piece: n });
    }
    if (p.weight_g == null) warn('NO_WEIGHT', `Bar ${n}: no weight could be read.`, { piece: n });
    // the printed pure weight must agree with weight x carat / 24
    if (w != null && karat != null && p.pure_weight_g != null) {
      const expected = (w * karat) / 24;
      if (Math.abs(expected - p.pure_weight_g) > PURE_TOLERANCE_G) {
        uncertain = true;
        warn('PURE_MISMATCH', `Bar ${n}: ${w} g at ${karat} carat should be ${expected.toFixed(2)} g pure, but the paper shows ${p.pure_weight_g} g. A weight or carat may be misread.`, { piece: n });
      }
    }
    // density = weight / eaux (the weight lost in water)
    if (w != null && eaux != null) {
      if (eaux >= w) {
        uncertain = true;
        warn('BAD_EAUX', `Bar ${n}: the water figure ${eaux} is not smaller than the weight ${w}.`, { piece: n });
      } else if (density != null && Math.abs(w / eaux - density) > DENSITY_TOLERANCE) {
        uncertain = true;
        warn('DENSITY_MISMATCH', `Bar ${n}: ${w} / ${eaux} gives a density of ${(w / eaux).toFixed(4)}, but the paper shows ${density}. A figure may be misread.`, { piece: n });
      } else if (density == null) density = Number((w / eaux).toFixed(4));
    }
    return {
      ref: p.ref,
      weight: round(w, 3),
      karat: round(karat, 3),
      pure_weight_g: round(p.pure_weight_g, 3),
      eaux_g: round(eaux, 3),
      // the reception stores the weight IN water (the dry weight less the eaux); its density follows from it
      water_weight_g: w != null && eaux != null && eaux < w ? round(w - eaux, 3) : null,
      density: round(density, 4),
      uncertain,
      note: p.note,
    };
  });
  const total = (f) => pieces.reduce((t, p) => t + (p[f] ? Number(p[f]) : 0), 0);
  const check = (code, label, stated, field, tol) => {
    if (stated != null && pieces.some((p) => p[field] != null) && Math.abs(total(field) - stated) > tol) {
      warn(code, `The bars' ${label} adds up to ${total(field).toFixed(2)} g but the paper states ${stated} g. Check the figures.`);
    }
  };
  check('TOTAL_MISMATCH', 'weight', reading.stated_total_weight_g, 'weight', TOTAL_TOLERANCE_G);
  check('PURE_TOTAL_MISMATCH', 'pure weight', reading.stated_total_pure_weight_g, 'pure_weight_g', 0.1);
  check('EAUX_TOTAL_MISMATCH', 'water figures', reading.stated_total_eaux_g, 'eaux_g', TOTAL_TOLERANCE_G);
  if (reading.stated_bar_count != null && pieces.length && reading.stated_bar_count !== pieces.length) {
    warn('COUNT_MISMATCH', `The paper says ${reading.stated_bar_count} bars but ${pieces.length} were read.`);
  }
  if (!pieces.length) warn('NO_PIECES', 'No individual bars were found on the paper.');
  const names = [reading.party_name, reading.issuer_name].filter(Boolean);
  if (names.length && !matches.length) warn('PARTY_NOT_FOUND', `No supplier or customer like "${names.join('" or "')}" was found. Pick one or add a new one.`);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(reading.document_date ?? '') && !Number.isNaN(Date.parse(reading.document_date)) ? reading.document_date : null;
  // a short line for the reception's remarks: where the numbers came from
  const source = [reading.issuer_name, reading.transaction_label, reading.document_number].filter(Boolean).join(' ');
  return {
    document_kind: reading.document_kind,
    document_date: date,
    document_number: reading.document_number,
    transaction_label: reading.transaction_label,
    issuer_name: reading.issuer_name,
    source_reference: source || null,
    party_name: reading.party_name,
    party_phone: reading.party_phone,
    party_matches: matches,
    delivered_by_name: reading.delivered_by_name,
    metal: reading.metal,
    agreed_karat: reading.agreed_karat != null && reading.agreed_karat > 0 && reading.agreed_karat <= 24 ? round(reading.agreed_karat, 3) : null,
    agreed_purity_ppt: reading.agreed_purity_ppt != null && reading.agreed_purity_ppt > 0 && reading.agreed_purity_ppt <= 1000 ? round(reading.agreed_purity_ppt, 3) : null,
    stated_bar_count: reading.stated_bar_count,
    stated_total_weight_g: round(reading.stated_total_weight_g, 3),
    stated_total_pure_weight_g: round(reading.stated_total_pure_weight_g, 3),
    stated_total_eaux_g: round(reading.stated_total_eaux_g, 3),
    pieces,
    notes: reading.notes,
    warnings,
  };
}

// ---- files ----------------------------------------------------------------------------------------

/** The real type from the first bytes (the browser's label is not trusted). */
export function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return { kind: 'image', mime: 'image/png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (buf.toString('latin1', 0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif' };
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  if (buf.toString('latin1', 0, 4) === '%PDF') return { kind: 'pdf', mime: 'application/pdf' };
  return null;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES } });
const uploadFiles = (req, res, next) =>
  upload.array('files', MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(badRequest('FILE_TOO_BIG', 'Each image can be at most 5 MB. Take the photo at a lower size.'));
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('TOO_MANY_FILES', `Send at most ${MAX_FILES} images at a time.`));
    return next(badRequest('UPLOAD_FAILED', err.message));
  });

// ---- route (mounted at /bullion/receptions/read-image, before the reception routes) ---------------

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.AI_READ_LIMIT_PER_HOUR,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `u${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: (_req, res) => res.status(429).json({ error: { code: 'AI_LIMIT', message: 'Too many images read this hour. Try again later.' } }),
});

const router = Router();
router.use(signedIn);
router.post('/', requirePermission(PERMISSIONS.BULLION_RECEPTION_MANAGE, 'bullion'), limiter, uploadFiles, async (req, res) => {
  const raw = req.files ?? [];
  if (!raw.length) throw badRequest('NO_FILES', 'Choose at least one image.');
  if (raw.reduce((t, f) => t + f.size, 0) > MAX_TOTAL_BYTES) throw badRequest('FILE_TOO_BIG', 'The images are too big together (20 MB at most).');
  const files = raw.map((f) => {
    const type = sniff(f.buffer);
    if (!type) throw badRequest('BAD_FILE_TYPE', `${f.originalname}: use a JPG, PNG, WEBP or GIF picture, or a PDF.`);
    return { ...type, buffer: f.buffer, name: f.originalname };
  });
  const { reading, usage, model } = await askClaude(files);
  const matches = await matchParties([reading.party_name, reading.issuer_name], reading.party_phone);
  const draft = buildDraft(reading, matches);
  await writeAudit(prisma, {
    userId: req.user.id,
    action: 'ai_read',
    tableName: 'bullion_reception',
    changes: { files: files.length, model, pieces: draft.pieces.length, input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null },
  });
  res.json({ data: draft });
});

export default router;
