// Automatic codes from PostgreSQL sequences (see schema.sql). Sequences never hand out the same
// number twice, even when two people save at the same moment.
const SEQUENCES = {
  party: { name: 'party_code_seq', prefix: 'P-', width: 5 },
  agent: { name: 'agent_code_seq', prefix: 'AG-', width: 4 },
};

export async function nextCode(db, kind) {
  const seq = SEQUENCES[kind];
  if (!seq) throw new Error(`No code sequence for ${kind}`);
  const [{ n }] = await db.$queryRawUnsafe(`SELECT nextval('${seq.name}')::int AS n`);
  return seq.prefix + String(n).padStart(seq.width, '0');
}
