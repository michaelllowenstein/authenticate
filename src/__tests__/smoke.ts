// src/__tests__/smoke.ts — In-process smoke tests using fastify.inject()
// No network or database required. Auth gate and validation logic is
// exercised entirely in-process. DB calls return 500 as expected.
//
// SUPERADMIN_SECRET must match the value config.ts resolved at module load.
// We use the config default here; in CI set the env var explicitly.
//
// Run: npm test

import { buildApp } from '../app.js';
import { adminConfig } from '../lib/config.js';

// SA is read AFTER config.ts is imported, so it reflects what requireSuperAdmin.ts used
const SA = adminConfig.superadminSecret;

interface Case {
  name: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  expectStatus: number;
  expectCode?: string;
}

const cases: Case[] = [
  // ── System ─────────────────────────────────────────────────────────────────
  { name: 'health 200', method: 'GET', url: '/health', expectStatus: 200 },
  {
    name: '404 unknown route',
    method: 'GET',
    url: '/api/unknown',
    expectStatus: 404,
    expectCode: 'NOT_FOUND',
  },

  // ── Auth token gate ────────────────────────────────────────────────────────
  {
    name: 'auth/me — no token → 401',
    method: 'GET',
    url: '/api/auth/me',
    expectStatus: 401,
    expectCode: 'MISSING_TOKEN',
  },
  {
    name: 'auth/me — bad JWT → 401',
    method: 'GET',
    url: '/api/auth/me',
    expectStatus: 401,
    expectCode: 'INVALID_TOKEN',
    headers: { authorization: 'Bearer notavalidjwt' },
  },
  {
    name: 'refresh — no cookie → 401',
    method: 'POST',
    url: '/api/auth/refresh',
    expectStatus: 401,
    expectCode: 'MISSING_TOKEN',
  },
  {
    name: 'logout — no token → 401',
    method: 'POST',
    url: '/api/auth/logout',
    expectStatus: 401,
    expectCode: 'MISSING_TOKEN',
  },
  {
    name: 'logout-all — no token → 401',
    method: 'POST',
    url: '/api/auth/logout-all',
    expectStatus: 401,
    expectCode: 'MISSING_TOKEN',
  },

  // ── Input validation (no DB needed) ───────────────────────────────────────
  {
    name: 'register — missing password → 400',
    method: 'POST',
    url: '/api/auth/register',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com' }),
  },
  {
    name: 'register — password < 8 chars → 400',
    method: 'POST',
    url: '/api/auth/register',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com', password: 'short' }),
  },
  {
    name: 'register — bad email format → 400',
    method: 'POST',
    url: '/api/auth/register',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'notanemail', password: 'validpass1' }),
  },
  {
    name: 'register — extra field → 400',
    method: 'POST',
    url: '/api/auth/register',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com', password: 'validpass1', role: 'admin' }),
  },
  {
    name: 'login — missing password → 400',
    method: 'POST',
    url: '/api/auth/login',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com' }),
  },
  {
    name: 'magic-link/request — bad email → 400',
    method: 'POST',
    url: '/api/auth/magic-link/request',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'notanemail' }),
  },
  {
    name: 'password/reset-request — bad email → 400',
    method: 'POST',
    url: '/api/auth/password/reset-request',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'notanemail' }),
  },
  {
    name: 'password/reset-confirm — pw < 8 → 400',
    method: 'POST',
    url: '/api/auth/password/reset-confirm',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'avalidtoken123', newPassword: 'short' }),
  },

  // ── Superadmin token gate ──────────────────────────────────────────────────
  {
    name: 'admin/audit — no token → 401',
    method: 'GET',
    url: '/api/admin/audit',
    expectStatus: 401,
    expectCode: 'ADMIN_AUTH_REQUIRED',
  },
  {
    name: 'admin/audit — bad token → 403',
    method: 'GET',
    url: '/api/admin/audit',
    expectStatus: 403,
    expectCode: 'ADMIN_FORBIDDEN',
    headers: { authorization: 'Bearer completelyWrongSecret' },
  },
  {
    name: 'admin/users — no token → 401',
    method: 'GET',
    url: '/api/admin/users',
    expectStatus: 401,
    expectCode: 'ADMIN_AUTH_REQUIRED',
  },
  {
    name: 'admin sessions — no token → 401',
    method: 'DELETE',
    url: '/api/admin/sessions/abc',
    expectStatus: 401,
    expectCode: 'ADMIN_AUTH_REQUIRED',
  },
  {
    name: 'admin passkeys — no token → 401',
    method: 'GET',
    url: '/api/admin/users/x/passkeys',
    expectStatus: 401,
    expectCode: 'ADMIN_AUTH_REQUIRED',
  },
  {
    name: 'admin tokens — no token → 401',
    method: 'GET',
    url: '/api/admin/users/x/tokens',
    expectStatus: 401,
    expectCode: 'ADMIN_AUTH_REQUIRED',
  },

  // ── Superadmin gate PASSES — reaches DB (500 expected, no Postgres in test) ─
  {
    name: 'admin/audit — valid token → DB (500)',
    method: 'GET',
    url: '/api/admin/audit',
    expectStatus: 500,
    headers: { authorization: `Bearer ${SA}` },
  },
  {
    name: 'admin/audit/stats — valid token → DB (500)',
    method: 'GET',
    url: '/api/admin/audit/stats',
    expectStatus: 500,
    headers: { authorization: `Bearer ${SA}` },
  },
  {
    name: 'admin/users — valid token → DB (500)',
    method: 'GET',
    url: '/api/admin/users',
    expectStatus: 500,
    headers: { authorization: `Bearer ${SA}` },
  },
  {
    name: 'admin/users/:id — valid token → DB (500)',
    method: 'GET',
    url: '/api/admin/users/some-uuid',
    expectStatus: 500,
    headers: { authorization: `Bearer ${SA}` },
  },
  {
    name: 'admin unlock — valid token → DB (500)',
    method: 'POST',
    url: '/api/admin/users/some-uuid/unlock',
    expectStatus: 500,
    headers: { authorization: `Bearer ${SA}` },
  },
  {
    name: 'admin revoke session — valid token → DB (500)',
    method: 'DELETE',
    url: '/api/admin/sessions/some-session-id',
    expectStatus: 500,
    headers: { authorization: `Bearer ${SA}` },
  },

  // ── Admin body validation (ajv gate, no DB needed) ─────────────────────────
  {
    name: 'admin PATCH — extra field → 400',
    method: 'PATCH',
    url: '/api/admin/users/abc',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { authorization: `Bearer ${SA}`, 'content-type': 'application/json' },
    body: JSON.stringify({ extraField: 'rejected' }),
  },
  {
    name: 'admin PATCH — totpEnabled=true → 400 (enum: [false] only)',
    method: 'PATCH',
    url: '/api/admin/users/abc',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { authorization: `Bearer ${SA}`, 'content-type': 'application/json' },
    body: JSON.stringify({ totpEnabled: true }),
  },
  {
    name: 'admin PATCH — empty body → 400 (minProperties: 1)',
    method: 'PATCH',
    url: '/api/admin/users/abc',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { authorization: `Bearer ${SA}`, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  },
  {
    name: 'admin PATCH — password < 8 → 400',
    method: 'PATCH',
    url: '/api/admin/users/abc',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { authorization: `Bearer ${SA}`, 'content-type': 'application/json' },
    body: JSON.stringify({ newPassword: 'short' }),
  },
  {
    name: 'admin tokens/invalidate — bad type → 400',
    method: 'POST',
    url: '/api/admin/users/abc/tokens/invalidate',
    expectStatus: 400,
    expectCode: 'VALIDATION_ERROR',
    headers: { authorization: `Bearer ${SA}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'not_a_valid_type' }),
  },
];

async function run(): Promise<void> {
  const app = await buildApp();
  await app.ready();

  let passed = 0;
  let failed = 0;

  console.log('\n  Auth API — Smoke Test Suite\n  ' + '─'.repeat(62));

  for (const c of cases) {
    const res = await app.inject({
      method: c.method,
      url: c.url,
      headers: c.headers ?? {},
      payload: c.body,
    });

    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(res.body) as Record<string, unknown>;
    } catch {
      /* 204 etc */
    }

    const errCode = (body['error'] as Record<string, unknown> | undefined)?.['code'] as
      string | undefined;
    const statusOk = res.statusCode === c.expectStatus;
    const codeOk = !c.expectCode || errCode === c.expectCode;
    const pass = statusOk && codeOk;

    if (pass) passed++;
    else failed++;

    const detail = pass ? '' : `  ← HTTP ${res.statusCode}${errCode ? ` code=${errCode}` : ''}`;
    console.log(`  ${pass ? '✓' : '✗'}  [${String(c.expectStatus).padEnd(3)}] ${c.name}${detail}`);
  }

  console.log(
    `\n  ${'─'.repeat(62)}\n  ${passed}/${cases.length} passed${failed > 0 ? `, ${failed} FAILED` : ' ✓'}\n`,
  );

  await app.close();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
