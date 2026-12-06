// src/middleware/timing.ts
import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';

const timingPlugin: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('onRequest', async (req) => {
    req.startTime = process.hrtime.bigint();
  });
};
export default fp(timingPlugin, { fastify: '4.x', name: 'timing' });
