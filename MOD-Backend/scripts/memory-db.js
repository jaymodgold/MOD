// Development helper: serves Database/schema.sql from an in-memory PostgreSQL (PGlite)
// on a local port, for `prisma db pull` and tests when Docker is not available.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const schemaPath = fileURLToPath(new URL('../../Database/schema.sql', import.meta.url));

export async function startMemoryDb(port = 5499) {
  const db = await PGlite.create();
  await db.exec(readFileSync(schemaPath, 'utf8'));
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();
  return {
    db,
    url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    async stop() {
      await server.stop();
      await db.close();
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { url } = await startMemoryDb(Number(process.argv[2] || 5499));
  console.log(`memory db ready: ${url}`);
}
