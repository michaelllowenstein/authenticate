// src/routes/admin/index.ts — Admin route family registered at /api/admin/*
// ALL routes protected by requireSuperAdmin hook applied to the entire scope.
import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import { ok, created, noContent, fail } from '../../lib/respond.js';
import { requireSuperAdmin } from '../../middleware/requireSuperAdmin.js';
import * as svc from './admin.service.js';
import { AdminError } from './admin.service.js';

const STATUS: Record<string, number> = {
  USER_NOT_FOUND: 404,
  SESSION_NOT_FOUND: 404,
  PASSKEY_NOT_FOUND: 404,
  EMAIL_CONFLICT: 409,
  NO_CHANGES: 400,
};
function handleErr(err: unknown, req: FastifyRequest, reply: FastifyReply): void {
  if (err instanceof AdminError) {
    fail(req, reply, STATUS[err.code] ?? 400, err.code, err.message);
    return;
  }
  throw err;
}
const UserIdParam = {
  type: 'object',
  required: ['userId'],
  properties: { userId: { type: 'string' } },
} as const;

const adminAuthRoutes: FastifyPluginAsync = async (fastify) => {
  // One hook covers every route registered in this plugin scope
  fastify.addHook('preHandler', requireSuperAdmin);

  // ── Audit log ──────────────────────────────────────────────────────────────
  fastify.get<{
    Querystring: {
      userId?: string;
      path?: string;
      method?: string;
      statusCode?: number;
      errorCode?: string;
      since?: string;
      until?: string;
      limit?: number;
      offset?: number;
    };
  }>(
    '/audit',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            userId: { type: 'string' },
            path: { type: 'string' },
            method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] },
            statusCode: { type: 'integer', minimum: 100, maximum: 599 },
            errorCode: { type: 'string' },
            since: { type: 'string' },
            until: { type: 'string' },
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const q = req.query;
        ok(
          req,
          reply,
          await svc.queryAuditLog({
            userId: q.userId,
            path: q.path,
            method: q.method,
            statusCode: q.statusCode,
            errorCode: q.errorCode,
            since: q.since,
            until: q.until,
            limit: q.limit ?? 50,
            offset: q.offset ?? 0,
          }),
        );
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  // Must be before /:id to avoid route collision
  fastify.get('/audit/stats', {}, async (req, reply) => {
    try {
      ok(req, reply, await svc.getAuditStats());
    } catch (err) {
      handleErr(err, req, reply);
    }
  });

  fastify.get<{ Params: { id: string } }>(
    '/audit/:id',
    {
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
    },
    async (req, reply) => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id))
          return fail(req, reply, 400, 'INVALID_ID', 'Audit log id must be an integer');
        const entry = await svc.getAuditEntry(id);
        if (!entry) return fail(req, reply, 404, 'ENTRY_NOT_FOUND', `Audit entry ${id} not found`);
        ok(req, reply, entry);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  // ── Users ──────────────────────────────────────────────────────────────────
  fastify.get<{
    Querystring: {
      email?: string;
      emailVerified?: boolean;
      totpEnabled?: boolean;
      locked?: boolean;
      limit?: number;
      offset?: number;
    };
  }>(
    '/users',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            emailVerified: { type: 'boolean' },
            totpEnabled: { type: 'boolean' },
            locked: { type: 'boolean' },
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const q = req.query;
        ok(
          req,
          reply,
          await svc.listUsers({
            email: q.email,
            emailVerified: q.emailVerified,
            totpEnabled: q.totpEnabled,
            locked: q.locked,
            limit: q.limit ?? 50,
            offset: q.offset ?? 0,
          }),
        );
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  // Must be before /:userId
  fastify.get<{ Params: { email: string } }>(
    '/users/by-email/:email',
    {
      schema: {
        params: { type: 'object', required: ['email'], properties: { email: { type: 'string' } } },
      },
    },
    async (req, reply) => {
      try {
        const user = await svc.getUserByEmail(decodeURIComponent(req.params.email));
        if (!user) return fail(req, reply, 404, 'USER_NOT_FOUND', 'No user with that email');
        ok(req, reply, { user });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.get<{ Params: { userId: string } }>(
    '/users/:userId',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        const user = await svc.getUserById(req.params.userId);
        if (!user) return fail(req, reply, 404, 'USER_NOT_FOUND', 'User not found');
        ok(req, reply, { user });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.patch<{
    Params: { userId: string };
    Body: {
      email?: string;
      emailVerified?: boolean;
      displayName?: string | null;
      avatarUrl?: string | null;
      newPassword?: string;
      totpEnabled?: false;
      failedLoginAttempts?: number;
      lockedUntil?: string | null;
    };
  }>(
    '/users/:userId',
    {
      schema: {
        params: UserIdParam,
        body: {
          type: 'object',
          minProperties: 1,
          properties: {
            email: { type: 'string', format: 'email' },
            emailVerified: { type: 'boolean' },
            displayName: { type: ['string', 'null'], maxLength: 100 },
            avatarUrl: { type: ['string', 'null'], maxLength: 500 },
            newPassword: { type: 'string', minLength: 8, maxLength: 128 },
            totpEnabled: { type: 'boolean', enum: [false] },
            failedLoginAttempts: { type: 'integer', minimum: 0 },
            lockedUntil: { type: ['string', 'null'] },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        ok(req, reply, { user: await svc.patchUser(req.params.userId, req.body) });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.delete<{ Params: { userId: string } }>(
    '/users/:userId',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        await svc.deleteUser(req.params.userId);
        noContent(reply);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{ Params: { userId: string } }>(
    '/users/:userId/unlock',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        await svc.unlockUser(req.params.userId);
        ok(req, reply, { message: 'Account unlocked' });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{ Params: { userId: string } }>(
    '/users/:userId/verify-email',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        await svc.forceVerifyEmail(req.params.userId);
        ok(req, reply, { message: 'Email marked as verified' });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  // ── Sessions ───────────────────────────────────────────────────────────────
  fastify.get<{ Params: { userId: string } }>(
    '/users/:userId/sessions',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        ok(req, reply, { sessions: await svc.listSessionsForUser(req.params.userId) });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.delete<{ Params: { userId: string } }>(
    '/users/:userId/sessions',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        ok(req, reply, await svc.revokeAllSessionsForUser(req.params.userId));
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.delete<{ Params: { sessionId: string } }>(
    '/sessions/:sessionId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['sessionId'],
          properties: { sessionId: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.revokeSessionAdmin(req.params.sessionId);
        noContent(reply);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  // ── Passkeys ───────────────────────────────────────────────────────────────
  fastify.get<{ Params: { userId: string } }>(
    '/users/:userId/passkeys',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        ok(req, reply, { passkeys: await svc.listPasskeysForUser(req.params.userId) });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.delete<{ Params: { credentialId: string } }>(
    '/passkeys/:credentialId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['credentialId'],
          properties: { credentialId: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.deletePasskeyAdmin(req.params.credentialId);
        noContent(reply);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  // ── Verification tokens ────────────────────────────────────────────────────
  fastify.get<{ Params: { userId: string } }>(
    '/users/:userId/tokens',
    { schema: { params: UserIdParam } },
    async (req, reply) => {
      try {
        ok(req, reply, { tokens: await svc.listPendingTokensForUser(req.params.userId) });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{
    Params: { userId: string };
    Body: { type?: 'email_verify' | 'password_reset' | 'magic_link' };
  }>(
    '/users/:userId/tokens/invalidate',
    {
      schema: {
        params: UserIdParam,
        body: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['email_verify', 'password_reset', 'magic_link'] },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        ok(req, reply, await svc.invalidateAllTokensForUser(req.params.userId, req.body?.type));
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
};

export default adminAuthRoutes;
