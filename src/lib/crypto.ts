// src/lib/crypto.ts
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

export async function hashPassword(plaintext: string): Promise<string> {
  return argon2Hash(plaintext, {
    algorithm: 2,
    memoryCost: config.argon2.memoryCost,
    timeCost: config.argon2.timeCost,
    parallelism: config.argon2.parallelism,
  });
}
export async function verifyPassword(hash: string, plaintext: string): Promise<boolean> {
  try {
    return await argon2Verify(hash, plaintext);
  } catch {
    return false;
  }
}
export function hashToken(token: string): string {
  return createHmac('sha256', config.cookie.hmacSecret).update(token).digest('hex');
}
export function safeCompare(a: string, b: string): boolean {
  const aBuf = Buffer.from(a.padEnd(64, '0').slice(0, 64));
  const bBuf = Buffer.from(b.padEnd(64, '0').slice(0, 64));
  return timingSafeEqual(aBuf, bBuf) && a.length === b.length;
}
export function generateToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}
export function generateOtpCode(length = 6): string {
  const max = 10 ** length;
  const ceiling = Math.floor(0xffffffff / max) * max;
  let n: number;
  do {
    n = randomBytes(4).readUInt32BE(0);
  } while (n >= ceiling);
  return (n % max).toString().padStart(length, '0');
}
