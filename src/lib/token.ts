// src/lib/tokens.ts
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { config } from './config.js';
import type { AccessTokenPayload, RefreshTokenPayload } from '../types/auth.js';

const accessSecret = new TextEncoder().encode(config.jwt.accessSecret);
const refreshSecret = new TextEncoder().encode(config.jwt.refreshSecret);

export async function signAccessToken(
  payload: Omit<AccessTokenPayload, 'iat' | 'exp'>,
): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(config.jwt.accessExpiresIn)
    .sign(accessSecret);
}
export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, accessSecret, { algorithms: ['HS256'] });
  return payload as unknown as AccessTokenPayload;
}
export async function signRefreshToken(
  payload: Omit<RefreshTokenPayload, 'iat' | 'exp'>,
): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(config.jwt.refreshExpiresIn)
    .sign(refreshSecret);
}
export async function verifyRefreshToken(token: string): Promise<RefreshTokenPayload> {
  const { payload } = await jwtVerify(token, refreshSecret, { algorithms: ['HS256'] });
  return payload as unknown as RefreshTokenPayload;
}
export function isExpiredError(err: unknown): boolean {
  return err instanceof Error && err.message.toLowerCase().includes('expired');
}
