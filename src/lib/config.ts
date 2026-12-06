// src/lib/config.ts
function req(key: string, fallback?: string): string {
  const v = process.env[key] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var: ${key}`);
  return v;
}
function int(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  if (isNaN(n)) throw new Error(`${key} must be integer`);
  return n;
}
function bool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (!raw) return fallback;
  return raw === 'true' || raw === '1';
}

export const config = {
  env: req('NODE_ENV', 'development') as 'development' | 'production' | 'test',
  port: int('PORT', 3000),
  host: req('HOST', '0.0.0.0'),
  logLevel: req('LOG_LEVEL', 'info'),
  clientUrl: req('CLIENT_URL', 'http://localhost:4200'),
  jwt: {
    accessSecret: req('JWT_ACCESS_SECRET', 'dev-access-secret-32-chars-minimum!!'),
    refreshSecret: req('JWT_REFRESH_SECRET', 'dev-refresh-secret-32-chars-minimum!'),
    accessExpiresIn: req('JWT_ACCESS_EXPIRES', '15m'),
    refreshExpiresIn: req('JWT_REFRESH_EXPIRES', '30d'),
    refreshExpiresSeconds: int('JWT_REFRESH_EXPIRES_SECONDS', 2_592_000),
  },
  cookie: {
    secret: req('COOKIE_SECRET', 'dev-cookie-secret-32-chars-minimum!!'),
    refreshName: 'rt',
    secure: bool('COOKIE_SECURE', false),
    sameSite: req('COOKIE_SAME_SITE', 'lax') as 'lax' | 'strict' | 'none',
    hmacSecret: req('TOKEN_HMAC_SECRET', 'dev-hmac-secret-32-chars-minimum!!!'),
  },
  argon2: {
    memoryCost: int('ARGON2_MEMORY', 65536),
    timeCost: int('ARGON2_TIME', 3),
    parallelism: int('ARGON2_PARALLELISM', 4),
  },
  rateLimit: {
    global: {
      max: int('RATE_LIMIT_GLOBAL_MAX', 200),
      windowMs: int('RATE_LIMIT_GLOBAL_WINDOW_MS', 60_000),
    },
    auth: {
      max: int('RATE_LIMIT_AUTH_MAX', 10),
      windowMs: int('RATE_LIMIT_AUTH_WINDOW_MS', 60_000),
    },
    otp: { max: int('RATE_LIMIT_OTP_MAX', 5), windowMs: int('RATE_LIMIT_OTP_WINDOW_MS', 300_000) },
  },
  cors: {
    origins: req('CORS_ORIGINS', 'http://localhost:4200')
      .split(',')
      .map((s) => s.trim()),
  },
  db: {
    connectionString: req('DATABASE_URL', 'postgresql://postgres:postgres@localhost:5432/auth_api'),
    poolMin: int('DB_POOL_MIN', 2),
    poolMax: int('DB_POOL_MAX', 10),
  },
  webauthn: {
    rpName: req('WEBAUTHN_RP_NAME', 'Auth API'),
    rpId: req('WEBAUTHN_RP_ID', 'localhost'),
    origin: req('WEBAUTHN_ORIGIN', 'http://localhost:4200'),
  },
  totp: {
    issuer: req('TOTP_ISSUER', 'AuthAPI'),
    window: int('TOTP_WINDOW', 1),
  },
  docs: {
    enabled: bool('API_DOCS_ENABLED', true), // flip false in prod, or front it with your own auth
  },
  email: {
    from: req('EMAIL_FROM', 'noreply@auth-api.local'),
    host: req('SMTP_HOST', 'localhost'),
    port: int('SMTP_PORT', 1025),
    secure: bool('SMTP_SECURE', false),
    user: process.env['SMTP_USER'],
    pass: process.env['SMTP_PASS'],
  },
  lockout: {
    maxAttempts: int('LOCKOUT_MAX_ATTEMPTS', 5),
    durationMinutes: int('LOCKOUT_DURATION_MINUTES', 15),
  },
  otp: {
    length: int('OTP_LENGTH', 6),
    expiresMin: int('OTP_EXPIRES_MIN', 10),
    maxAttempts: int('OTP_MAX_ATTEMPTS', 3),
  },
} as const;

// ── Superadmin config (kept separate from user config for blast-radius isolation) ──
export const adminConfig = {
  // Static long-lived bearer token. NOT a JWT. Generate: openssl rand -hex 48
  superadminSecret: req('SUPERADMIN_SECRET', 'dev-superadmin-secret-change-in-prod!!'),
  auditLogMaxRows: int('AUDIT_LOG_MAX_ROWS', 10_000),
};
