// src/routes/index.ts — Central route registry.
// scaffold CLI appends at the two marker comments.
// DO NOT remove the marker comments.

import type { FastifyInstance } from 'fastify';
import healthRoutes from './health.js';
import landingRoutes from './landing.js';
import authRoutes from './auth/index.js';
import adminAuthRoutes from './admin/index.js';
// SCAFFOLD_IMPORT_MARKER — do not remove this comment

export async function registerRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.register(healthRoutes);
  fastify.register(landingRoutes);
  fastify.register(authRoutes, { prefix: '/api/auth' });
  fastify.register(adminAuthRoutes, { prefix: '/api/admin' });
  // SCAFFOLD_REGISTER_MARKER — do not remove this comment
}
