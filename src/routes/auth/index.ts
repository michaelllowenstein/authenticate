// src/routes/auth/index.ts — Auth route family registered at /api/auth/*
import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import { ok, created, noContent, fail } from '../../lib/respond.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { config } from '../../lib/config.js';
import * as svc from './auth.service.js';
import { AuthError } from './auth.service.js';
import type { OtpPurpose } from '../../types/auth.js';
import auditLogPlugin from '../../plugins/auditLog.js';

const STATUS: Record<string, number> = {
  INVALID_CREDENTIALS: 401,
  INVALID_TOKEN: 401,
  TOKEN_EXPIRED: 401,
  TOKEN_REUSE: 401,
  SESSION_REVOKED: 401,
  MISSING_TOKEN: 401,
  ACCOUNT_LOCKED: 403,
  REGISTRATION_PENDING: 409,
  TOTP_ALREADY_ENABLED: 409,
  TOTP_NOT_ENABLED: 409,
  TOTP_NOT_INITIALIZED: 400,
  INVALID_TOTP: 422,
  INVALID_OTP: 422,
  OTP_EXHAUSTED: 429,
  WEBAUTHN_VERIFY_FAILED: 422,
  WEBAUTHN_CHALLENGE_MISSING: 400,
  PASSKEY_NOT_FOUND: 404,
  SESSION_NOT_FOUND: 404,
  USER_NOT_FOUND: 404,
};
function handleErr(err: unknown, req: FastifyRequest, reply: FastifyReply): void {
  if (err instanceof AuthError) {
    fail(req, reply, STATUS[err.code] ?? 400, err.code, err.message);
    return;
  }
  throw err;
}
function setRtCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(config.cookie.refreshName, token, {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    path: '/api/auth/refresh',
    maxAge: config.jwt.refreshExpiresSeconds,
  });
}
function clearRtCookie(reply: FastifyReply): void {
  reply.clearCookie(config.cookie.refreshName, { path: '/api/auth/refresh' });
}
function clientInfo(req: FastifyRequest) {
  return {
    userAgent: req.headers['user-agent'] ?? null,
    ipAddress: req.ip ?? null,
  };
}

const AUTH_RL = {
  max: config.rateLimit.auth.max,
  timeWindow: config.rateLimit.auth.windowMs,
};
const OTP_RL = {
  max: config.rateLimit.otp.max,
  timeWindow: config.rateLimit.otp.windowMs,
};

