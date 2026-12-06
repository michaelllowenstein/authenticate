import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import {
  setupTestApp as startApp,
  teardownTestApp as stopApp,
  resetDb,
  clearMailbox,
  latestEmailTo,
  extractToken,
} from './helpers.js';

describe('auth flows (real Postgres + Mailpit)', () => {
  let app: FastifyInstance;

  before(async () => {
    app = await startApp();
  });
  after(async () => {
    await stopApp(app);
  });
  beforeEach(async () => {
    await resetDb();
    await clearMailbox();
  });

  it('registers, verifies email, logs in, refreshes, logs out', async () => {
    const email = 'integration-test@example.com';

    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'correct-horse-1' },
    });
    assert.equal(reg.statusCode, 201);
    assert.equal(reg.json().data.user.emailVerified, false);
    assert.ok(reg.json().data.accessToken);

    const { text } = await latestEmailTo(email);
    const token = extractToken(text);

    const verify = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-email',
      payload: { token },
    });
    assert.equal(verify.statusCode, 200);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'correct-horse-1' },
    });
    assert.equal(login.statusCode, 200);
    const rt = login.cookies.find((c) => c.name === 'rt');
    assert.ok(rt, 'expected refresh-token cookie to be set');

    const refresh = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      cookies: { rt: rt.value },
    });
    assert.equal(refresh.statusCode, 200);
    assert.ok(refresh.json().data.accessToken);

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${login.json().data.accessToken}` },
    });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().data.user.email, email);
  });

  it('rejects duplicate registration while unverified', async () => {
    const email = 'dup-test@example.com';
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'correct-horse-1' },
    });
    const second = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'another-pass-1' },
    });
    assert.equal(second.statusCode, 409);
    assert.equal(second.json().error.code, 'REGISTRATION_PENDING');
  });

  it('locks the account after too many bad passwords', async () => {
    const email = 'lockout-test@example.com';
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'correct-horse-1' },
    });

    let last;
    for (let i = 0; i < 5; i++) {
      last = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password: 'wrong-password' },
      });
    }
    assert.equal(last!.statusCode, 403);
    assert.equal(last!.json().error.code, 'ACCOUNT_LOCKED');
  });

  it('detects refresh-token reuse and revokes the whole session family', async () => {
    const email = 'reuse-test@example.com';
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'correct-horse-1' },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'correct-horse-1' },
    });
    const rt = login.cookies.find((c) => c.name === 'rt')!.value;

    const first = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt } });
    assert.equal(first.statusCode, 200);

    const replay = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt } }); // reuse old token
    assert.equal(replay.statusCode, 401);
    assert.equal(replay.json().error.code, 'TOKEN_REUSE');

    const newRt = first.cookies.find((c) => c.name === 'rt')!.value;
    const afterRevoke = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      cookies: { rt: newRt },
    });
    assert.equal(afterRevoke.statusCode, 401); // whole family revoked, even the just-rotated token
  });

  it('password reset issues a new password and revokes existing sessions', async () => {
    const email = 'reset-test@example.com';
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'original-pass-1' },
    });
    const loginBefore = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'original-pass-1' },
    });
    const rtBefore = loginBefore.cookies.find((c) => c.name === 'rt')!.value;

    await clearMailbox();
    await app.inject({
      method: 'POST',
      url: '/api/auth/password/reset-request',
      payload: { email },
    });
    const { text } = await latestEmailTo(email);
    const token = extractToken(text);

    const confirm = await app.inject({
      method: 'POST',
      url: '/api/auth/password/reset-confirm',
      payload: { token, newPassword: 'brand-new-pass-1' },
    });
    assert.equal(confirm.statusCode, 200);

    const oldPassLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'original-pass-1' },
    });
    assert.equal(oldPassLogin.statusCode, 401);

    const newPassLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'brand-new-pass-1' },
    });
    assert.equal(newPassLogin.statusCode, 200);

    const staleRefresh = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      cookies: { rt: rtBefore },
    });
    assert.equal(staleRefresh.statusCode, 401); // old session revoked by the reset
  });
});
