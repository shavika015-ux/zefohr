ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS profile_phone_updated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS profile_avatar_key text,
  ADD COLUMN IF NOT EXISTS profile_avatar_type text,
  ADD COLUMN IF NOT EXISTS mfa_secret_ciphertext bytea,
  ADD COLUMN IF NOT EXISTS mfa_secret_nonce bytea,
  ADD COLUMN IF NOT EXISTS mfa_secret_tag bytea,
  ADD COLUMN IF NOT EXISTS mfa_last_used_step bigint;

ALTER TABLE refresh_tokens
  ADD COLUMN IF NOT EXISTS ip_address inet,
  ADD COLUMN IF NOT EXISTS user_agent text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS auth_mfa_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  ip_address inet,
  user_agent text,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_mfa_challenges_user_idx
  ON auth_mfa_challenges(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS auth_mfa_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  secret_ciphertext bytea NOT NULL,
  secret_nonce bytea NOT NULL,
  secret_tag bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_mfa_enrollments_user_idx
  ON auth_mfa_enrollments(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS auth_signin_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_signin_history_user_created_idx
  ON auth_signin_history(user_id,created_at DESC);

CREATE INDEX IF NOT EXISTS refresh_tokens_user_active_idx
  ON refresh_tokens(user_id,created_at DESC)
  WHERE revoked_at IS NULL;
