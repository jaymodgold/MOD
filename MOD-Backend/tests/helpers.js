// Starts an in-memory PostgreSQL loaded with Database/schema.sql, then the app against it.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { startMemoryDb } from '../scripts/memory-db.js';

export const PASSWORD = 'Passw0rd!';

/** seedCurrencies: add XOF (base) and USD so offices and agents can use them. */
export async function setup({ seedCurrencies = true } = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const memory = await startMemoryDb(port);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: memory.url,
    DB_POOL_MAX: '1', // PGlite serves one connection
    JWT_SECRET: 'test-secret-at-least-16-chars',
    LOGIN_RATE_LIMIT: '5',
    UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'mod-gold-uploads-')),
    MAX_UPLOAD_MB: '1',
  });
  const { createApp } = await import('../src/app.js');
  const { prisma } = await import('../src/config/prisma.js');
  const app = createApp();
  if (seedCurrencies) {
    await prisma.currency.createMany({
      data: [
        { code: 'XOF', name: 'West African CFA franc', is_base: true },
        { code: 'USD', name: 'US dollar' },
      ],
    });
  }
  const hash = await bcrypt.hash(PASSWORD, 4);

  let n = 0;
  const ctx = {
    app,
    prisma,
    async office(code = `OF${++n}`) {
      return prisma.location.create({ data: { code, name: `Office ${code}`, currency_code: 'XOF' } });
    },
    async department(locationId, code = `D${++n}`) {
      return prisma.department.create({ data: { location_id: locationId, code, name: `Dept ${code}` } });
    },
    /** roles: [['FINANCE_MANAGER', 'bullion'], ...] */
    async user({ roles = [], location_id = null, department_id = null, must_change_password = false, username } = {}) {
      const u = await prisma.user.create({
        data: {
          username: username ?? `user${++n}`,
          first_name: 'Test',
          last_name: `User ${n}`,
          password_hash: hash,
          location_id,
          department_id,
          must_change_password,
        },
      });
      for (const [code, module] of roles) {
        const role = await prisma.role.findUniqueOrThrow({ where: { code } });
        await prisma.user_role.create({ data: { user_id: u.id, role_id: role.id, module } });
      }
      return u;
    },
    /** Returns a supertest agent that keeps the session cookie. */
    async login(user, password = PASSWORD) {
      const agent = request.agent(app);
      const res = await agent.post('/api/auth/login').send({ username: user.username, password });
      if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
      return agent;
    },
    async stop() {
      await prisma.$disconnect();
      await memory.stop();
    },
  };
  return ctx;
}
