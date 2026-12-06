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
          'Authenticate is a secure, flexible, and extensible authentication and authorization service with password + passkey (WenAuthn) + TOTP + Email-OTP method support.' +
          'Responses are standardized with a common envelope structure, and the API is fully documented with OpenAPI/Swagger.',
        version: process.env['npm_package_version'] ?? '1.0.0',
      },
      servers: [
        {
          url: `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`,
          description: config.env,
        },
      ],
      tags: [
        {
          name: 'auth',
          description: 'Registration, login, sessions, MFA (TOTP / passkeys / email OTP)',
        },
        {
          name: 'admin',
          description: 'Superadmin introspection — requires SUPERADMIN_SECRET bearer token',
        },
        { name: 'system', description: 'Health and readiness probes' },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
            description: 'Access token from /api/auth/login or /refresh',
          },
          superadminAuth: {
            type: 'http',
            scheme: 'bearer',
            description: 'Static SUPERADMIN_SECRET',
          },
        },
      },
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: { docExpansion: 'list', deepLinking: false, persistAuthorization: true },
    staticCSP: true, // keeps swagger-ui assets working if you ever turn helmet's CSP back on
  });
};

export default fp(docsPlugin, { fastify: '4.x', name: 'docs' });
