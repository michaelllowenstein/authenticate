// src/routes/auth/auth.service.ts
// All auth business logic. Routes are thin — they call here and map AuthError → HTTP.

import { v4 as uuidv4 } from "uuid";
import { authenticator } from "otplib";
import QRCode from "qrcode";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type {
  VerifiedRegistrationResponse,
  VerifiedAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticatorTransportFuture } from "@simplewebauthn/types";

import { query, withTx } from "../../db/pool.js";
import {
  hashPassword,
  verifyPassword,
  hashToken,
  safeCompare,
  generateToken,
  generateOtpCode,
} from "../../lib/crypto.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  isExpiredError,
} from "../../lib/token.js";
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendMagicLinkEmail,
  sendOtpEmail,
} from "../../lib/email.js";
import { config } from "../../lib/config.js";
import type {
  UserRow,
  SessionRow,
  PasskeyRow,
  PublicUser,
  PublicSession,
  PublicPasskey,
  AccessTokenPayload,
  OtpPurpose,
} from "../../types/auth.js";

export class AuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

// ── Serializers ────────────────────────────────────────────────────────────────
function toPublicUser(u: UserRow, hasPasskey: boolean): PublicUser {
  return {
    id: u.id,
    email: u.email,
    emailVerified: u.email_verified,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    totpEnabled: u.totp_enabled,
    hasPasskey,
    createdAt: u.created_at.toISOString(),
  };
}

function toPublicSession(s: SessionRow): PublicSession {
  return {
    id: s.id,
    userAgent: s.user_agent,
    ipAddress: s.ip_address ? String(s.ip_address) : null,
    lastUsedAt: s.last_used_at.toISOString(),
    expiresAt: s.expires_at.toISOString(),
    createdAt: s.created_at.toISOString(),
  };
}

function toPublicPasskey(p: PasskeyRow): PublicPasskey {
  return {
    id: p.id,
    deviceType: p.device_type,
    backedUp: p.backed_up,
    transports: p.transports,
    name: p.name,
    lastUsedAt: p.last_used_at?.toISOString() ?? null,
    createdAt: p.created_at.toISOString(),
  };
}

// ── DB helpers ─────────────────────────────────────────────────────────────────
async function findByEmail(email: string): Promise<UserRow | null> {
  const { rows } = await query<UserRow>(
    "SELECT * FROM users WHERE email = $1 LIMIT 1",
    [email.toLowerCase().trim()],
  );
  return rows[0] ?? null;
}

