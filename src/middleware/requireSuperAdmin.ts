// src/middleware/requireSuperAdmin.ts
// ─────────────────────────────────────────────────────────────────────────────
// Validates the static SUPERADMIN_SECRET bearer token on /api/admin/* routes.
//
// Design: static token, NOT a JWT — intentional.
//   • Admin tooling runs in controlled environments (CI, ops dashboards).
//   • Kept entirely separate from user auth so no user-auth bug can grant admin access.
//   • Constant-time comparison prevents timing oracle attacks.
//   • Rotated out-of-band by updating env var + redeploy.
//
// Usage: fastify.addHook('preHandler', requireSuperAdmin)  — applied once on the
// admin plugin scope so every admin route is automatically protected.
// ─────────────────────────────────────────────────────────────────────────────
import type { FastifyRequest, FastifyReply } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { adminConfig } from '../lib/config.js';
import { fail } from '../lib/respond.js';

const EXPECTED = Buffer.from(adminConfig.superadminSecret);

export async function requireSuperAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    fail(req, reply, 401, 'ADMIN_AUTH_REQUIRED', 'Superadmin bearer token required');
    return;
  }
  const provided = Buffer.from(header.slice(7));
  // Pad both to the same length so comparison time is constant regardless of token length
  const maxLen = Math.max(provided.length, EXPECTED.length);
  const a = Buffer.alloc(maxLen, 0);
  provided.copy(a);
  const b = Buffer.alloc(maxLen, 0);
  EXPECTED.copy(b);
  const match = timingSafeEqual(a, b) && provided.length === EXPECTED.length;
  if (!match) {
    req.log.warn({ ip: req.ip, userAgent: req.headers['user-agent'] }, 'superadmin auth failed');
    fail(req, reply, 403, 'ADMIN_FORBIDDEN', 'Invalid superadmin token');
  }
}
