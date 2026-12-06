// src/types/index.ts
import type { FastifyRequest, FastifyReply } from 'fastify';

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta: ResponseMeta;
}
export interface ApiError {
  ok: false;
  error: { code: string; message: string; details?: unknown };
  meta: ResponseMeta;
}
export type ApiResponse<T> = ApiSuccess<T> | ApiError;
export interface ResponseMeta {
  requestId: string;
  timestamp: string;
  durationMs?: number;
}
export interface PaginatedData<T> {
  items: T[];
  total?: number;
  page: number;
  limit: number;
}
export interface HealthStatus {
  status: 'ok' | 'degraded' | 'down';
  version: string;
  uptime: number;
  timestamp: string;
  services?: Record<string, 'ok' | 'degraded' | 'down'>;
}
export interface AuthUser {
  sub: string;
  email: string;
  sessionId: string;
  iat: number;
  exp: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    startTime: bigint;
    user: AuthUser;
  }
}

export type RouteHandler<Body = unknown, Params = unknown, Querystring = unknown> = (
  req: FastifyRequest<{ Body: Body; Params: Params; Querystring: Querystring }>,
  reply: FastifyReply,
) => Promise<void>;
