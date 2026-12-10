CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL,
  owner_name text NOT NULL,
  email text NOT NULL,
  email_normalized text NOT NULL UNIQUE,
  phone text NOT NULL,
  country char(2) NOT NULL DEFAULT 'IN',
  company_size text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid REFERENCES accounts(id),
  tenant_id uuid,
  full_name text NOT NULL,
  email text NOT NULL,
  email_normalized text NOT NULL UNIQUE,
  password_hash text,
  role text NOT NULL CHECK (role IN ('owner','admin','hr_admin','manager','employee','platform_admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','locked','disabled')),
  email_verified_at timestamptz,
  password_changed_at timestamptz,
  mfa_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS modules (
  code text PRIMARY KEY,
  name text NOT NULL,
  version text NOT NULL DEFAULT '1.0.0',
  depends_on text[] NOT NULL DEFAULT '{}',
  manifest jsonb NOT NULL DEFAULT '{}',
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plans (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  recommended boolean NOT NULL DEFAULT false,
  trial_days integer NOT NULL DEFAULT 0 CHECK (trial_days BETWEEN 0 AND 365),
  monthly_amount_minor bigint CHECK (monthly_amount_minor IS NULL OR monthly_amount_minor >= 0),
  annual_amount_minor bigint CHECK (annual_amount_minor IS NULL OR annual_amount_minor >= 0),
  tax_basis_points integer CHECK (tax_basis_points IS NULL OR tax_basis_points BETWEEN 0 AND 10000),
  currency char(3) NOT NULL DEFAULT 'INR',
  limits jsonb NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_modules (
  plan_code text NOT NULL REFERENCES plans(code) ON DELETE CASCADE,
  module_code text NOT NULL REFERENCES modules(code),
  PRIMARY KEY (plan_code, module_code)
);

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'provisioning' CHECK (status IN ('provisioning','active','read_only','suspended','cancelled')),
  db_mode text NOT NULL CHECK (db_mode IN ('shared','dedicated')),
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD CONSTRAINT users_tenant_id_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS tenant_databases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'manual',
  encrypted_connection_string bytea,
  encryption_nonce bytea,
  encryption_tag bytea,
  key_id text,
  schema_version text NOT NULL DEFAULT '0',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','failed','paused','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (encrypted_connection_string IS NULL AND encryption_nonce IS NULL AND encryption_tag IS NULL AND key_id IS NULL)
    OR
    (encrypted_connection_string IS NOT NULL AND encryption_nonce IS NOT NULL AND encryption_tag IS NOT NULL AND key_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id),
  plan_code text NOT NULL REFERENCES plans(code),
  status text NOT NULL CHECK (status IN ('trial','active','past_due','grace','read_only','suspended','cancelled')),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  auto_renew boolean NOT NULL DEFAULT false,
  user_limit_override integer CHECK (user_limit_override IS NULL OR user_limit_override >= 0),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_modules (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module_code text NOT NULL REFERENCES modules(code),
  enabled boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  PRIMARY KEY (tenant_id, module_code)
);

CREATE TABLE IF NOT EXISTS permissions (
  code text PRIMARY KEY,
  module_code text NOT NULL REFERENCES modules(code),
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS tenant_user_roles (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, role_id),
  FOREIGN KEY (tenant_id, role_id)
    REFERENCES tenant_roles(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id uuid NOT NULL REFERENCES tenant_roles(id) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_code)
);

CREATE TABLE IF NOT EXISTS tenant_module_versions (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module_code text NOT NULL REFERENCES modules(code),
  version text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module_code)
);

CREATE TABLE IF NOT EXISTS signup_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL,
  owner_name text NOT NULL,
  email text NOT NULL,
  email_normalized text NOT NULL,
  phone text NOT NULL,
  country char(2) NOT NULL,
  company_size text NOT NULL,
  plan_interest text,
  utm jsonb NOT NULL DEFAULT '{}',
  lead_source text NOT NULL DEFAULT 'website',
  status text NOT NULL DEFAULT 'pending_otp' CHECK (status IN ('pending_otp','verified','plan_selected','payment_pending','activated','locked','expired')),
  wrong_attempts integer NOT NULL DEFAULT 0 CHECK (wrong_attempts BETWEEN 0 AND 5),
  resend_count integer NOT NULL DEFAULT 0 CHECK (resend_count BETWEEN 0 AND 3),
  last_otp_sent_at timestamptz,
  verified_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  activated_tenant_id uuid REFERENCES tenants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS signup_requests_email_created_idx
  ON signup_requests(email_normalized, created_at DESC);
CREATE INDEX IF NOT EXISTS signup_requests_expiry_idx
  ON signup_requests(expires_at) WHERE status NOT IN ('activated','expired','locked');

CREATE TABLE IF NOT EXISTS otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  signup_request_id uuid REFERENCES signup_requests(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('signup_email','portal_login','password_setup')),
  code_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((signup_request_id IS NOT NULL)::int + (user_id IS NOT NULL)::int = 1)
);
CREATE INDEX IF NOT EXISTS otp_codes_signup_active_idx
  ON otp_codes(signup_request_id, purpose, created_at DESC)
  WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS otp_codes_user_active_idx
  ON otp_codes(user_id, purpose, created_at DESC)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id text NOT NULL UNIQUE,
  tenant_id uuid REFERENCES tenants(id),
  account_id uuid REFERENCES accounts(id),
  signup_request_id uuid REFERENCES signup_requests(id),
  plan_code text NOT NULL REFERENCES plans(code),
  billing_period text NOT NULL CHECK (billing_period IN ('monthly','annual')),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'INR',
  period_start timestamptz,
  period_end timestamptz,
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','success','failed','refunded')),
  provider text NOT NULL CHECK (provider IN ('mock','razorpay')),
  provider_order_id text,
  provider_payment_id text,
  method text,
  failure_reason text,
  paid_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}',
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, idempotency_key)
);
CREATE TABLE IF NOT EXISTS payment_sequences (
  year integer PRIMARY KEY,
  last_value bigint NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS payments_tenant_created_idx
  ON payments(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_signup_idx
  ON payments(signup_request_id, created_at DESC);

CREATE TABLE IF NOT EXISTS invoices (
  invoice_no text PRIMARY KEY,
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  line_items jsonb NOT NULL,
  tax_breakup jsonb NOT NULL DEFAULT '{}',
  pdf_path text,
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS provisioning_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  job_type text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','paused')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  progress jsonb NOT NULL DEFAULT '{}',
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS provisioning_jobs_status_created_idx
  ON provisioning_jobs(status, created_at);

CREATE TABLE IF NOT EXISTS subscription_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL,
  scheduled_for timestamptz NOT NULL,
  sent_at timestamptz,
  channel text NOT NULL CHECK (channel IN ('email','in_app')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, type, scheduled_for)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  family_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_family_idx ON refresh_tokens(family_id);

CREATE TABLE IF NOT EXISTS auth_login_failures (
  email_hash text PRIMARY KEY,
  failure_count integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  tenant_id uuid REFERENCES tenants(id),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','published','failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbox_events_pending_idx
  ON outbox_events(available_at, created_at) WHERE status IN ('pending','failed');

CREATE TABLE IF NOT EXISTS idempotency_records (
  scope text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash bytea NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '48 hours'),
  PRIMARY KEY (scope, idempotency_key)
);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key text NOT NULL,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0,
  blocked_until timestamptz,
  PRIMARY KEY (bucket_key, window_start)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id),
  tenant_id uuid REFERENCES tenants(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  before_value jsonb,
  after_value jsonb,
  request_id text,
  ip_address inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_tenant_created_idx
  ON audit_log(tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;
DROP TRIGGER IF EXISTS audit_log_immutable ON audit_log;
CREATE TRIGGER audit_log_immutable
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
