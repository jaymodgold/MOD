import { localDate } from './time.js';

/**
 * Next document number that restarts each year per office: <OFFICE>-<TYPE>-<YEAR>-00001.
 * The counter row is locked by the UPDATE, so two people saving at once get different numbers.
 * Call inside the transaction that saves the document.
 */
export async function nextDocNo(db, { docType, locationId, at = new Date(), width = 5 }) {
  const year = Number(localDate(at).slice(0, 4));
  const office = await db.location.findUnique({ where: { id: locationId }, select: { code: true } });
  if (!office) throw new Error(`Office ${locationId} not found`);
  const [{ n }] = await db.$queryRaw`
    INSERT INTO document_counter (doc_type, location_id, year, last_no)
    VALUES (${docType}, ${locationId}, ${year}, 1)
    ON CONFLICT (doc_type, location_id, year) DO UPDATE SET last_no = document_counter.last_no + 1
    RETURNING last_no AS n`;
  return `${office.code}-${docType}-${year}-${String(n).padStart(width, '0')}`;
}
