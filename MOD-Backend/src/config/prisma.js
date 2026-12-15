import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { env } from './env.js';

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL, max: env.DB_POOL_MAX });
// Prisma's default interactive-transaction limit is 5 s. A hosted database (cold free-tier
// connection, distant region) can need longer for a multi-step service call, so allow more room.
const base = new PrismaClient({ adapter, transactionOptions: { maxWait: 10000, timeout: 30000 } });

// One transaction shared by many service calls (B17 ledger import): inside oneTransaction(),
// every `prisma.x` use goes to that transaction and a nested `prisma.$transaction(fn)` simply runs
// fn on it, so the whole run commits or rolls back together. Outside, `prisma` is the client.
const shared = new AsyncLocalStorage();

export const prisma = new Proxy(base, {
  get(target, prop) {
    const tx = shared.getStore();
    if (tx) {
      if (prop === '$transaction') {
        // queries of a batch run one after the other: one connection serves the transaction
        return async (arg) => {
          if (typeof arg === 'function') return arg(tx);
          const out = [];
          for (const q of arg) out.push(await q);
          return out;
        };
      }
      return tx[prop];
    }
    const v = Reflect.get(target, prop, target);
    return typeof v === 'function' ? v.bind(target) : v;
  },
});

export function oneTransaction(fn, { timeout = 10 * 60 * 1000 } = {}) {
  return base.$transaction((tx) => shared.run(tx, () => fn(tx)), { timeout, maxWait: 20000 });
}
