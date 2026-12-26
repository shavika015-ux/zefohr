CREATE TABLE IF NOT EXISTS auth_mfa_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (user_id, code_hash)
);

CREATE INDEX IF NOT EXISTS auth_mfa_recovery_codes_active_idx
  ON auth_mfa_recovery_codes(user_id, created_at DESC)
  WHERE used_at IS NULL AND revoked_at IS NULL;