const authRoutes: FastifyPluginAsync = async (fastify) => {
  // Audit log registered FIRST — hooks must be added before routes in this scope
  await fastify.register(auditLogPlugin);

  fastify.post<{
    Body: { email: string; password: string; displayName?: string };
  }>(
    '/register',
    {
      config: { rateLimit: AUTH_RL },
      schema: {
        tags: ['auth'],
        summary: 'Register a new account with email + password',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email', maxLength: 254 },
            password: { type: 'string', minLength: 8, maxLength: 128 },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const { userAgent, ipAddress } = clientInfo(req);
        const r = await svc.register(
          req.body.email,
          req.body.password,
          req.body.displayName ?? null,
          userAgent,
          ipAddress,
        );
        setRtCookie(reply, r.refreshToken);
        created(req, reply, { user: r.user, accessToken: r.accessToken });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.post<{
    Body: { email: string; password: string; totpCode?: string };
  }>(
    '/login',
    {
      config: { rateLimit: AUTH_RL },
      schema: {
        tags: ['auth'],
        summary: 'Login with email + password (+ TOTP if enabled)',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 1, maxLength: 128 },
            totpCode: { type: 'string', minLength: 6, maxLength: 8 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const { userAgent, ipAddress } = clientInfo(req);
        const r = await svc.login(
          req.body.email,
          req.body.password,
          req.body.totpCode ?? null,
          userAgent,
          ipAddress,
        );
        if (r.requiresTotpStep) {
          ok(req, reply, { requiresTotpStep: true, user: r.user });
          return;
        }
        setRtCookie(reply, r.refreshToken);
        ok(req, reply, { user: r.user, accessToken: r.accessToken });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.post('/refresh', { config: { rateLimit: false } }, async (req, reply) => {
    try {
      const rawToken = req.cookies?.[config.cookie.refreshName];
      if (!rawToken)
        return fail(req, reply, 401, 'MISSING_TOKEN', 'No refresh token cookie present');
      const { userAgent, ipAddress } = clientInfo(req);
      const r = await svc.refresh(rawToken, userAgent, ipAddress);
      setRtCookie(reply, r.refreshToken);
      ok(req, reply, { accessToken: r.accessToken });
    } catch (err) {
      clearRtCookie(reply);
      handleErr(err, req, reply);
    }
  });

  fastify.post('/logout', { preHandler: [requireAuth] }, async (req, reply) => {
    await svc.logout(req.user.sessionId);
    clearRtCookie(reply);
    noContent(reply);
  });
  fastify.post('/logout-all', { preHandler: [requireAuth] }, async (req, reply) => {
    await svc.logoutAll(req.user.sub);
    clearRtCookie(reply);
    noContent(reply);
  });
  fastify.get('/me', { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      ok(req, reply, { user: await svc.getMe(req.user.sub) });
    } catch (err) {
      handleErr(err, req, reply);
    }
  });

  fastify.post<{ Body: { token: string } }>(
    '/verify-email',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          properties: { token: { type: 'string', minLength: 10 } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.verifyEmail(req.body.token);
        ok(req, reply, { message: 'Email verified successfully' });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.post<{ Body: { email: string } }>(
    '/magic-link/request',
    {
      config: { rateLimit: OTP_RL },
      schema: {
        body: {
          type: 'object',
          required: ['email'],
          properties: { email: { type: 'string', format: 'email' } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      await svc.requestMagicLink(req.body.email);
      ok(req, reply, {
        message: 'If that email is registered, a sign-in link is on its way.',
      });
    },
  );
  fastify.post<{ Body: { token: string } }>(
    '/magic-link/verify',
    {
      config: { rateLimit: AUTH_RL },
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          properties: { token: { type: 'string', minLength: 10 } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const { userAgent, ipAddress } = clientInfo(req);
        const r = await svc.verifyMagicLink(req.body.token, userAgent, ipAddress);
        setRtCookie(reply, r.refreshToken);
        ok(req, reply, { user: r.user, accessToken: r.accessToken });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.post<{ Body: { purpose: OtpPurpose } }>(
    '/otp/send',
    {
      preHandler: [requireAuth],
      config: { rateLimit: OTP_RL },
      schema: {
        body: {
          type: 'object',
          required: ['purpose'],
          properties: {
            purpose: {
              type: 'string',
              enum: ['login', 'email_verify', '2fa_step'],
            },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.sendOtp(req.user.sub, req.body.purpose);
        ok(req, reply, { message: 'OTP sent to your email address' });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{ Body: { code: string; purpose: OtpPurpose } }>(
    '/otp/verify',
    {
      preHandler: [requireAuth],
      config: { rateLimit: OTP_RL },
      schema: {
        body: {
          type: 'object',
          required: ['code', 'purpose'],
          properties: {
            code: { type: 'string', minLength: 4, maxLength: 10 },
            purpose: {
              type: 'string',
              enum: ['login', 'email_verify', '2fa_step'],
            },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.verifyOtp(req.user.sub, req.body.code, req.body.purpose);
        ok(req, reply, { verified: true });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.post<{ Body: { email: string } }>(
    '/password/reset-request',
    {
      config: { rateLimit: OTP_RL },
      schema: {
        body: {
          type: 'object',
          required: ['email'],
          properties: { email: { type: 'string', format: 'email' } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      await svc.requestPasswordReset(req.body.email);
      ok(req, reply, {
        message: 'If that email is registered, a reset link is on its way.',
      });
    },
  );
  fastify.post<{ Body: { token: string; newPassword: string } }>(
    '/password/reset-confirm',
    {
      config: { rateLimit: AUTH_RL },
      schema: {
        body: {
          type: 'object',
          required: ['token', 'newPassword'],
          properties: {
            token: { type: 'string', minLength: 10 },
            newPassword: { type: 'string', minLength: 8, maxLength: 128 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.confirmPasswordReset(req.body.token, req.body.newPassword);
        clearRtCookie(reply);
        ok(req, reply, {
          message: 'Password reset. Please log in with your new password.',
        });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{ Body: { currentPassword: string; newPassword: string } }>(
    '/password/change',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string', minLength: 1, maxLength: 128 },
            newPassword: { type: 'string', minLength: 8, maxLength: 128 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.changePassword(req.user.sub, req.body.currentPassword, req.body.newPassword);
        ok(req, reply, { message: 'Password changed successfully' });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.get('/totp/setup', { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      ok(req, reply, await svc.totpSetupInit(req.user.sub));
    } catch (err) {
      handleErr(err, req, reply);
    }
  });
  fastify.post<{ Body: { code: string } }>(
    '/totp/verify-setup',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          required: ['code'],
          properties: { code: { type: 'string', minLength: 6, maxLength: 8 } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        ok(req, reply, await svc.totpSetupVerify(req.user.sub, req.body.code));
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.delete<{ Body: { code: string } }>(
    '/totp',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          required: ['code'],
          properties: { code: { type: 'string', minLength: 6, maxLength: 8 } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        await svc.totpDisable(req.user.sub, req.body.code);
        noContent(reply);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.post('/passkeys/register/init', { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      ok(req, reply, await svc.passkeyRegisterInit(req.user.sub));
    } catch (err) {
      handleErr(err, req, reply);
    }
  });
  fastify.post<{ Body: { registrationResponse: unknown; name?: string } }>(
    '/passkeys/register/verify',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          required: ['registrationResponse'],
          properties: {
            registrationResponse: { type: 'object' },
            name: { type: 'string', maxLength: 100 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        created(
          req,
          reply,
          await svc.passkeyRegisterVerify(
            req.user.sub,
            req.body.registrationResponse,
            req.body.name ?? null,
          ),
        );
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{ Body: { email?: string } }>(
    '/passkeys/auth/init',
    {
      config: { rateLimit: AUTH_RL },
      schema: {
        body: {
          type: 'object',
          properties: { email: { type: 'string', format: 'email' } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        ok(req, reply, await svc.passkeyAuthInit(req.body.email));
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.post<{ Body: { authenticationResponse: unknown } }>(
    '/passkeys/auth/verify',
    {
      config: { rateLimit: AUTH_RL },
      schema: {
        body: {
          type: 'object',
          required: ['authenticationResponse'],
          properties: { authenticationResponse: { type: 'object' } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const { userAgent, ipAddress } = clientInfo(req);
        const r = await svc.passkeyAuthVerify(
          req.body.authenticationResponse,
          userAgent,
          ipAddress,
        );
        setRtCookie(reply, r.refreshToken);
        ok(req, reply, { user: r.user, accessToken: r.accessToken });
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
  fastify.get('/passkeys', { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      ok(req, reply, { passkeys: await svc.listPasskeys(req.user.sub) });
    } catch (err) {
      handleErr(err, req, reply);
    }
  });
  fastify.delete<{ Params: { credentialId: string } }>(
    '/passkeys/:credentialId',
    {
      preHandler: [requireAuth],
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
        await svc.deletePasskey(req.user.sub, req.params.credentialId);
        noContent(reply);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );

  fastify.get('/sessions', { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      ok(req, reply, { sessions: await svc.getSessions(req.user.sub) });
    } catch (err) {
      handleErr(err, req, reply);
    }
  });
  fastify.delete<{ Params: { sessionId: string } }>(
    '/sessions/:sessionId',
    {
      preHandler: [requireAuth],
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
        await svc.revokeSession(req.user.sub, req.params.sessionId);
        noContent(reply);
      } catch (err) {
        handleErr(err, req, reply);
      }
    },
  );
};

export default authRoutes;
