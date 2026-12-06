// src/plugins/auditLog.ts
// ─────────────────────────────────────────────────────────────────────────────
// Scoped Fastify plugin — captures every request/response inside the auth
// router and writes a sanitised record to auth_audit_log.
//
// Registered WITHOUT fp() — intentional. Without fp() the plugin is SCOPED:
// hooks only fire for routes registered in the same plugin context (auth router).
//
// Key decisions:
//   - preHandler: capture sanitised request body (after parsing, before handler)
//   - onSend: capture sanitised response body (only hook that sees serialised payload)
//   - onResponse: write to DB fire-and-forget via setImmediate (zero request latency)
//   - STRIP_KEYS: passwords, secrets, tokens never stored
//   - Probabilistic prune (1% of inserts): keeps table under AUDIT_LOG_MAX_ROWS
// ─────────────────────────────────────────────────────────────────────────────
import type { FastifyPluginAsync } from 'fastify';
import { query } from '../db/pool.js';
import { adminConfig } from '../lib/config.js';

const STRIP_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'password_hash',
  'totp_secret',
  'code',
  'token',
  'registrationResponse',
  'authenticationResponse',
]);

function sanitise(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    out[k] = STRIP_KEYS.has(k)
      ? '[REDACTED]'
      : v && typeof v === 'object' && !Array.isArray(v)
        ? sanitise(v)
        : v;
  }
  return out;
}

async function pruneIfNeeded(): Promise<void> {
  try {
    await query(
      `DELETE FROM auth_audit_log WHERE id IN (
         SELECT id FROM auth_audit_log ORDER BY id DESC OFFSET $1
       )`,
      [adminConfig.auditLogMaxRows],
    );
  } catch {
    /* best-effort */
  }
}

const auditLogPlugin: FastifyPluginAsync = async (fastify) => {
  // Capture request body before handler runs
  fastify.addHook('preHandler', async (req) => {
    (req as unknown as Record<string, unknown>)['_auditReqBody'] = sanitise(req.body);
  });

  // Capture response body — must return payload unchanged
  fastify.addHook('onSend', async (req, _reply, payload) => {
    try {
      const parsed = typeof payload === 'string' ? JSON.parse(payload) : null;
      (req as unknown as Record<string, unknown>)['_auditResBody'] = sanitise(parsed);
    } catch {
      /* non-JSON payload: 204, etc. */
    }
    return payload;
  });

  // Write audit record fire-and-forget after response is sent
  fastify.addHook('onResponse', async (req, reply) => {
    const r = req as unknown as Record<string, unknown>;
    const durationMs =
      req.startTime !== undefined
        ? Math.round(Number(process.hrtime.bigint() - req.startTime) / 1_000_000)
        : null;
    const userId = (req as { user?: { sub?: string } }).user?.sub ?? null;
    const reqBody = (r['_auditReqBody'] as Record<string, unknown> | null) ?? null;
    const resBody = (r['_auditResBody'] as Record<string, unknown> | null) ?? null;
    const errCode = (resBody as { error?: { code?: string } } | null)?.error?.code ?? null;

    setImmediate(() => {
      query(
        `INSERT INTO auth_audit_log
           (request_id,method,path,status_code,user_id,ip_address,user_agent,
            request_body,response_body,duration_ms,error_code)
         VALUES ($1,$2,$3,$4,$5,$6::inet,$7,$8,$9,$10,$11)`,
        [
          req.id,
          req.method,
          req.url,
          reply.statusCode,
          userId,
          req.ip ?? null,
          req.headers['user-agent'] ?? null,
          reqBody ? JSON.stringify(reqBody) : null,
          resBody ? JSON.stringify(resBody) : null,
          durationMs,
          errCode,
        ],
      )
        .then(() => {
          if (Math.random() < 0.01) pruneIfNeeded();
        })
        .catch((err: Error) => {
          console.error('[audit] write failed:', err.message);
        });
    });
  });
};

export default auditLogPlugin;
