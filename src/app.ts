// src/app.ts — Fastify application factory.
import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import cookie from '@fastify/cookie';
import { config } from './lib/config.js';
import timingPlugin from './middleware/timing.js';
import errorHandlerPlugin from './middleware/errorHandler.js';
import requestLogger from './middleware/requestLogger.js';
import securityPlugin from './plugins/security.js';
import { registerRoutes } from './routes/index.js';
import docsPlugin from './plugins/docs.js';

export async function buildApp() {
  const fastify = Fastify({
    logger: {
      level: config.logLevel,
      ...(config.env === 'development' && {
        transport: {
          target: 'pino-pretty',
          options: {
            translateTime: 'HH:MM:ss',
            ignore: 'pid,hostname',
            colorize: true,
          },
        },
      }),
    },
    requestIdHeader: 'x-request-id',
    requestIdLogLabel: 'requestId',
    disableRequestLogging: true,
    ajv: {
      customOptions: {
        removeAdditional: false,
        allErrors: true,
        formats: { email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
      },
    },
  });
  await fastify.register(sensible);
  await fastify.register(cookie, {
    secret: config.cookie.secret,
    hook: 'onRequest',
    parseOptions: {},
  });
  await fastify.register(timingPlugin);
  await fastify.register(errorHandlerPlugin);
  await fastify.register(securityPlugin);
  await fastify.register(requestLogger);
  if (config.docs.enabled) await fastify.register(docsPlugin);
  await registerRoutes(fastify);
  return fastify;
}
