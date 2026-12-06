import { before, after, beforeEach, describe, it } from 'node:test';
import { setupTestApp as startApp, teardownTestApp as stopApp, resetDb } from './helpers.js';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { authenticator } from 'otplib';

describe('TOTP authentication + login gate', () => {
  let app: FastifyInstance;
  before(async () => {
    app = await startApp();
  });
  after(async () => {
    await stopApp(app);
  });
  beforeEach(resetDb);

  async function registerAndLogin(email: string, password: string): Promise<string> {
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password } });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password },
    });
    return login.json().data.accessToken as string;
  }

  it('enrolls TOTP and then requires it on login', async () => {
    const email = 'totp-test@example.com';
    const password = 'correct-horse-1';
    const accessToken = await registerAndLogin(email, password);

    const setup = await app.inject({
      method: 'GET',
      url: '/api/auth/totp/setup',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(setup.statusCode, 200);
    const { secret } = setup.json().data as { secret: string };

    const code = authenticator.generate(secret);
    const verifySetup = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/verify-setup',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { code },
    });
    assert.equal(verifySetup.statusCode, 200);

    const loginNoCode = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password },
    });
    assert.equal(loginNoCode.statusCode, 200);
    assert.equal(loginNoCode.json().data.requiresTotpStep, true);

    const freshCode = authenticator.generate(secret);
    const loginWithCode = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password, totpCode: freshCode },
    });
    assert.equal(loginWithCode.statusCode, 200);
    assert.ok(loginWithCode.json().data.accessToken);
  });
});
