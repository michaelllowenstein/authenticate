// src/lib/respond.ts
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiSuccess, ApiError } from '../types/index.js';

function meta(req: FastifyRequest) {
  const durationMs =
    req.startTime !== undefined
      ? Math.round(Number(process.hrtime.bigint() - req.startTime) / 1_000_000)
      : undefined;
  return {
    requestId: req.id,
    timestamp: new Date().toISOString(),
    ...(durationMs !== undefined && { durationMs }),
  };
}

export function ok<T>(req: FastifyRequest, reply: FastifyReply, data: T, status = 200): void {
  const body: ApiSuccess<T> = { ok: true, data, meta: meta(req) };
  reply.code(status).send(body);
}
export function created<T>(req: FastifyRequest, reply: FastifyReply, data: T): void {
  ok(req, reply, data, 201);
}
export function noContent(reply: FastifyReply): void {
  reply.code(204).send();
}
export function fail(
  req: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: unknown,
): void {
  const body: ApiError = {
    ok: false,
    error: { code, message, ...(details !== undefined && { details }) },
    meta: meta(req),
  };
  reply.code(status).send(body);
}
export const respond = { ok, created, noContent, fail };
