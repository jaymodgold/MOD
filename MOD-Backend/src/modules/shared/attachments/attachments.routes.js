import { unlink } from 'node:fs/promises';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { signedIn } from '../../../middlewares/auth.js';
import { validate } from '../../../middlewares/validate.js';
import { badRequest } from '../../../utils/errors.js';
import { idParams } from '../../../utils/validation.js';
import * as service from './attachments.service.js';

const target = z.object({
  table_name: z.string().trim().min(1).max(60),
  record_id: z.coerce.number().int().positive(),
});

const upload = multer({
  storage: multer.diskStorage({
    destination: service.UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, service.storedNameFor(file.originalname)),
  }),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
});

// Turns multer's errors (too big, wrong field) into our error format.
const single = (req, res, next) =>
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(badRequest('FILE_TOO_BIG', `Files can be at most ${env.MAX_UPLOAD_MB} MB.`));
    return next(badRequest('UPLOAD_FAILED', err.message));
  });

const router = Router();
router.use(signedIn);

// Permission is decided per document by the module that owns it (see registerAttachable).
router.get('/', validate({ query: target }), async (req, res) => {
  res.json({ data: await service.list(req.user, req.valid.query) });
});

router.post('/', single, async (req, res) => {
  const parsed = target.safeParse(req.body ?? {});
  if (!parsed.success) {
    if (req.file?.path) await unlink(req.file.path).catch(() => {});
    throw parsed.error;
  }
  res.status(201).json({ data: await service.add(req.user, parsed.data, req.file) });
});

router.get('/:id/file', validate({ params: idParams }), async (req, res) => {
  const f = await service.forDownload(req.user, req.valid.params.id);
  const inline = req.query.download !== '1';
  res.setHeader('Content-Type', f.mime_type);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(f.path);
});

router.delete('/:id', validate({ params: idParams }), async (req, res) => {
  await service.remove(req.user, req.valid.params.id);
  res.status(204).end();
});

export default router;
