// src/routes/admin/admin.service.ts
// Admin-layer: read and mutate auth records, query the audit log.
// Separate from auth.service.ts — explicit privilege boundary.

import { query, withTx } from '../../db/pool.js';
import { hashPassword } from '../../lib/crypto.js';
import type {
  UserRow,
  SessionRow,
  PasskeyRow,
  AuditLogRow,
  AuditLogEntry,
} from '../../types/auth.js';

export class AdminError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AdminError';
  }
}

// ── Serialisers ────────────────────────────────────────────────────────────────
function safeUserView(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    emailVerified: u.email_verified,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    totpEnabled: u.totp_enabled,
    webauthnUserId: u.webauthn_user_id,
    failedLoginAttempts: u.failed_login_attempts,
    lockedUntil: u.locked_until?.toISOString() ?? null,
    lastLoginAt: u.last_login_at?.toISOString() ?? null,
    createdAt: u.created_at.toISOString(),
    updatedAt: u.updated_at.toISOString(),
  };
}
function toAuditEntry(r: AuditLogRow): AuditLogEntry {
  return {
    id: r.id,
    requestId: r.request_id,
    method: r.method,
    path: r.path,
    statusCode: r.status_code,
    userId: r.user_id,
    ipAddress: r.ip_address ? String(r.ip_address) : null,
    userAgent: r.user_agent,
    requestBody: r.request_body,
    responseBody: r.response_body,
    durationMs: r.duration_ms,
    errorCode: r.error_code,
    createdAt: r.created_at.toISOString(),
  };
}
function safeSessionView(s: SessionRow) {
  return {
    id: s.id,
    userId: s.user_id,
    family: s.family,
    userAgent: s.user_agent,
    ipAddress: s.ip_address ? String(s.ip_address) : null,
    lastUsedAt: s.last_used_at.toISOString(),
    expiresAt: s.expires_at.toISOString(),
    revoked: s.revoked,
    createdAt: s.created_at.toISOString(),
  };
}
function safePasskeyView(p: PasskeyRow) {
  return {
    id: p.id,
    userId: p.user_id,
    deviceType: p.device_type,
    backedUp: p.backed_up,
    transports: p.transports,
    name: p.name,
    lastUsedAt: p.last_used_at?.toISOString() ?? null,
    createdAt: p.created_at.toISOString(),
  };
}

// ── Audit log ──────────────────────────────────────────────────────────────────
export interface AuditFilter {
  userId?: string;
  path?: string;
  method?: string;
  statusCode?: number;
  errorCode?: string;
  since?: string;
  until?: string;
  limit: number;
  offset: number;
}

