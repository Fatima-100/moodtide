-- SEC-06, SEC-08, SEC-09: Additive session lifecycle, opaque cookie session metadata, and Admin MFA storage.
-- Idempotent: safe to run multiple times without touching existing user accounts or sessions.

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS auth_type VARCHAR(16) NOT NULL DEFAULT 'bearer';

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS csrf_secret_hash VARCHAR(64);

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS ip_hint VARCHAR(64);

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS user_agent VARCHAR(200);

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS revoked_reason VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at
  ON auth_sessions (expires_at);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_active
  ON auth_sessions (user_id, is_revoked, expires_at);

-- SEC-09: Administrator TOTP MFA storage (RFC 6238; recovery codes stored strictly as SHA-256 hashes)
CREATE TABLE IF NOT EXISTS user_mfa (
  user_id VARCHAR(32) PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  totp_secret_enc TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT false,
  recovery_code_hashes TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ
);
