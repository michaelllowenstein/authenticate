# authenticate — API Docs & Landing Page Runbook

Repo: `~/develop/platform/authenticate` (Fastify 4 / TypeScript auth server)

This runbook adds:
1. Swagger-style interactive API docs at `GET /docs` (OpenAPI 3 via `@fastify/swagger` + `@fastify/swagger-ui`)
2. A human-readable landing page at the API root `GET /`
3. Linting (ESLint) + formatting (Prettier)
4. An automated integration test suite against a real Postgres + Mailpit, alongside the existing DB-less smoke test

Both docs/landing are gated by an `API_DOCS_ENABLED` env flag so they can be switched off in production without code changes.

---

## 1. Install dependencies

```bash
cd ~/develop/platform/authenticate
npm install @fastify/swagger@^8.14.0 @fastify/swagger-ui@^2.1.0
```

`@fastify/swagger@8.x` and `@fastify/swagger-ui@2.x` are the last major lines that target Fastify **v4** (the project's current `fastify: ^4.27.0`). Confirm before upgrading further:

```bash
npm view @fastify/swagger@8 peerDependencies
npm view @fastify/swagger-ui@2 peerDependencies
```

## 2. Add a docs toggle to config

Edit `src/lib/config.ts` — add alongside the other top-level config blocks (after `totp`):

```ts
  docs: {
    enabled: bool('API_DOCS_ENABLED', true), // flip to false in prod via env, or gate behind requireSuperAdmin
  },
```

Edit `.env.example` — add near the bottom:

```
# ── API docs ──────────────────────────────────────────────────────────────────
API_DOCS_ENABLED=true
```

## 3. New plugin: `src/plugins/docs.ts`

```ts
// src/plugins/docs.ts — OpenAPI generation + Swagger UI, gated by config.docs.enabled
import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { config } from '../lib/config.js';

const docsPlugin: FastifyPluginAsync = async (fastify) => {
  await fastify.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'Authenticate API',
        description:
          'Password + passkey (WebAuthn) + TOTP + email-OTP auth server. ' +
          'Responses are wrapped in a standard `{ ok, data, meta }` / `{ ok: false, error, meta }` envelope.',
        version: process.env['npm_package_version'] ?? '1.0.0',
      },
      servers: [
        { url: `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`, description: config.env },
      ],
      tags: [
        { name: 'auth', description: 'Registration, login, sessions, MFA (TOTP / passkeys / email OTP)' },
        { name: 'admin', description: 'Superadmin introspection — requires SUPERADMIN_SECRET bearer token' },
        { name: 'system', description: 'Health and readiness probes' },
      ],
      components: {
        securitySchemes: {
          bearerAuth:    { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Access token from /api/auth/login or /refresh' },
          superadminAuth:{ type: 'http', scheme: 'bearer', description: 'Static SUPERADMIN_SECRET' },
        },
      },
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: { docExpansion: 'list', deepLinking: true, persistAuthorization: true },
    staticCSP: true, // keeps swagger-ui assets compatible if you ever turn helmet's CSP back on
  });
};

export default fp(docsPlugin, { fastify: '4.x', name: 'docs' });
```

## 4. New route: `src/routes/landing.ts`

```ts
// src/routes/landing.ts — GET / — human-readable entry point for the API
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../lib/config.js';

const PKG_VERSION = process.env['npm_package_version'] ?? '1.0.0';

function renderLanding(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Authenticate API</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0b0f14; color: #e6edf3;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  }
  .card { max-width: 640px; padding: 48px; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  p.lead { color: #9fb0bd; margin: 0 0 28px; }
  .pill { display:inline-block; font-size:12px; padding:3px 10px; border-radius:999px; background:#13303a; color:#5fd4ff; margin-left:10px; vertical-align:middle; }
  .links { display:grid; grid-template-columns: 1fr 1fr; gap:12px; margin-top: 8px; }
  a.btn {
    display:block; padding:14px 16px; border-radius:10px; text-decoration:none;
    background:#121820; border:1px solid #223042; color:#e6edf3; transition:border-color .15s,background .15s;
  }
  a.btn:hover { border-color:#5fd4ff; background:#16202b; }
  a.btn b { display:block; font-size:14px; }
  a.btn span { display:block; font-size:12px; color:#9fb0bd; margin-top:2px; }
  footer { margin-top:32px; font-size:12px; color:#5a6b78; }
  code { background:#121820; padding:2px 6px; border-radius:4px; }
</style>
</head>
<body>
  <main class="card">
    <h1>Authenticate API <span class="pill">v${PKG_VERSION}</span></h1>
    <p class="lead">Fastify auth server — password + passkeys + TOTP + email OTP, session rotation, and superadmin introspection.</p>
    <div class="links">
      <a class="btn" href="/docs"><b>API Reference</b><span>Interactive Swagger UI</span></a>
      <a class="btn" href="/docs/json"><b>OpenAPI Spec</b><span>Raw JSON schema</span></a>
      <a class="btn" href="/health"><b>Health</b><span>Liveness probe</span></a>
      <a class="btn" href="/ready"><b>Readiness</b><span>DB connectivity check</span></a>
    </div>
    <footer>Running in <code>${config.env}</code> &middot; responses use a standard <code>{ ok, data, meta }</code> envelope &middot; see <code>/docs</code> for full schemas.</footer>
  </main>
</body>
</html>`;
}

const landingRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', { config: { rateLimit: false } }, async (_req, reply) => {
    reply.type('text/html; charset=utf-8').send(renderLanding());
  });
};
export default landingRoutes;
```

## 5. Wire both into the app

`src/app.ts` — register the docs plugin (guard it with `config.docs.enabled` so prod can disable it with one env var):

```ts
import docsPlugin        from './plugins/docs.js';
// ...
  await fastify.register(requestLogger);
  if (config.docs.enabled) await fastify.register(docsPlugin);   // ← add this line
  await registerRoutes(fastify);
```

`src/routes/index.ts` — register the landing route (unprefixed, alongside health):

```ts
import healthRoutes    from './health.js';
import landingRoutes   from './landing.js';          // ← add
import authRoutes      from './auth/index.js';
import adminAuthRoutes from './admin/index.js';
// SCAFFOLD_IMPORT_MARKER — do not remove this comment

export async function registerRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.register(landingRoutes);                   // ← add
  fastify.register(healthRoutes);
  fastify.register(authRoutes,      { prefix: '/api/auth' });
  fastify.register(adminAuthRoutes, { prefix: '/api/admin' });
  // SCAFFOLD_REGISTER_MARKER — do not remove this comment
}
```

## 6. (Optional, recommended) Tag your existing routes

`@fastify/swagger` reads `tags`, `summary`, `description` straight out of each route's existing `schema` object — no restructuring needed, just add keys. Example for `/api/auth/login` in `src/routes/auth/index.ts`:

```ts
fastify.post<{ Body: { email: string; password: string; totpCode?: string } }>('/login', {
  config: { rateLimit: AUTH_RL },
  schema: {
    tags: ['auth'],
    summary: 'Log in with email + password (+ TOTP if enabled)',
    body: { type: 'object', required: ['email','password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 1, maxLength: 128 }, totpCode: { type: 'string', minLength: 6, maxLength: 8 } }, additionalProperties: false },
  },
}, async (req, reply) => { /* unchanged */ });
```

Routes behind `requireAuth` should also declare `security: [{ bearerAuth: [] }]` so Swagger UI's "Authorize" button applies the bearer token, e.g. on `/me`, `/logout`, `/sessions`, `/totp/*`, `/passkeys/*`. Admin routes should use `security: [{ superadminAuth: [] }]`.

Do this incrementally — untagged routes still show up in `/docs` under a generic bucket, so nothing breaks if you tag a handful first and fill the rest in over time.

**Known footgun:** when hand-editing a route's `body` schema to add `tags`/`summary`, double-check you didn't fat-finger a `type` value (e.g. `type: 'string'` → `type: 'st.ring'`). Fastify compiles every route's JSON Schema with ajv at boot, and an invalid `type` value fails the *entire server* at startup with `FST_ERR_SCH_VALIDATION_BUILD` — the error names the field (`data/properties/password/type must be equal to one of the allowed values...`), so `grep -n "<routeName>" -A 6 src/routes/.../index.ts` finds it fast.

## 7. Build, run, verify

```bash
npm run typecheck
npm run local          # tsx watch src/server.ts

# in another shell:
curl -s http://localhost:3000/            | head -c 200   # landing page HTML
curl -s http://localhost:3000/docs/json   | jq '.info'     # OpenAPI document
curl -s http://localhost:3000/health      | jq .
open http://localhost:3000/docs                            # Swagger UI in browser
```

## 8. Production notes

- Set `API_DOCS_ENABLED=false` in prod `.env` if you don't want the schema or UI publicly reachable, **or** keep it on but put `/docs*` behind the same reverse-proxy auth you'd use for any internal tool.
- `helmet` is currently registered with `contentSecurityPolicy: false` (see `src/plugins/security.ts`) — that's why swagger-ui's inline scripts work without extra config. If you ever turn CSP on, `staticCSP: true` on the swagger-ui plugin handles nonce injection for you, but double check it with the browser console.
- The OpenAPI `servers[].url` is derived from `HOST`/`PORT` — in most deployments you'll want to override this with a real public hostname (e.g. add a `PUBLIC_API_URL` env var and use it in `servers` instead of `config.host`).

---

## 9. Linting — ESLint (flat config)

```bash
npm install -D eslint @eslint/js typescript-eslint eslint-config-prettier
```

New file `eslint.config.js` (repo root):

```js
// eslint.config.js
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error', // catches un-awaited, un-caught DB calls
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    // eslint.config.js itself sits outside tsconfig's `include` — don't type-check it
    files: ['eslint.config.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  eslintConfigPrettier, // must be last: turns off stylistic rules Prettier owns
);
```

`package.json` scripts — add:
```json
"lint": "eslint .",
"lint:fix": "eslint . --fix",
```

## 10. Formatting — Prettier

```bash
npm install -D prettier
```

`.prettierrc.json`:
```json
{
  "semi": true,
  "singleQuote": true,
  "printWidth": 100,
  "trailingComma": "all"
}
```

`.prettierignore`:
```
dist/
node_modules/
package-lock.json
coverage/
```

`package.json` scripts — add:
```json
"format": "prettier --write .",
"format:check": "prettier --check .",
```

## 11. Smoke test — formalize the existing one

The existing `src/__tests__/smoke.ts` (DB-less, uses `app.inject()`, treats DB-touching routes' 500s as expected) stays as-is. Just rename its script so it's distinguishable from the new integration suite:

```json
"test:smoke": "tsx src/__tests__/smoke.ts",
```

## 12. Integration tests — real Postgres + Mailpit

Unlike the smoke test, these exercise full flows end-to-end against a real database and a real (local, disposable) mail catcher — the project's `docker-compose.yml` already ships `mailpit` (SMTP :1025, REST API :8025) for exactly this.

**One-time setup:**
```bash
docker compose up -d postgres mailpit
docker compose exec postgres psql -U postgres -c "CREATE DATABASE authenticate_test;"
```
> Note: the `postgres` service's `POSTGRES_DB` is `authenticate`, while the `api` service's own `DATABASE_URL` in `docker-compose.yml` points at `auth_api` — those two don't match today, so the dockerized `api` service can't actually reach its database as currently written. Worth fixing separately; doesn't block this runbook since the command above creates a dedicated `authenticate_test` DB directly.

`.env.test.example` (new file, commit this — it only points at local dev infra, no real secrets):
```
NODE_ENV=test
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/authenticate_test
SMTP_HOST=localhost
SMTP_PORT=1025
CLIENT_URL=http://localhost:4200
CORS_ORIGINS=http://localhost:4200
JWT_ACCESS_SECRET=test-access-secret-32-chars-min!!
JWT_REFRESH_SECRET=test-refresh-secret-32-chars-min!
COOKIE_SECRET=test-cookie-secret-32-chars-min!!
TOKEN_HMAC_SECRET=test-hmac-secret-32-chars-min!!!
SUPERADMIN_SECRET=test-superadmin-secret-not-for-prod
WEBAUTHN_RP_ID=localhost
WEBAUTHN_ORIGIN=http://localhost:4200
LOG_LEVEL=silent
API_DOCS_ENABLED=false
```
```bash
cp .env.test.example .env.test   # .env.test itself stays gitignored, same as .env
echo '.env.test' >> .gitignore
```

New file `src/__tests__/integration/helpers.ts`:
```ts
// src/__tests__/integration/helpers.ts
import { buildApp } from '../../app.js';
import { pool } from '../../db/pool.js';
import type { FastifyInstance } from 'fastify';

const MAILPIT_URL = 'http://localhost:8025';

export async function startApp(): Promise<FastifyInstance> {
  const app = await buildApp();
  await app.ready();
  return app;
}
export async function stopApp(app: FastifyInstance): Promise<void> {
  await app.close(); // does NOT touch the shared pg pool — see index.ts's top-level after()
}

export async function resetDb(): Promise<void> {
  await pool.query(`
    TRUNCATE TABLE
      auth_audit_log, webauthn_challenges, otp_codes,
      verification_tokens, passkeys, sessions, users
    RESTART IDENTITY CASCADE
  `);
}

export async function clearMailbox(): Promise<void> {
  await fetch(`${MAILPIT_URL}/api/v1/messages`, { method: 'DELETE' });
}

export async function latestEmailTo(address: string): Promise<{ subject: string; text: string; html: string }> {
  const list = (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=25`).then(r => r.json())) as {
    messages: { ID: string; To: { Address: string }[] }[];
  };
  const match = list.messages.find(m => m.To.some(t => t.Address.toLowerCase() === address.toLowerCase()));
  if (!match) throw new Error(`No email found for ${address} — is mailpit running on :8025?`);
  const full = (await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`).then(r => r.json())) as {
    Subject: string; Text: string; HTML: string;
  };
  return { subject: full.Subject, text: full.Text, html: full.HTML };
}

export function extractToken(emailText: string): string {
  const match = emailText.match(/[?&]token=([^\s&]+)/);
  if (!match) throw new Error(`Could not find token in email body:\n${emailText}`);
  return decodeURIComponent(match[1]!);
}
```

New file `src/__tests__/integration/auth.flows.test.ts`:
```ts
// src/__tests__/integration/auth.flows.test.ts
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { startApp, stopApp, resetDb, clearMailbox, latestEmailTo, extractToken } from './helpers.js';

describe('auth flows (real Postgres + Mailpit)', () => {
  let app: FastifyInstance;

  before(async () => { app = await startApp(); });
  after(async () => { await stopApp(app); });
  beforeEach(async () => { await resetDb(); await clearMailbox(); });

  it('registers, verifies email, logs in, refreshes, logs out', async () => {
    const email = 'integration-test@example.com';

    const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'correct-horse-1' } });
    assert.equal(reg.statusCode, 201);
    assert.equal(reg.json().data.user.emailVerified, false);
    assert.ok(reg.json().data.accessToken);

    const { text } = await latestEmailTo(email);
    const token = extractToken(text);

    const verify = await app.inject({ method: 'POST', url: '/api/auth/verify-email', payload: { token } });
    assert.equal(verify.statusCode, 200);

    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'correct-horse-1' } });
    assert.equal(login.statusCode, 200);
    const rt = login.cookies.find(c => c.name === 'rt');
    assert.ok(rt, 'expected refresh-token cookie to be set');

    const refresh = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt: rt!.value } });
    assert.equal(refresh.statusCode, 200);
    assert.ok(refresh.json().data.accessToken);

    const me = await app.inject({
      method: 'GET', url: '/api/auth/me',
      headers: { authorization: `Bearer ${login.json().data.accessToken}` },
    });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().data.user.email, email);
  });

  it('rejects duplicate registration while unverified', async () => {
    const email = 'dup-test@example.com';
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'correct-horse-1' } });
    const second = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'another-pass-1' } });
    assert.equal(second.statusCode, 409);
    assert.equal(second.json().error.code, 'REGISTRATION_PENDING');
  });

  it('locks the account after too many bad passwords', async () => {
    const email = 'lockout-test@example.com';
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'correct-horse-1' } });

    let last;
    for (let i = 0; i < 5; i++) {
      last = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'wrong-password' } });
    }
    assert.equal(last!.statusCode, 403);
    assert.equal(last!.json().error.code, 'ACCOUNT_LOCKED');
  });

  it('detects refresh-token reuse and revokes the whole session family', async () => {
    const email = 'reuse-test@example.com';
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'correct-horse-1' } });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'correct-horse-1' } });
    const rt = login.cookies.find(c => c.name === 'rt')!.value;

    const first = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt } });
    assert.equal(first.statusCode, 200);

    const replay = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt } }); // reuse the old token
    assert.equal(replay.statusCode, 401);
    assert.equal(replay.json().error.code, 'TOKEN_REUSE');

    const newRt = first.cookies.find(c => c.name === 'rt')!.value;
    const afterRevoke = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt: newRt } });
    assert.equal(afterRevoke.statusCode, 401); // whole family revoked, even the just-rotated token
  });

  it('password reset issues a new password and revokes existing sessions', async () => {
    const email = 'reset-test@example.com';
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'original-pass-1' } });
    const loginBefore = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'original-pass-1' } });
    const rtBefore = loginBefore.cookies.find(c => c.name === 'rt')!.value;

    await clearMailbox();
    await app.inject({ method: 'POST', url: '/api/auth/password/reset-request', payload: { email } });
    const { text } = await latestEmailTo(email);
    const token = extractToken(text);

    const confirm = await app.inject({ method: 'POST', url: '/api/auth/password/reset-confirm', payload: { token, newPassword: 'brand-new-pass-1' } });
    assert.equal(confirm.statusCode, 200);

    const oldPassLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'original-pass-1' } });
    assert.equal(oldPassLogin.statusCode, 401);

    const newPassLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'brand-new-pass-1' } });
    assert.equal(newPassLogin.statusCode, 200);

    const staleRefresh = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { rt: rtBefore } });
    assert.equal(staleRefresh.statusCode, 401); // old session revoked by the reset
  });
});
```

New file `src/__tests__/integration/auth.admin.test.ts`:
```ts
// src/__tests__/integration/auth.admin.test.ts
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { startApp, stopApp, resetDb } from './helpers.js';
import { adminConfig } from '../../lib/config.js';

describe('admin introspection (real Postgres)', () => {
  let app: FastifyInstance;
  before(async () => { app = await startApp(); });
  after(async () => { await stopApp(app); });
  beforeEach(resetDb);

  it('lists a freshly registered user and can unlock/revoke', async () => {
    const email = 'admin-visible@example.com';
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'correct-horse-1' } });

    const list = await app.inject({
      method: 'GET', url: `/api/admin/users?email=${encodeURIComponent(email)}`,
      headers: { authorization: `Bearer ${adminConfig.superadminSecret}` },
    });
    assert.equal(list.statusCode, 200);
    const user = list.json().data.users[0];
    assert.equal(user.email, email);

    const unlock = await app.inject({
      method: 'POST', url: `/api/admin/users/${user.id}/unlock`,
      headers: { authorization: `Bearer ${adminConfig.superadminSecret}` },
    });
    assert.equal(unlock.statusCode, 200);

    const revoke = await app.inject({
      method: 'DELETE', url: `/api/admin/users/${user.id}/sessions`,
      headers: { authorization: `Bearer ${adminConfig.superadminSecret}` },
    });
    assert.equal(revoke.statusCode, 200);
  });
});
```

New file `src/__tests__/integration/auth.totp.test.ts`:
```ts
// src/__tests__/integration/auth.totp.test.ts
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authenticator } from 'otplib';
import type { FastifyInstance } from 'fastify';
import { startApp, stopApp, resetDb } from './helpers.js';

describe('TOTP enrollment + login gate', () => {
  let app: FastifyInstance;
  before(async () => { app = await startApp(); });
  after(async () => { await stopApp(app); });
  beforeEach(resetDb);

  async function registerAndLogin(email: string, password: string): Promise<string> {
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password } });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
    return login.json().data.accessToken as string;
  }

  it('enrolls TOTP and then requires it on login', async () => {
    const email = 'totp-test@example.com';
    const password = 'correct-horse-1';
    const accessToken = await registerAndLogin(email, password);

    const setup = await app.inject({ method: 'GET', url: '/api/auth/totp/setup', headers: { authorization: `Bearer ${accessToken}` } });
    assert.equal(setup.statusCode, 200);
    const { secret } = setup.json().data as { secret: string };

    const code = authenticator.generate(secret);
    const verifySetup = await app.inject({
      method: 'POST', url: '/api/auth/totp/verify-setup',
      headers: { authorization: `Bearer ${accessToken}` }, payload: { code },
    });
    assert.equal(verifySetup.statusCode, 200);

    const loginNoCode = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
    assert.equal(loginNoCode.statusCode, 200);
    assert.equal(loginNoCode.json().data.requiresTotpStep, true);

    const freshCode = authenticator.generate(secret);
    const loginWithCode = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password, totpCode: freshCode } });
    assert.equal(loginWithCode.statusCode, 200);
    assert.ok(loginWithCode.json().data.accessToken);
  });
});
```

New file `src/__tests__/integration/index.ts` — the single explicit entry point passed to `node --test` (avoids depending on Node's default `.test.ts` discovery glob, which varies by Node version):
```ts
// src/__tests__/integration/index.ts
import { before, after } from 'node:test';
import { pool } from '../../db/pool.js';
import { runMigrations } from '../../db/migrations.js';

before(async () => { await runMigrations(); });
after(async () => { await pool.end(); }); // close the shared pg pool exactly once, after every suite

import './auth.flows.test.js';
import './auth.admin.test.js';
import './auth.totp.test.js';
```

`package.json` scripts — add:
```json
"test:integration": "node --env-file=.env.test --import tsx --test src/__tests__/integration/index.ts",
```

**Not covered yet:** a full WebAuthn/passkey ceremony needs a simulated authenticator (keypair + CBOR attestation) to drive `verifyRegistrationResponse`/`verifyAuthenticationResponse` — meaningfully more setup than the rest of this suite. Flagging as a follow-up rather than including a shallow/fake version here.

## 13. Final `package.json` scripts block

```json
"scripts": {
  "local": "tsx watch src/server.ts",
  "build": "tsc",
  "start": "node dist/server.js",
  "scaffold": "tsx scripts/scaffold.ts",
  "typecheck": "tsc --noEmit",
  "lint": "eslint .",
  "lint:fix": "eslint . --fix",
  "format": "prettier --write .",
  "format:check": "prettier --check .",
  "test:smoke": "tsx src/__tests__/smoke.ts",
  "test:integration": "node --env-file=.env.test --import tsx --test src/__tests__/integration/index.ts",
  "test": "npm run test:smoke && npm run test:integration",
  "verify": "npm run typecheck && npm run lint && npm run format:check && npm run test"
}
```

## 14. Run it

```bash
npm install -D eslint @eslint/js typescript-eslint eslint-config-prettier prettier
docker compose up -d postgres mailpit
docker compose exec postgres psql -U postgres -c "CREATE DATABASE authenticate_test;"
cp .env.test.example .env.test

npm run lint
npm run format:check
npm run test:smoke
npm run test:integration
npm run verify     # everything, in order
```

## 15. Optional — CI (GitHub Actions)

`.github/workflows/ci.yml`:
```yaml
name: CI
on: [push, pull_request]
jobs:
  verify:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env: { POSTGRES_USER: postgres, POSTGRES_PASSWORD: postgres, POSTGRES_DB: authenticate_test }
        ports: ['5432:5432']
        options: >-
          --health-cmd "pg_isready -U postgres" --health-interval 5s --health-timeout 5s --health-retries 10
      mailpit:
        image: axllent/mailpit:latest
        ports: ['1025:1025', '8025:8025']
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - run: cp .env.test.example .env.test
      - run: npm run verify
```