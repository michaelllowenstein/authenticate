// src/middleware/errorHandler.ts
import fp from 'fastify-plugin';
import type { FastifyPluginAsync, FastifyError } from 'fastify';
import { fail } from '../lib/respond.js';

const errorHandlerPlugin: FastifyPluginAsync = async (fastify) => {
  fastify.setErrorHandler((error: FastifyError, req, reply) => {
    const status = error.statusCode ?? 500;
    const isDev = process.env['NODE_ENV'] !== 'production';
    if (status === 400 && error.validation) {
      fail(req, reply, 400, 'VALIDATION_ERROR', 'Request validation failed', error.validation);
      return;
    }
    if (status === 404) {
      fail(req, reply, 404, 'NOT_FOUND', `Route not found: ${req.method} ${req.url}`);
      return;
    }
    if (status === 429) {
      fail(req, reply, 429, 'RATE_LIMITED', error.message ?? 'Too many requests');
      return;
    }
    req.log.error({ err: error, statusCode: status }, 'unhandled error');
    fail(
      req,
      reply,
      status >= 400 && status < 600 ? status : 500,
      error.code ?? 'INTERNAL_ERROR',
      isDev ? error.message : 'An unexpected error occurred',
      isDev ? { stack: error.stack } : undefined,
    );
  });
  fastify.setNotFoundHandler((req, reply) => {
    fail(req, reply, 404, 'NOT_FOUND', `Route not found: ${req.method} ${req.url}`);
  });
};
export default fp(errorHandlerPlugin, { fastify: '4.x', name: 'error-handler' });
