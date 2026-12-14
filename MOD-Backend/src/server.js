import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { createApp } from './app.js';

import { startJobs } from './jobs/index.js';

const server = createApp().listen(env.PORT, () => {
  console.log(`MOD Gold API listening on http://localhost:${env.PORT}`);
});
const boss = env.JOBS_ENABLED ? await startJobs() : null;

async function shutdown() {
  server.close();
  await boss?.stop();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
