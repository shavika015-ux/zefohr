-- Preserve finalized payroll for audit while allowing one corrected active run
-- for the same period after a Super Admin reversal.
ALTER TABLE payroll_runs
  ADD COLUMN IF NOT EXISTS reversed_by uuid,
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversal_reason text,
  ADD COLUMN IF NOT EXISTS payment_not_sent_confirmed boolean;

ALTER TABLE payroll_runs
  DROP CONSTRAINT IF EXISTS payroll_runs_reversal_metadata_check;

ALTER TABLE payroll_runs
  ADD CONSTRAINT payroll_runs_reversal_metadata_check CHECK (
    (
      reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL
      AND payment_not_sent_confirmed IS NULL
    )
    OR
    (
      status='locked' AND locked_by IS NOT NULL AND locked_at IS NOT NULL
      AND reversed_by IS NOT NULL AND reversed_at IS NOT NULL
      AND reversal_reason IS NOT NULL
      AND char_length(btrim(reversal_reason)) BETWEEN 10 AND 500
      AND payment_not_sent_confirmed IS TRUE
    )
  );

ALTER TABLE payroll_runs
  DROP CONSTRAINT IF EXISTS payroll_runs_tenant_id_period_start_key;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_runs_active_period_unique_idx
  ON payroll_runs(tenant_id,period_start)
  WHERE reversed_at IS NULL;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('036_payroll_run_reversals') ON CONFLICT (version) DO NOTHING;