export async function queryAuditLog(
  f: AuditFilter,
): Promise<{ entries: AuditLogEntry[]; total: number }> {
  const conds: string[] = [];
  const params: unknown[] = [];
  let p = 1;
  if (f.userId) {
    conds.push(`user_id = $${p++}`);
    params.push(f.userId);
  }
  if (f.path) {
    conds.push(`path ILIKE $${p++}`);
    params.push(`%${f.path}%`);
  }
  if (f.method) {
    conds.push(`method = $${p++}`);
    params.push(f.method.toUpperCase());
  }
  if (f.statusCode) {
    conds.push(`status_code = $${p++}`);
    params.push(f.statusCode);
  }
  if (f.errorCode) {
    conds.push(`error_code = $${p++}`);
    params.push(f.errorCode);
  }
  if (f.since) {
    conds.push(`created_at >= $${p++}`);
    params.push(new Date(f.since));
  }
  if (f.until) {
    conds.push(`created_at <= $${p++}`);
    params.push(new Date(f.until));
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [dataRes, countRes] = await Promise.all([
    query<AuditLogRow>(
      `SELECT * FROM auth_audit_log ${where} ORDER BY id DESC LIMIT $${p} OFFSET $${p + 1}`,
      [...params, f.limit, f.offset],
    ),
    query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM auth_audit_log ${where}`, params),
  ]);
  return {
    entries: dataRes.rows.map(toAuditEntry),
    total: parseInt(countRes.rows[0]?.count ?? '0', 10),
  };
}

export async function getAuditEntry(id: number): Promise<AuditLogEntry | null> {
  const { rows } = await query<AuditLogRow>('SELECT * FROM auth_audit_log WHERE id = $1', [id]);
  return rows[0] ? toAuditEntry(rows[0]) : null;
}

export async function getAuditStats(): Promise<{
  totalRequests: number;
  errorRate: number;
  topPaths: { path: string; count: number }[];
  topErrorCodes: { code: string; count: number }[];
  requestsPerHour: { hour: string; count: number }[];
}> {
  const [totRes, errRes, pathRes, errCodeRes, hourRes] = await Promise.all([
    query<{ count: string }>('SELECT COUNT(*)::text AS count FROM auth_audit_log'),
    query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM auth_audit_log WHERE status_code >= 400',
    ),
    query<{ path: string; count: string }>(
      'SELECT path, COUNT(*)::text AS count FROM auth_audit_log GROUP BY path ORDER BY COUNT(*) DESC LIMIT 10',
    ),
    query<{ error_code: string; count: string }>(
      'SELECT error_code, COUNT(*)::text AS count FROM auth_audit_log WHERE error_code IS NOT NULL GROUP BY error_code ORDER BY COUNT(*) DESC LIMIT 10',
    ),
    query<{ hour: string; count: string }>(
      `SELECT date_trunc('hour', created_at)::text AS hour, COUNT(*)::text AS count FROM auth_audit_log WHERE created_at >= NOW() - INTERVAL '24 hours' GROUP BY 1 ORDER BY 1`,
    ),
  ]);
  const total = parseInt(totRes.rows[0]?.count ?? '0', 10);
  const errors = parseInt(errRes.rows[0]?.count ?? '0', 10);
  return {
    totalRequests: total,
    errorRate: total > 0 ? Math.round((errors / total) * 10000) / 100 : 0,
    topPaths: pathRes.rows.map((r) => ({ path: r.path, count: parseInt(r.count, 10) })),
    topErrorCodes: errCodeRes.rows.map((r) => ({
      code: r.error_code,
      count: parseInt(r.count, 10),
    })),
    requestsPerHour: hourRes.rows.map((r) => ({ hour: r.hour, count: parseInt(r.count, 10) })),
  };
}

// ── Users ──────────────────────────────────────────────────────────────────────
export interface UserListFilter {
  email?: string;
  emailVerified?: boolean;
  totpEnabled?: boolean;
  locked?: boolean;
  limit: number;
  offset: number;
}

export async function listUsers(
  f: UserListFilter,
): Promise<{ users: ReturnType<typeof safeUserView>[]; total: number }> {
  const conds: string[] = [];
  const params: unknown[] = [];
  let p = 1;
  if (f.email !== undefined) {
    conds.push(`email ILIKE $${p++}`);
    params.push(`%${f.email}%`);
  }
  if (f.emailVerified !== undefined) {
    conds.push(`email_verified = $${p++}`);
    params.push(f.emailVerified);
  }
  if (f.totpEnabled !== undefined) {
    conds.push(`totp_enabled = $${p++}`);
    params.push(f.totpEnabled);
  }
  if (f.locked === true) {
    conds.push('locked_until > NOW()');
  }
  if (f.locked === false) {
    conds.push('(locked_until IS NULL OR locked_until <= NOW())');
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [dataRes, countRes] = await Promise.all([
    query<UserRow>(
      `SELECT * FROM users ${where} ORDER BY created_at DESC LIMIT $${p} OFFSET $${p + 1}`,
      [...params, f.limit, f.offset],
    ),
    query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users ${where}`, params),
  ]);
  return {
    users: dataRes.rows.map(safeUserView),
    total: parseInt(countRes.rows[0]?.count ?? '0', 10),
  };
}

export async function getUserById(id: string): Promise<ReturnType<typeof safeUserView> | null> {
  const { rows } = await query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] ? safeUserView(rows[0]) : null;
}
export async function getUserByEmail(
  email: string,
): Promise<ReturnType<typeof safeUserView> | null> {
  const { rows } = await query<UserRow>('SELECT * FROM users WHERE email = $1', [
    email.toLowerCase().trim(),
  ]);
  return rows[0] ? safeUserView(rows[0]) : null;
}

export interface AdminUserPatch {
  email?: string;
  emailVerified?: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  newPassword?: string;
  totpEnabled?: false;
  failedLoginAttempts?: number;
  lockedUntil?: string | null;
}

