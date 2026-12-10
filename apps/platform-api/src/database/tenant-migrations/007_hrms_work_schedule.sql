CREATE TABLE IF NOT EXISTS core_work_settings (
  tenant_id uuid PRIMARY KEY,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata'
    CHECK (char_length(timezone) BETWEEN 1 AND 80),
  working_days boolean[] NOT NULL DEFAULT ARRAY[true,true,true,true,true,false,false],
  starts_at time NOT NULL DEFAULT '09:00',
  ends_at time NOT NULL DEFAULT '18:00',
  break_minutes integer NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 240),
  grace_minutes integer NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 120),
  half_day_hours numeric(4,2) NOT NULL DEFAULT 4 CHECK (half_day_hours BETWEEN 0.5 AND 12),
  full_day_hours numeric(4,2) NOT NULL DEFAULT 8 CHECK (full_day_hours BETWEEN 1 AND 24),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(working_days)=7 AND true=ANY(working_days)),
  CHECK (starts_at < ends_at),
  CHECK (half_day_hours < full_day_hours)
);

CREATE TABLE IF NOT EXISTS core_holidays (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  holiday_date date NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  kind text NOT NULL DEFAULT 'company' CHECK (kind IN ('public','company','optional')),
  archived_at timestamptz,
  archived_by uuid,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS core_holidays_active_date_idx
  ON core_holidays(tenant_id,holiday_date) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS core_holidays_tenant_date_idx
  ON core_holidays(tenant_id,holiday_date DESC,archived_at);

CREATE TABLE IF NOT EXISTS core_shifts (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  starts_at time NOT NULL,
  ends_at time NOT NULL,
  working_days boolean[] NOT NULL DEFAULT ARRAY[true,true,true,true,true,false,false],
  break_minutes integer NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 240),
  grace_minutes integer NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 120),
  is_default boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  archived_by uuid,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  CHECK (starts_at < ends_at),
  CHECK (cardinality(working_days)=7 AND true=ANY(working_days)),
  CHECK (archived_at IS NULL OR is_default=false),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS core_shifts_active_name_idx
  ON core_shifts(tenant_id,lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS core_shifts_single_default_idx
  ON core_shifts(tenant_id) WHERE archived_at IS NULL AND is_default=true;
CREATE INDEX IF NOT EXISTS core_shifts_tenant_active_idx
  ON core_shifts(tenant_id,archived_at,is_default DESC,name);

ALTER TABLE core_work_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_work_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_work_settings;
CREATE POLICY tenant_isolation ON core_work_settings
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_holidays FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_holidays;
CREATE POLICY tenant_isolation ON core_holidays
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_shifts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_shifts;
CREATE POLICY tenant_isolation ON core_shifts
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('007_hrms_work_schedule')
ON CONFLICT (version) DO NOTHING;

GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE
  core_work_settings,core_holidays,core_shifts
TO zefohr_trial_app;
