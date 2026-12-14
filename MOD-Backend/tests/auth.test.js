import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { PASSWORD, setup } from './helpers.js';

let t;
before(async () => {
  t = await setup();
});
after(() => t.stop());

describe('sign-in', () => {
  test('wrong password and unknown user give the same answer', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const a = await request(t.app).post('/api/auth/login').send({ username: u.username, password: 'nope' });
    const b = await request(t.app).post('/api/auth/login').send({ username: 'nobody', password: 'nope' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.error.message, b.body.error.message);
  });

  test('sets an http-only same-site cookie and returns the user', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const res = await request(t.app).post('/api/auth/login').send({ username: u.username.toUpperCase(), password: PASSWORD });
    assert.equal(res.status, 200);
    const cookie = res.headers['set-cookie'][0];
    assert.match(cookie, /^mod_session=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.equal(res.body.user.username, u.username);
    assert.deepEqual(res.body.user.modules, ['bullion']);
    const row = await t.prisma.user.findUnique({ where: { id: u.id } });
    assert.ok(row.last_login_at);
  });

  test('inactive users cannot sign in', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    await t.prisma.user.update({ where: { id: u.id }, data: { is_active: false } });
    const res = await request(t.app).post('/api/auth/login').send({ username: u.username, password: PASSWORD });
    assert.equal(res.status, 401);
  });

  test('no cookie means 401', async () => {
    const res = await request(t.app).get('/api/auth/me');
    assert.equal(res.status, 401);
  });

  test('logout clears the session', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const agent = await t.login(u);
    assert.equal((await agent.post('/api/auth/logout')).status, 204);
    assert.equal((await agent.get('/api/auth/me')).status, 401);
  });

  test('failed attempts are limited per username', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    let last;
    for (let i = 0; i < 6; i++) {
      last = await request(t.app).post('/api/auth/login').send({ username: u.username, password: 'bad' });
    }
    assert.equal(last.status, 429);
    assert.equal(last.body.error.code, 'TOO_MANY_ATTEMPTS');
  });
});

describe('forced password change', () => {
  test('blocks other routes until the password is changed', async () => {
    const u = await t.user({ roles: [['ADMIN', 'all']], must_change_password: true });
    const agent = await t.login(u);

    const me = await agent.get('/api/auth/me');
    assert.equal(me.body.user.mustChangePassword, true);

    const blocked = await agent.get('/api/locations');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');

    const weak = await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'short' });
    assert.equal(weak.status, 400);

    const wrong = await agent.post('/api/auth/change-password').send({ currentPassword: 'bad', newPassword: 'NewPassw0rd' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, 'WRONG_PASSWORD');

    const ok = await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'NewPassw0rd' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.mustChangePassword, false);
    assert.equal((await agent.get('/api/locations')).status, 200);
  });

  test('changing the password ends other sessions', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const first = await t.login(u);
    const second = await t.login(u);
    await second.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'Another1pass' });
    assert.equal((await first.get('/api/auth/me')).status, 401);
    assert.equal((await second.get('/api/auth/me')).status, 200);
  });

  test('a password change is written to the audit log without the password', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const agent = await t.login(u);
    await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'Third1pass' });
    const rows = await t.prisma.audit_log.findMany({ where: { record_id: u.id, action: 'change_password' } });
    assert.equal(rows.length, 1);
    assert.equal(JSON.stringify(rows[0].changes ?? {}).includes('Third1pass'), false);
  });
});