export async function patchUser(
  userId: string,
  patch: AdminUserPatch,
): Promise<ReturnType<typeof safeUserView>> {
  const { rows: existing } = await query<UserRow>('SELECT * FROM users WHERE id = $1', [userId]);
  if (!existing[0]) throw new AdminError('USER_NOT_FOUND', `User ${userId} not found`);
  const sets: string[] = [];
  const params: unknown[] = [];
  let p = 1;
  if (patch.email !== undefined) {
    const norm = patch.email.toLowerCase().trim();
    const { rows: c } = await query('SELECT id FROM users WHERE email=$1 AND id!=$2', [
      norm,
      userId,
    ]);
    if (c.length) throw new AdminError('EMAIL_CONFLICT', 'Email already in use');
    sets.push(`email=$${p++}`);
    params.push(norm);
    sets.push(`email_verified=$${p++}`);
    params.push(false);
  }
  if (patch.emailVerified !== undefined) {
    sets.push(`email_verified=$${p++}`);
    params.push(patch.emailVerified);
  }
  if (patch.displayName !== undefined) {
    sets.push(`display_name=$${p++}`);
    params.push(patch.displayName);
  }
  if (patch.avatarUrl !== undefined) {
    sets.push(`avatar_url=$${p++}`);
    params.push(patch.avatarUrl);
  }
  if (patch.newPassword !== undefined) {
    sets.push(`password_hash=$${p++}`);
    params.push(await hashPassword(patch.newPassword));
  }
  if (patch.totpEnabled === false) {
    sets.push('totp_enabled=false,totp_secret=NULL');
  }
  if (patch.failedLoginAttempts !== undefined) {
    sets.push(`failed_login_attempts=$${p++}`);
    params.push(patch.failedLoginAttempts);
  }
  if (patch.lockedUntil !== undefined) {
    sets.push(`locked_until=$${p++}`);
    params.push(patch.lockedUntil ? new Date(patch.lockedUntil) : null);
  }
  if (!sets.length) throw new AdminError('NO_CHANGES', 'No valid fields provided');
  params.push(userId);
  const { rows } = await query<UserRow>(
    `UPDATE users SET ${sets.join(',')} WHERE id=$${p} RETURNING *`,
    params,
  );
  return safeUserView(rows[0]);
}

export async function deleteUser(userId: string): Promise<void> {
  const { rowCount } = await query('DELETE FROM users WHERE id = $1', [userId]);
  if (!rowCount) throw new AdminError('USER_NOT_FOUND', `User ${userId} not found`);
}
export async function unlockUser(userId: string): Promise<void> {
  await query('UPDATE users SET locked_until=NULL,failed_login_attempts=0 WHERE id=$1', [userId]);
}
export async function forceVerifyEmail(userId: string): Promise<void> {
  await query('UPDATE users SET email_verified=true WHERE id=$1', [userId]);
}

// ── Sessions ───────────────────────────────────────────────────────────────────
export async function listSessionsForUser(
  userId: string,
): Promise<ReturnType<typeof safeSessionView>[]> {
  const { rows } = await query<SessionRow>(
    'SELECT * FROM sessions WHERE user_id=$1 ORDER BY last_used_at DESC',
    [userId],
  );
  return rows.map(safeSessionView);
}
export async function revokeSessionAdmin(sessionId: string): Promise<void> {
  const { rowCount } = await query('UPDATE sessions SET revoked=true WHERE id=$1', [sessionId]);
  if (!rowCount) throw new AdminError('SESSION_NOT_FOUND', `Session ${sessionId} not found`);
}
export async function revokeAllSessionsForUser(userId: string): Promise<{ count: number }> {
  const { rowCount } = await query(
    'UPDATE sessions SET revoked=true WHERE user_id=$1 AND revoked=false',
    [userId],
  );
  return { count: rowCount ?? 0 };
}

// ── Passkeys ───────────────────────────────────────────────────────────────────
export async function listPasskeysForUser(
  userId: string,
): Promise<ReturnType<typeof safePasskeyView>[]> {
  const { rows } = await query<PasskeyRow>(
    'SELECT * FROM passkeys WHERE user_id=$1 ORDER BY created_at DESC',
    [userId],
  );
  return rows.map(safePasskeyView);
}
export async function deletePasskeyAdmin(credentialId: string): Promise<void> {
  const { rowCount } = await query('DELETE FROM passkeys WHERE id=$1', [credentialId]);
  if (!rowCount) throw new AdminError('PASSKEY_NOT_FOUND', `Passkey ${credentialId} not found`);
}

// ── Verification tokens ────────────────────────────────────────────────────────
export async function listPendingTokensForUser(
  userId: string,
): Promise<
  { id: string; type: string; expiresAt: string; usedAt: string | null; createdAt: string }[]
> {
  const { rows } = await query(
    'SELECT id,type,expires_at,used_at,created_at FROM verification_tokens WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20',
    [userId],
  );
  return rows.map((r) => ({
    id: r['id'] as string,
    type: r['type'] as string,
    expiresAt: (r['expires_at'] as Date).toISOString(),
    usedAt: r['used_at'] ? (r['used_at'] as Date).toISOString() : null,
    createdAt: (r['created_at'] as Date).toISOString(),
  }));
}
export async function invalidateAllTokensForUser(
  userId: string,
  type?: string,
): Promise<{ count: number }> {
  const { rowCount } = await query(
    `UPDATE verification_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL${type ? ' AND type=$2' : ''}`,
    type ? [userId, type] : [userId],
  );
  return { count: rowCount ?? 0 };
}
