// src/middleware/requestLogger.ts
import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';

const requestLoggerPlugin: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('onResponse', async (req, reply) => {
    const durationMs =
      req.startTime !== undefined
        ? Math.round(Number(process.hrtime.bigint() - req.startTime) / 1_000_000)
        : -1;
    const routeFamily = req.url.split('/')[2] ?? 'system';
    req.log.info(
      {
        method: req.method,
        url: req.url,
        statusCode: reply.statusCode,
        durationMs,
        routeFamily,
        requestId: req.id,
      },
      'request completed',
    );
  });
};
export default fp(requestLoggerPlugin, { fastify: '4.x', name: 'request-logger' });
