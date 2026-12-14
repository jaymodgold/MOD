import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../../../config/env.js';
import { prisma } from '../../../config/prisma.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, forbidden, notFound } from '../../../utils/errors.js';

const backendRoot = fileURLToPath(new URL('../../../../', import.meta.url));
export const UPLOAD_DIR = env.UPLOAD_DIR
  ? isAbsolute(env.UPLOAD_DIR)
    ? env.UPLOAD_DIR
    : resolve(backendRoot, env.UPLOAD_DIR)
  : join(backendRoot, 'uploads');
mkdirSync(UPLOAD_DIR, { recursive: true });

// Allowed files, checked by extension, declared type AND the file's first bytes.
export const ALLOWED = {
  '.pdf': { mime: 'application/pdf', magic: [Buffer.from('%PDF-')] },
  '.png': { mime: 'image/png', magic: [Buffer.from([0x89, 0x50, 0x4e, 0x47])] },
  '.jpg': { mime: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  '.jpeg': { mime: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
};

export const storedNameFor = (originalName) => `${randomUUID()}${extname(originalName).toLowerCase()}`;
export const pathOf = (storedName) => join(UPLOAD_DIR, storedName);

/*
 * Which documents accept files, and who may see or change them. Each document module registers:
 *   registerAttachable('bullion_reception', async (db, recordId, user) => ({ canView, canEdit }))
 * The resolver throws notFound when the record does not exist or is outside the user's offices.
 */
const attachables = new Map();
export function registerAttachable(tableName, resolver) {
  attachables.set(tableName, resolver);
}

async function access(user, tableName, recordId, db = prisma) {
  const resolver = attachables.get(tableName);
  if (!resolver) throw badRequest('NOT_ATTACHABLE', `Files cannot be attached to ${tableName}.`);
  const a = await resolver(db, recordId, user);
  if (!a.canView) throw notFound('Record not found.');
  return a;
}

async function startsWithMagic(path, magics) {
  const fh = await open(path, 'r');
  try {
    const { buffer } = await fh.read(Buffer.alloc(8), 0, 8, 0);
    return magics.some((m) => buffer.subarray(0, m.length).equals(m));
  } finally {
    await fh.close();
  }
}

const present = (r) => ({
  id: r.id,
  table_name: r.table_name,
  record_id: r.record_id,
  file_name: r.file_name,
  mime_type: r.mime_type,
  size_bytes: r.size_bytes,
  uploaded_at: r.uploaded_at,
  uploaded_by: r.user ? { id: r.user.id, first_name: r.user.first_name, last_name: r.user.last_name } : r.uploaded_by,
});

export async function list(user, { table_name, record_id }) {
  await access(user, table_name, record_id);
  const rows = await prisma.attachment.findMany({
    where: { table_name, record_id },
    orderBy: { uploaded_at: 'asc' },
    include: { user: { select: { id: true, first_name: true, last_name: true } } },
  });
  return rows.map(present);
}

/** `file` comes from multer (already written to UPLOAD_DIR). Removed again on any failure. */
export async function add(user, { table_name, record_id }, file) {
  try {
    if (!file) throw badRequest('NO_FILE', 'Choose a file.');
    const a = await access(user, table_name, record_id);
    if (!a.canEdit) throw forbidden('You cannot add files to this record.');
    const rule = ALLOWED[extname(file.originalname).toLowerCase()];
    if (!rule || !(await startsWithMagic(file.path, rule.magic))) {
      throw badRequest('FILE_TYPE', 'Only PDF, JPG and PNG files are allowed.');
    }
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.attachment.create({
        data: {
          table_name,
          record_id,
          file_name: file.originalname.slice(0, 200),
          stored_name: file.filename,
          mime_type: rule.mime,
          size_bytes: file.size,
          uploaded_by: user.id,
        },
        include: { user: { select: { id: true, first_name: true, last_name: true } } },
      });
      await writeAudit(tx, { userId: user.id, action: 'add_file', tableName: table_name, recordId: record_id, changes: { file: created.file_name, attachment_id: created.id } });
      return created;
    });
    return present(row);
  } catch (err) {
    if (file?.path) await unlink(file.path).catch(() => {});
    throw err;
  }
}

export async function forDownload(user, id) {
  const row = await prisma.attachment.findUnique({ where: { id } });
  if (!row) throw notFound('File not found.');
  await access(user, row.table_name, row.record_id);
  return { path: pathOf(row.stored_name), file_name: row.file_name, mime_type: row.mime_type };
}

export async function remove(user, id) {
  const row = await prisma.attachment.findUnique({ where: { id } });
  if (!row) throw notFound('File not found.');
  const a = await access(user, row.table_name, row.record_id);
  if (!a.canEdit) throw forbidden('You cannot remove files from this record.');
  await prisma.$transaction(async (tx) => {
    await tx.attachment.delete({ where: { id } });
    await writeAudit(tx, { userId: user.id, action: 'remove_file', tableName: row.table_name, recordId: row.record_id, changes: { file: row.file_name, attachment_id: id } });
  });
  await unlink(pathOf(row.stored_name)).catch(() => {});
}
