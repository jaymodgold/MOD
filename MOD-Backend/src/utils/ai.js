// Shared by the "read a paper with Claude" features (reception from an image, lab certificates): one Claude
// client (replaceable in tests), the real type of an uploaded file, the upload middleware, a per-user hourly
// limit, and one call that returns structured data or a plain error. Nothing here saves anything.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { env } from '../config/env.js';
import { AppError, badRequest } from './errors.js';

let client = null;
/** For tests: replace the Claude client with a fake (null puts the real one back). */
export function setAiClient(fake) {
  client = fake;
}
export function getAiClient() {
  if (client) return client;
  if (!env.ANTHROPIC_API_KEY) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'Reading images is not switched on yet: the Claude API key is missing on the server.');
  }
  client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 180_000 });
  return client;
}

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

/**
 * Upload middleware for field `files`: up to `maxFiles`, images up to 5 MB (the API's limit), a PDF up to
 * `maxPdfMb`. Files stay in memory; each is checked by its bytes.
 */
export function readFilesFrom({ maxFiles = 6, maxPdfMb = 20, maxTotalMb = 25 } = {}) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxPdfMb * 1024 * 1024, files: maxFiles } });
  const take = (req, res, next) =>
    upload.array('files', maxFiles)(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(badRequest('FILE_TOO_BIG', `A file can be at most ${maxPdfMb} MB (images 5 MB).`));
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('TOO_MANY_FILES', `Send at most ${maxFiles} files at a time.`));
      return next(badRequest('UPLOAD_FAILED', err.message));
    });
  const check = (req, _res, next) => {
    try {
      const raw = req.files ?? [];
      if (!raw.length) throw badRequest('NO_FILES', 'Choose at least one file.');
      if (raw.reduce((t, f) => t + f.size, 0) > maxTotalMb * 1024 * 1024) throw badRequest('FILE_TOO_BIG', `The files are too big together (${maxTotalMb} MB at most).`);
      req.readFiles = raw.map((f) => {
        const type = sniff(f.buffer);
        if (!type) throw badRequest('BAD_FILE_TYPE', `${f.originalname}: use a JPG, PNG, WEBP or GIF picture, or a PDF.`);
        if (type.kind === 'image' && f.size > 5 * 1024 * 1024) throw badRequest('FILE_TOO_BIG', `${f.originalname}: an image can be at most 5 MB. Take the photo at a lower size.`);
        return { ...type, buffer: f.buffer, name: f.originalname };
      });
      next();
    } catch (e) {
      next(e);
    }
  };
  return [take, check];
}

/** At most AI_READ_LIMIT_PER_HOUR readings per user and hour. */
export function aiLimiter() {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: env.AI_READ_LIMIT_PER_HOUR,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => (req.user ? `u${req.user.id}` : ipKeyGenerator(req.ip)),
    handler: (_req, res) => res.status(429).json({ error: { code: 'AI_LIMIT', message: 'Too many files read this hour. Try again later.' } }),
  });
}

/** The files as Claude content blocks (pictures and PDFs). */
export const contentOf = (files) =>
  files.map((f) =>
    f.kind === 'pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.buffer.toString('base64') } }
      : { type: 'image', source: { type: 'base64', media_type: f.mime, data: f.buffer.toString('base64') } }
  );

/** One structured reading: returns { parsed, usage, model } or throws a plain AppError. */
export async function readStructured({ system, content, schema, effort = env.AI_EFFORT }) {
  let res;
  try {
    res = await getAiClient().beta.messages.parse({
      model: env.AI_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      output_config: { effort, format: zodOutputFormat(schema) },
      messages: [{ role: 'user', content }],
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    // say WHY, in plain words (the API's own message holds no secret): a wrong model name, no credit, a refused setting
    const status = err?.status;
    const why = String(err?.error?.error?.message ?? err?.message ?? '').slice(0, 300);
    console.error('Claude reading failed:', status, err?.name, why);
    if (status === 429 || status === 529 || /overloaded/i.test(why)) throw new AppError(429, 'AI_BUSY', 'The reading service is busy. Try again in a minute.');
    if (status === 401 || status === 403) throw new AppError(503, 'AI_NOT_CONFIGURED', 'The Claude API key on the server was refused.');
    if (status === 402 || /credit balance/i.test(why)) throw new AppError(503, 'AI_NO_CREDIT', 'The Claude account has no credit left. Add credit in the Claude Console.');
    if (status === 404) throw new AppError(502, 'AI_MODEL', `Claude does not offer the model "${env.AI_MODEL}" to this key. (${why})`);
    if (status === 400) throw new AppError(502, 'AI_REQUEST', `Claude did not accept the reading request: ${why}`);
    if (/timeout/i.test(String(err?.name))) throw new AppError(504, 'AI_TIMEOUT', 'Reading took too long. Try fewer or smaller files.');
    throw new AppError(502, 'AI_FAILED', `The file could not be read. Try again, or enter the values by hand.${why ? ` (${why})` : ''}`);
  }
  if (res.stop_reason === 'refusal') throw new AppError(422, 'AI_REFUSED', 'The file could not be read. Enter the values by hand.');
  if (!res.parsed_output) {
    console.error('Claude reading returned nothing usable, stop reason:', res.stop_reason);
    throw new AppError(502, 'AI_FAILED', `The file could not be read. Try again, or enter the values by hand. (Claude stopped: ${res.stop_reason ?? 'unknown'})`);
  }
  return { parsed: res.parsed_output, usage: res.usage, model: res.model ?? env.AI_MODEL };
}
