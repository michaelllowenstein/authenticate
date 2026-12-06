// src/db/migrations.ts
import { pool } from './pool.js';

const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: '001_auth_schema',
    sql: `
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";
      CREATE EXTENSION IF NOT EXISTS "citext";

      CREATE TABLE IF NOT EXISTS users (
        id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        email                  CITEXT      NOT NULL UNIQUE,
        email_verified         BOOLEAN     NOT NULL DEFAULT false,
        password_hash          TEXT,
        display_name           TEXT,
        avatar_url             TEXT,
        totp_secret            TEXT,
        totp_enabled           BOOLEAN     NOT NULL DEFAULT false,
        webauthn_user_id       TEXT,
        failed_login_attempts  INTEGER     NOT NULL DEFAULT 0,
        locked_until           TIMESTAMPTZ,
        last_login_at          TIMESTAMPTZ,
        created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

      CREATE TABLE IF NOT EXISTS sessions (
        id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id             UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        refresh_token_hash  TEXT        NOT NULL,
        family              UUID        NOT NULL DEFAULT gen_random_uuid(),
        user_agent          TEXT,
        ip_address          INET,
        last_used_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at          TIMESTAMPTZ NOT NULL,
        revoked             BOOLEAN     NOT NULL DEFAULT false,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_family  ON sessions (family);

      CREATE TABLE IF NOT EXISTS verification_tokens (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash  TEXT        NOT NULL UNIQUE,
        type        TEXT        NOT NULL CHECK (type IN ('email_verify','password_reset','magic_link')),
        expires_at  TIMESTAMPTZ NOT NULL,
        used_at     TIMESTAMPTZ,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_vt_user_type ON verification_tokens (user_id, type);

      CREATE TABLE IF NOT EXISTS passkeys (
        id            TEXT        PRIMARY KEY,
        user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        public_key    TEXT        NOT NULL,
        counter       BIGINT      NOT NULL DEFAULT 0,
        device_type   TEXT        NOT NULL,
        backed_up     BOOLEAN     NOT NULL DEFAULT false,
        transports    TEXT[]      NOT NULL DEFAULT '{}',
        name          TEXT,
        last_used_at  TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_passkeys_user_id ON passkeys (user_id);

      CREATE TABLE IF NOT EXISTS otp_codes (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash   TEXT        NOT NULL,
        purpose     TEXT        NOT NULL CHECK (purpose IN ('login','email_verify','2fa_step')),
        expires_at  TIMESTAMPTZ NOT NULL,
        attempts    INTEGER     NOT NULL DEFAULT 0,
        used_at     TIMESTAMPTZ,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_otp_user_purpose ON otp_codes (user_id, purpose);

      CREATE TABLE IF NOT EXISTS webauthn_challenges (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID        REFERENCES users(id) ON DELETE CASCADE,
        challenge   TEXT        NOT NULL UNIQUE,
        purpose     TEXT        NOT NULL CHECK (purpose IN ('registration','authentication')),
        expires_at  TIMESTAMPTZ NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_wc_challenge ON webauthn_challenges (challenge);

      CREATE OR REPLACE FUNCTION set_updated_at()
      RETURNS TRIGGER AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
      CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    `,
  },
  {
    name: '002_auth_audit_log',
    sql: `
      CREATE TABLE IF NOT EXISTS auth_audit_log (
        id              BIGSERIAL    PRIMARY KEY,
        request_id      TEXT         NOT NULL,
        method          TEXT         NOT NULL,
        path            TEXT         NOT NULL,
        status_code     INTEGER,
        user_id         UUID         REFERENCES users(id) ON DELETE SET NULL,
        ip_address      INET,
        user_agent      TEXT,
        request_body    JSONB,
        response_body   JSONB,
        duration_ms     INTEGER,
        error_code      TEXT,
        created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_aal_created_at  ON auth_audit_log (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aal_user_id     ON auth_audit_log (user_id)     WHERE user_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_aal_path        ON auth_audit_log (path);
      CREATE INDEX IF NOT EXISTS idx_aal_status_code ON auth_audit_log (status_code);
      CREATE INDEX IF NOT EXISTS idx_aal_error_code  ON auth_audit_log (error_code)  WHERE error_code IS NOT NULL;
    `,
  },
];

export async function runMigrations(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name    TEXT        PRIMARY KEY,
        ran_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    for (const m of MIGRATIONS) {
      const { rows } = await client.query<{ name: string }>(
        'SELECT name FROM _migrations WHERE name = $1',
        [m.name],
      );
      if (rows.length > 0) continue;
      console.log(`[migrations] running: ${m.name}`);
      await client.query(m.sql);
      await client.query('INSERT INTO _migrations (name) VALUES ($1)', [m.name]);
      console.log(`[migrations] done:    ${m.name}`);
    }
  } finally {
    client.release();
  }
}
