// src/types/auth.ts
export interface UserRow {
  id: string;
  email: string;
  email_verified: boolean;
  password_hash: string | null;
  display_name: string | null;
  avatar_url: string | null;
  totp_secret: string | null;
  totp_enabled: boolean;
  webauthn_user_id: string | null;
  failed_login_attempts: number;
  locked_until: Date | null;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
export interface SessionRow {
  id: string;
  user_id: string;
  refresh_token_hash: string;
  family: string;
  user_agent: string | null;
  ip_address: string | null;
  last_used_at: Date;
  expires_at: Date;
  revoked: boolean;
  created_at: Date;
}
export interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  device_type: string;
  backed_up: boolean;
  transports: string[];
  name: string | null;
  last_used_at: Date | null;
  created_at: Date;
}
export interface VerificationTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  type: 'email_verify' | 'password_reset' | 'magic_link';
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}
export interface OtpRow {
  id: string;
  user_id: string;
  code_hash: string;
  purpose: 'login' | 'email_verify' | '2fa_step';
  expires_at: Date;
  attempts: number;
  used_at: Date | null;
  created_at: Date;
}
export interface AuditLogRow {
  id: number;
  request_id: string;
  method: string;
  path: string;
  status_code: number | null;
  user_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  request_body: Record<string, unknown> | null;
  response_body: Record<string, unknown> | null;
  duration_ms: number | null;
  error_code: string | null;
  created_at: Date;
}
export interface AuditLogEntry {
  id: number;
  requestId: string;
  method: string;
  path: string;
  statusCode: number | null;
  userId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestBody: Record<string, unknown> | null;
  responseBody: Record<string, unknown> | null;
  durationMs: number | null;
  errorCode: string | null;
  createdAt: string;
}
export interface PublicUser {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
  avatarUrl: string | null;
  totpEnabled: boolean;
  hasPasskey: boolean;
  createdAt: string;
}
export interface PublicSession {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastUsedAt: string;
  expiresAt: string;
  createdAt: string;
}
export interface PublicPasskey {
  id: string;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
  name: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}
export interface AccessTokenPayload {
  sub: string;
  email: string;
  sessionId: string;
  iat: number;
  exp: number;
}
export interface RefreshTokenPayload {
  sub: string;
  sessionId: string;
  family: string;
  iat: number;
  exp: number;
}
export type OtpPurpose = 'login' | 'email_verify' | '2fa_step';
