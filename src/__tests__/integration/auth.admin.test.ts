import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp as startApp, teardownTestApp as stopApp, resetDb } from './helpers.js';
import { adminConfig } from '../../lib/config.js';

describe('admin introspection (real Postgres)', () => {
  let app: FastifyInstance;
  before(async () => {
    app = await startApp();
  });
  after(async () => {
    await stopApp(app);
  });
  beforeEach(resetDb);

  it('lists a freshly registered user and can unlock/revoke', async () => {
    const email = 'admin-visible@example.com';
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'correct-horse-1' },
    });

    const list = await app.inject({
      method: 'GET',
      url: `/api/admin/users?email=${encodeURIComponent(email)}`,
      headers: { authorization: `Bearer ${adminConfig.superadminSecret}` },
    });
    assert.equal(list.statusCode, 200);
    const user = list.json().data.users[0];
    assert.equal(user.email, email);

    const unlock = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${user.id}/unlock`,
      headers: { authorization: `Bearer ${adminConfig.superadminSecret}` },
    });
    assert.equal(unlock.statusCode, 200);

    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${user.id}/sessions`,
      headers: { authorization: `Bearer ${adminConfig.superadminSecret}` },
    });
    assert.equal(revoke.statusCode, 200);
  });
});
