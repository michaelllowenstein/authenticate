// src/routes/health.ts
import type { FastifyPluginAsync } from 'fastify';
import { ok } from '../lib/respond.js';
import { checkDbConnection } from '../db/pool.js';
import type { HealthStatus } from '../types/index.js';

const healthRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/health', { config: { rateLimit: false } }, async (req, reply) => {
    const data: HealthStatus = {
      status: 'ok',
      version: process.env['npm_package_version'] ?? '0.0.0',
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
    ok(req, reply, data);
  });
  fastify.get('/ready', { config: { rateLimit: false } }, async (req, reply) => {
    const dbOk = await checkDbConnection();
    const data: HealthStatus = {
      status: dbOk ? 'ok' : 'down',
      version: process.env['npm_package_version'] ?? '0.0.0',
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      services: { db: dbOk ? 'ok' : 'down' },
    };
    reply
      .code(dbOk ? 200 : 503)
      .send({ ok: dbOk, data, meta: { requestId: req.id, timestamp: new Date().toISOString() } });
  });
};
export default healthRoutes;
