// src/middleware/requireAuth.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyAccessToken, isExpiredError } from '../lib/token.js';
import { fail } from '../lib/respond.js';

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    fail(req, reply, 401, 'MISSING_TOKEN', 'Authorization: Bearer <token> required');
    return;
  }
  try {
    req.user = await verifyAccessToken(header.slice(7));
  } catch (err) {
    if (isExpiredError(err)) {
      fail(req, reply, 401, 'TOKEN_EXPIRED', 'Access token expired — call /api/auth/refresh');
    } else {
      fail(req, reply, 401, 'INVALID_TOKEN', 'Token is invalid or malformed');
    }
  }
}
export async function optionalAuth(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return;
  try {
    req.user = await verifyAccessToken(header.slice(7));
  } catch {
    /* silent */
  }
}
