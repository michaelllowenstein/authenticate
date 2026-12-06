import { match } from 'node:assert';
import { buildApp } from '../../app.js';
import { pool } from '../../db/pool.js';
import type { FastifyInstance } from 'fastify';

const MAILPIT_URL = process.env['MAILPIT_URL'] ?? 'http://localhost:8025';

export async function setupTestApp(): Promise<FastifyInstance> {
  const app = await buildApp();
  await app.ready();
  return app;
}

export async function teardownTestApp(app: FastifyInstance): Promise<void> {
  await app.close();
}

export async function resetDb(): Promise<void> {
  await pool.query(`
        TRUNCATE TABLE
            auth_audit_log, webauthn_challenges, otp_codes, verification_tokens,
            passkeys, sessions, users
        RESTART IDENTITY CASCADE;
    `);
}

export async function clearMailbox(): Promise<void> {
  await fetch(`${MAILPIT_URL}/api/v1/messages`, { method: 'DELETE' });
}

export async function latestEmailTo(
  address: string,
): Promise<{ subject: string; text: string; html: string }> {
  const list = (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=25`).then((r) => r.json())) as {
    messages: { ID: string; To: { Address: string }[] }[];
  };
  const match = list.messages.find((m) =>
    m.To.some((t) => t.Address.toLowerCase() === address.toLowerCase()),
  );
  if (!match) throw new Error(`No email found for ${address} — is mailpit running on :8025?`);
  const full = (await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`).then((r) => r.json())) as {
    Subject: string;
    Text: string;
    HTML: string;
  };
  return { subject: full.Subject, text: full.Text, html: full.HTML };
}

export function extractToken(emailText: string): string {
  const match = emailText.match(/[?&]token=([^\s&]+)/);
  if (!match) throw new Error(`Could not find token in email body:\n${emailText}`);
  return decodeURIComponent(match[1]);
}