async function findById(id: string): Promise<UserRow | null> {
  const { rows } = await query<UserRow>(
    "SELECT * FROM users WHERE id = $1 LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

async function userHasPasskey(userId: string): Promise<boolean> {
  const { rows } = await query(
    "SELECT id FROM passkeys WHERE user_id = $1 LIMIT 1",
    [userId],
  );
  return rows.length > 0;
}

async function createSession(
  userId: string,
  userAgent: string | null,
  ipAddress: string | null,
): Promise<{ sessionId: string; refreshToken: string }> {
  const sessionId = uuidv4();
  const family = uuidv4();
  const rawToken = generateToken(48);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(
    Date.now() + config.jwt.refreshExpiresSeconds * 1000,
  );
  await query(
    `INSERT INTO sessions (id,user_id,refresh_token_hash,family,user_agent,ip_address,expires_at) VALUES ($1,$2,$3,$4,$5,$6::inet,$7)`,
    [sessionId, userId, tokenHash, family, userAgent, ipAddress, expiresAt],
  );
  const refreshToken = await signRefreshToken({
    sub: userId,
    sessionId,
    family,
  });
  return { sessionId, refreshToken };
}

async function issueAccess(
  userId: string,
  email: string,
  sessionId: string,
): Promise<string> {
  return signAccessToken({ sub: userId, email, sessionId });
}

// ── Registration ──────────────────────────────────────────────────────────────
export async function register(
  email: string,
  password: string,
  displayName: string | null,
  userAgent: string | null,
  ipAddress: string | null,
): Promise<{ user: PublicUser; accessToken: string; refreshToken: string }> {
  const norm = email.toLowerCase().trim();
  const existing = await findByEmail(norm);
  if (existing) {
    if (!existing.email_verified) {
      const token = generateToken();
      await query(
        `INSERT INTO verification_tokens (user_id,token_hash,type,expires_at) VALUES ($1,$2,'email_verify',$3)`,
        [existing.id, hashToken(token), new Date(Date.now() + 86_400_000)],
      );
      sendVerificationEmail(norm, token).catch(() => {});
    }
    throw new AuthError(
      "REGISTRATION_PENDING",
      "Check your email to complete registration",
    );
  }
  const passwordHash = await hashPassword(password);
  const verifyToken = generateToken();
  const user = await withTx(async (client) => {
    const { rows } = await client.query<UserRow>(
      `INSERT INTO users (email,password_hash,display_name) VALUES ($1,$2,$3) RETURNING *`,
      [norm, passwordHash, displayName],
    );
    const u = rows[0]!;
    await client.query(
      `INSERT INTO verification_tokens (user_id,token_hash,type,expires_at) VALUES ($1,$2,'email_verify',$3)`,
      [u.id, hashToken(verifyToken), new Date(Date.now() + 86_400_000)],
    );
    return u;
  });

  sendVerificationEmail(norm, verifyToken).catch(() => {});
  const { sessionId, refreshToken } = await createSession(
    user.id,
    userAgent,
    ipAddress,
  );
  
  return {
    user: toPublicUser(user, false),
    accessToken: await issueAccess(user.id, norm, sessionId),
    refreshToken,
  };
}

// ── Login ──────────────────────────────────────────────────────────────────────
export async function login(
  email: string,
  password: string,
  totpCode: string | null,
  userAgent: string | null,
  ipAddress: string | null,
): Promise<{
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  requiresTotpStep: boolean;
}> {
  const norm = email.toLowerCase().trim();
  const user = await findByEmail(norm);
  const DUMMY =
    "$argon2id$v=19$m=65536,t=3,p=4$ZHVtbXlzYWx0$dummydummydummydummydummy";
  if (!user || !user.password_hash) {
    await verifyPassword(DUMMY, password);
    throw new AuthError("INVALID_CREDENTIALS", "Invalid email or password");
  }
  if (user.locked_until && user.locked_until > new Date()) {
    const remaining = Math.ceil(
      (user.locked_until.getTime() - Date.now()) / 60_000,
    );
    throw new AuthError(
      "ACCOUNT_LOCKED",
      `Account locked. Try again in ${remaining} minute(s).`,
    );
  }
  const valid = await verifyPassword(user.password_hash, password);
  if (!valid) {
    const attempts = user.failed_login_attempts + 1;
    if (attempts >= config.lockout.maxAttempts) {
      const lockedUntil = new Date(
        Date.now() + config.lockout.durationMinutes * 60_000,
      );
      await query(
        "UPDATE users SET failed_login_attempts=$1,locked_until=$2 WHERE id=$3",
        [attempts, lockedUntil, user.id],
      );
      throw new AuthError(
        "ACCOUNT_LOCKED",
        `Too many failed attempts. Locked for ${config.lockout.durationMinutes} minutes.`,
      );
    }
    await query("UPDATE users SET failed_login_attempts=$1 WHERE id=$2", [
      attempts,
      user.id,
    ]);
    throw new AuthError("INVALID_CREDENTIALS", "Invalid email or password");
  }
  await query(
    "UPDATE users SET failed_login_attempts=0,locked_until=NULL,last_login_at=NOW() WHERE id=$1",
    [user.id],
  );
  if (user.totp_enabled && user.totp_secret) {
    if (!totpCode)
      return {
        user: toPublicUser(user, await userHasPasskey(user.id)),
        accessToken: "",
        refreshToken: "",
        requiresTotpStep: true,
      };
    if (!authenticator.verify({ token: totpCode, secret: user.totp_secret }))
      throw new AuthError(
        "INVALID_TOTP",
        "Invalid or expired authenticator code",
      );
  }
  const { sessionId, refreshToken } = await createSession(
    user.id,
    userAgent,
    ipAddress,
  );
  return {
    user: toPublicUser(user, await userHasPasskey(user.id)),
    accessToken: await issueAccess(user.id, norm, sessionId),
    refreshToken,
    requiresTotpStep: false,
  };
}

// ── Refresh ────────────────────────────────────────────────────────────────────
export async function refresh(
  rawToken: string,
  userAgent: string | null,
  ipAddress: string | null,
): Promise<{ accessToken: string; refreshToken: string }> {
  let payload;
  try {
    payload = await verifyRefreshToken(rawToken);
  } catch (err) {
    throw isExpiredError(err)
      ? new AuthError("TOKEN_EXPIRED", "Refresh token expired")
      : new AuthError("INVALID_TOKEN", "Invalid refresh token");
  }
  const tokenHash = hashToken(rawToken);
  const { rows } = await query<SessionRow>(
    "SELECT * FROM sessions WHERE id=$1 AND revoked=false AND expires_at>NOW()",
    [payload.sessionId],
  );
  const session = rows[0];
  if (!session) {
    await query("UPDATE sessions SET revoked=true WHERE family=$1", [
      payload.family,
    ]);
    throw new AuthError(
      "SESSION_REVOKED",
      "Session invalid. Please log in again.",
    );
  }
  if (!safeCompare(session.refresh_token_hash, tokenHash)) {
    await query("UPDATE sessions SET revoked=true WHERE family=$1", [
      session.family,
    ]);
    throw new AuthError(
      "TOKEN_REUSE",
      "Token reuse detected. All sessions revoked.",
    );
  }
  const user = await findById(payload.sub);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User no longer exists");
  const newRaw = generateToken(48);
  const newHash = hashToken(newRaw);
  await query(
    `UPDATE sessions SET refresh_token_hash=$1,last_used_at=NOW(),expires_at=$2,user_agent=$3,ip_address=$4::inet WHERE id=$5`,
    [
      newHash,
      new Date(Date.now() + config.jwt.refreshExpiresSeconds * 1000),
      userAgent,
      ipAddress,
      session.id,
    ],
  );
  const newRefreshToken = await signRefreshToken({
    sub: user.id,
    sessionId: session.id,
    family: session.family,
  });
  return {
    accessToken: await issueAccess(user.id, user.email, session.id),
    refreshToken: newRefreshToken,
  };
}

// ── Logout ─────────────────────────────────────────────────────────────────────
export async function logout(sessionId: string): Promise<void> {
  await query("UPDATE sessions SET revoked=true WHERE id=$1", [sessionId]);
}
export async function logoutAll(userId: string): Promise<void> {
  await query("UPDATE sessions SET revoked=true WHERE user_id=$1", [userId]);
}

// ── Email verification ─────────────────────────────────────────────────────────
export async function verifyEmail(rawToken: string): Promise<void> {
  const { rows } = await query(
    `SELECT * FROM verification_tokens WHERE token_hash=$1 AND type='email_verify' AND expires_at>NOW() AND used_at IS NULL`,
    [hashToken(rawToken)],
  );
  const vt = rows[0];
  if (!vt) throw new AuthError("INVALID_TOKEN", "Link is invalid or expired");
  await withTx(async (c) => {
    await c.query("UPDATE users SET email_verified=true WHERE id=$1", [
      vt["user_id"],
    ]);
    await c.query("UPDATE verification_tokens SET used_at=NOW() WHERE id=$1", [
      vt["id"],
    ]);
  });
}

// ── Password reset ─────────────────────────────────────────────────────────────
export async function requestPasswordReset(email: string): Promise<void> {
  const user = await findByEmail(email);
  if (!user) return;
  const token = generateToken();
  await query(
    `UPDATE verification_tokens SET used_at=NOW() WHERE user_id=$1 AND type='password_reset' AND used_at IS NULL`,
    [user.id],
  );
  await query(
    `INSERT INTO verification_tokens (user_id,token_hash,type,expires_at) VALUES ($1,$2,'password_reset',$3)`,
    [user.id, hashToken(token), new Date(Date.now() + 3_600_000)],
  );
  sendPasswordResetEmail(email, token).catch(() => {});
}
export async function confirmPasswordReset(
  rawToken: string,
  newPassword: string,
): Promise<void> {
  const { rows } = await query(
    `SELECT * FROM verification_tokens WHERE token_hash=$1 AND type='password_reset' AND expires_at>NOW() AND used_at IS NULL`,
    [hashToken(rawToken)],
  );
  const vt = rows[0];
  if (!vt)
    throw new AuthError("INVALID_TOKEN", "Reset link is invalid or expired");
  await withTx(async (c) => {
    await c.query(
      "UPDATE users SET password_hash=$1,failed_login_attempts=0,locked_until=NULL WHERE id=$2",
      [await hashPassword(newPassword), vt["user_id"]],
    );
    await c.query("UPDATE verification_tokens SET used_at=NOW() WHERE id=$1", [
      vt["id"],
    ]);
    await c.query("UPDATE sessions SET revoked=true WHERE user_id=$1", [
      vt["user_id"],
    ]);
  });
}
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = await findById(userId);
  if (!user?.password_hash)
    throw new AuthError(
      "INVALID_CREDENTIALS",
      "No password set on this account",
    );
  if (!(await verifyPassword(user.password_hash, currentPassword)))
    throw new AuthError("INVALID_CREDENTIALS", "Current password is incorrect");
  await query("UPDATE users SET password_hash=$1 WHERE id=$2", [
    await hashPassword(newPassword),
    userId,
  ]);
}

// ── Magic link ─────────────────────────────────────────────────────────────────
export async function requestMagicLink(email: string): Promise<void> {
  const user = await findByEmail(email);
  if (!user) return;
  const token = generateToken();
  await query(
    `INSERT INTO verification_tokens (user_id,token_hash,type,expires_at) VALUES ($1,$2,'magic_link',$3)`,
    [user.id, hashToken(token), new Date(Date.now() + 900_000)],
  );
  sendMagicLinkEmail(email, token).catch(() => {});
}
export async function verifyMagicLink(
  rawToken: string,
  userAgent: string | null,
  ipAddress: string | null,
): Promise<{ user: PublicUser; accessToken: string; refreshToken: string }> {
  const { rows } = await query(
    `SELECT * FROM verification_tokens WHERE token_hash=$1 AND type='magic_link' AND expires_at>NOW() AND used_at IS NULL`,
    [hashToken(rawToken)],
  );
  const vt = rows[0];
  if (!vt)
    throw new AuthError("INVALID_TOKEN", "Magic link is invalid or expired");
  await withTx(async (c) => {
    await c.query("UPDATE verification_tokens SET used_at=NOW() WHERE id=$1", [
      vt["id"],
    ]);
    await c.query(
      "UPDATE users SET email_verified=true,last_login_at=NOW() WHERE id=$1",
      [vt["user_id"]],
    );
  });
  const user = await findById(vt["user_id"] as string);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User not found");
  const { sessionId, refreshToken } = await createSession(
    user.id,
    userAgent,
    ipAddress,
  );
  return {
    user: toPublicUser(user, await userHasPasskey(user.id)),
    accessToken: await issueAccess(user.id, user.email, sessionId),
    refreshToken,
  };
}

// ── Email OTP ──────────────────────────────────────────────────────────────────
export async function sendOtp(
  userId: string,
  purpose: OtpPurpose,
): Promise<void> {
  const user = await findById(userId);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User not found");
  await query(
    "UPDATE otp_codes SET used_at=NOW() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL",
    [userId, purpose],
  );
  const code = generateOtpCode(config.otp.length);
  await query(
    "INSERT INTO otp_codes (user_id,code_hash,purpose,expires_at) VALUES ($1,$2,$3,$4)",
    [
      userId,
      hashToken(code),
      purpose,
      new Date(Date.now() + config.otp.expiresMin * 60_000),
    ],
  );
  sendOtpEmail(user.email, code, purpose).catch(() => {});
}
export async function verifyOtp(
  userId: string,
  code: string,
  purpose: OtpPurpose,
): Promise<void> {
  const { rows } = await query(
    `SELECT * FROM otp_codes WHERE user_id=$1 AND purpose=$2 AND expires_at>NOW() AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [userId, purpose],
  );
  const otp = rows[0];
  if (!otp) throw new AuthError("INVALID_OTP", "OTP is invalid or expired");
  if ((otp["attempts"] as number) >= config.otp.maxAttempts) {
    await query("UPDATE otp_codes SET used_at=NOW() WHERE id=$1", [otp["id"]]);
    throw new AuthError(
      "OTP_EXHAUSTED",
      "Too many failed attempts. Request a new code.",
    );
  }
  if (!safeCompare(otp["code_hash"] as string, hashToken(code))) {
    await query("UPDATE otp_codes SET attempts=attempts+1 WHERE id=$1", [
      otp["id"],
    ]);
    const remaining = config.otp.maxAttempts - (otp["attempts"] as number) - 1;
    throw new AuthError(
      "INVALID_OTP",
      `Invalid code. ${remaining} attempt(s) remaining.`,
    );
  }
  await query("UPDATE otp_codes SET used_at=NOW() WHERE id=$1", [otp["id"]]);
  if (purpose === "email_verify")
    await query("UPDATE users SET email_verified=true WHERE id=$1", [userId]);
}

// ── TOTP ────────────────────────────────────────────────────────────────────────
export async function totpSetupInit(
  userId: string,
): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
  const user = await findById(userId);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User not found");
  if (user.totp_enabled)
    throw new AuthError("TOTP_ALREADY_ENABLED", "TOTP is already enabled");
  const secret = authenticator.generateSecret(20);
  const otpauthUrl = authenticator.keyuri(
    user.email,
    config.totp.issuer,
    secret,
  );
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
  await query("UPDATE users SET totp_secret=$1 WHERE id=$2", [secret, userId]);
  return { secret, otpauthUrl, qrDataUrl };
}
export async function totpSetupVerify(
  userId: string,
  code: string,
): Promise<{ backupCodes: string[] }> {
  const user = await findById(userId);
  if (!user?.totp_secret)
    throw new AuthError("TOTP_NOT_INITIALIZED", "Run /totp/setup first");
  if (!authenticator.verify({ token: code, secret: user.totp_secret }))
    throw new AuthError(
      "INVALID_TOTP",
      "Invalid code — check your authenticator app",
    );
  await query("UPDATE users SET totp_enabled=true WHERE id=$1", [userId]);
  return { backupCodes: Array.from({ length: 8 }, () => generateToken(6)) };
}
export async function totpDisable(userId: string, code: string): Promise<void> {
  const user = await findById(userId);
  if (!user?.totp_enabled || !user.totp_secret)
    throw new AuthError("TOTP_NOT_ENABLED", "TOTP is not enabled");
  if (!authenticator.verify({ token: code, secret: user.totp_secret }))
    throw new AuthError("INVALID_TOTP", "Invalid TOTP code");
  await query(
    "UPDATE users SET totp_enabled=false,totp_secret=NULL WHERE id=$1",
    [userId],
  );
}

// ── WebAuthn / Passkeys ────────────────────────────────────────────────────────
export async function passkeyRegisterInit(
  userId: string,
): Promise<{ options: Record<string, unknown>; challenge: string }> {
  const user = await findById(userId);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User not found");
  const { rows: existing } = await query<PasskeyRow>(
    "SELECT id,transports FROM passkeys WHERE user_id=$1",
    [userId],
  );
  const webauthnUserId = user.webauthn_user_id ?? uuidv4();
  if (!user.webauthn_user_id)
    await query("UPDATE users SET webauthn_user_id=$1 WHERE id=$2", [
      webauthnUserId,
      userId,
    ]);
  const options = await generateRegistrationOptions({
    rpName: config.webauthn.rpName,
    rpID: config.webauthn.rpId,
    userID: new TextEncoder().encode(webauthnUserId),
    userName: user.email,
    userDisplayName: user.display_name ?? user.email,
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: c.transports as AuthenticatorTransportFuture[],
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });
  const challenge = options.challenge;
  await query(
    `INSERT INTO webauthn_challenges (user_id,challenge,purpose,expires_at) VALUES ($1,$2,'registration',$3)`,
    [userId, challenge, new Date(Date.now() + 5 * 60_000)],
  );
  return { options: options as unknown as Record<string, unknown>, challenge };
}

export async function passkeyRegisterVerify(
  userId: string,
  registrationResponse: unknown,
  credentialName: string | null,
): Promise<{ credentialId: string }> {
  const user = await findById(userId);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User not found");
  const { rows: cRows } = await query(
    `DELETE FROM webauthn_challenges WHERE user_id=$1 AND purpose='registration' AND expires_at>NOW() RETURNING challenge`,
    [userId],
  );
  const expectedChallenge = (cRows[0] as { challenge: string } | undefined)
    ?.challenge;
  if (!expectedChallenge)
    throw new AuthError(
      "WEBAUTHN_CHALLENGE_MISSING",
      "No pending registration challenge. Call /register/init first.",
    );
  let verification: VerifiedRegistrationResponse;
  try {
    verification = await verifyRegistrationResponse({
      response: registrationResponse as Parameters<
        typeof verifyRegistrationResponse
      >[0]["response"],
      expectedChallenge,
      expectedOrigin: config.webauthn.origin,
      expectedRPID: config.webauthn.rpId,
    });
  } catch (err) {
    throw new AuthError(
      "WEBAUTHN_VERIFY_FAILED",
      `Registration failed: ${(err as Error).message}`,
    );
  }
  if (!verification.verified || !verification.registrationInfo)
    throw new AuthError(
      "WEBAUTHN_VERIFY_FAILED",
      "Passkey registration could not be verified",
    );
  const {
    credentialID,
    credentialPublicKey,
    counter,
    credentialDeviceType,
    credentialBackedUp,
  } = verification.registrationInfo;
  await query(
    `INSERT INTO passkeys (id,user_id,public_key,counter,device_type,backed_up,transports,name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      credentialID,
      userId,
      Buffer.from(credentialPublicKey).toString("base64url"),
      counter,
      credentialDeviceType,
      credentialBackedUp,
      [],
      credentialName,
    ],
  );
  return { credentialId: credentialID };
}

export async function passkeyAuthInit(
  email?: string,
): Promise<{ options: Record<string, unknown>; challenge: string }> {
  let allowCredentials: {
    id: string;
    transports: AuthenticatorTransportFuture[];
  }[] = [];
  if (email) {
    const user = await findByEmail(email);
    if (user) {
      const { rows } = await query<PasskeyRow>(
        "SELECT id,transports FROM passkeys WHERE user_id=$1",
        [user.id],
      );
      allowCredentials = rows.map((r) => ({
        id: r.id,
        transports: r.transports as AuthenticatorTransportFuture[],
      }));
    }
  }
  const options = await generateAuthenticationOptions({
    rpID: config.webauthn.rpId,
    allowCredentials,
    userVerification: "preferred",
  });
  const challenge = options.challenge;
  await query(
    `INSERT INTO webauthn_challenges (challenge,purpose,expires_at) VALUES ($1,'authentication',$2)`,
    [challenge, new Date(Date.now() + 5 * 60_000)],
  );
  return { options: options as unknown as Record<string, unknown>, challenge };
}

export async function passkeyAuthVerify(
  authenticationResponse: unknown,
  userAgent: string | null,
  ipAddress: string | null,
): Promise<{ user: PublicUser; accessToken: string; refreshToken: string }> {
  const resp = authenticationResponse as { id?: string };
  if (!resp.id)
    throw new AuthError("WEBAUTHN_VERIFY_FAILED", "Missing credential ID");
  const { rows: pkRows } = await query<PasskeyRow>(
    "SELECT * FROM passkeys WHERE id=$1",
    [resp.id],
  );
  const passkey = pkRows[0];
  if (!passkey)
    throw new AuthError(
      "PASSKEY_NOT_FOUND",
      "Passkey not registered on this server",
    );
  const { rows: cRows } = await query(
    `DELETE FROM webauthn_challenges WHERE purpose='authentication' AND expires_at>NOW() RETURNING challenge`,
  );
  const expectedChallenge = (cRows[0] as { challenge: string } | undefined)
    ?.challenge;
  if (!expectedChallenge)
    throw new AuthError(
      "WEBAUTHN_CHALLENGE_MISSING",
      "No pending authentication challenge. Call /auth/init first.",
    );
  let verification: VerifiedAuthenticationResponse;
  try {
    verification = await verifyAuthenticationResponse({
      response: authenticationResponse as Parameters<
        typeof verifyAuthenticationResponse
      >[0]["response"],
      expectedChallenge,
      expectedOrigin: config.webauthn.origin,
      expectedRPID: config.webauthn.rpId,
      authenticator: {
        credentialID: passkey.id,
        credentialPublicKey: Buffer.from(passkey.public_key, "base64url"),
        counter: passkey.counter,
        transports: passkey.transports as AuthenticatorTransportFuture[],
      },
    });
  } catch (err) {
    throw new AuthError(
      "WEBAUTHN_VERIFY_FAILED",
      `Authentication failed: ${(err as Error).message}`,
    );
  }
  if (!verification.verified)
    throw new AuthError(
      "WEBAUTHN_VERIFY_FAILED",
      "Passkey verification failed",
    );
  await query("UPDATE passkeys SET counter=$1,last_used_at=NOW() WHERE id=$2", [
    verification.authenticationInfo.newCounter,
    passkey.id,
  ]);
  const user = await findById(passkey.user_id);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User account not found");
  await query("UPDATE users SET last_login_at=NOW() WHERE id=$1", [user.id]);
  const { sessionId, refreshToken } = await createSession(
    user.id,
    userAgent,
    ipAddress,
  );
  return {
    user: toPublicUser(user, true),
    accessToken: await issueAccess(user.id, user.email, sessionId),
    refreshToken,
  };
}

// ── Profile & sessions ─────────────────────────────────────────────────────────
export async function getMe(userId: string): Promise<PublicUser> {
  const user = await findById(userId);
  if (!user) throw new AuthError("USER_NOT_FOUND", "User not found");
  return toPublicUser(user, await userHasPasskey(userId));
}

export async function getSessions(userId: string): Promise<PublicSession[]> {
  const { rows } = await query<SessionRow>(
    "SELECT * FROM sessions WHERE user_id=$1 AND revoked=false AND expires_at>NOW() ORDER BY last_used_at DESC",
    [userId],
  );
  return rows.map(toPublicSession);
}

export async function revokeSession(
  userId: string,
  sessionId: string,
): Promise<void> {
  const { rowCount } = await query(
    "UPDATE sessions SET revoked=true WHERE id=$1 AND user_id=$2",
    [sessionId, userId],
  );
  if (!rowCount) throw new AuthError("SESSION_NOT_FOUND", "Session not found");
}

export async function listPasskeys(userId: string): Promise<PublicPasskey[]> {
  const { rows } = await query<PasskeyRow>(
    "SELECT * FROM passkeys WHERE user_id=$1 ORDER BY created_at DESC",
    [userId],
  );
  return rows.map(toPublicPasskey);
}

export async function deletePasskey(
  userId: string,
  credentialId: string,
): Promise<void> {
  const { rowCount } = await query(
    "DELETE FROM passkeys WHERE id=$1 AND user_id=$2",
    [credentialId, userId],
  );
  if (!rowCount) throw new AuthError("PASSKEY_NOT_FOUND", "Passkey not found");
}

export type { AccessTokenPayload };
