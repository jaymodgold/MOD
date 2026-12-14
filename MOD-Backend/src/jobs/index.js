// Scheduled jobs with pg-boss (its own tables in the `pgboss` schema of the same database).
import { PgBoss } from 'pg-boss';
import { env } from '../config/env.js';
import { runDaily } from './daily.js';

const DAILY = 'bullion-daily';

export async function startJobs() {
  const boss = new PgBoss(env.DATABASE_URL);
  boss.on('error', (e) => console.error('[jobs]', e));
  await boss.start();
  await boss.createQueue(DAILY);
  await boss.schedule(DAILY, '0 0 * * *', null, { tz: env.APP_TIMEZONE });
  await boss.work(DAILY, async () => {
    const result = await runDaily();
    console.log('[jobs] daily', JSON.stringify(result));
  });
  return boss;
}
