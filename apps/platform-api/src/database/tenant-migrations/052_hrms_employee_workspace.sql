-- Employee workspace: self-written profile details, announcements and policies,
-- project time and weekly timesheets, internal job openings, saved jobs, referrals.

CREATE TABLE IF NOT EXISTS core_employee_profile_extras (
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  about_me text CHECK (about_me IS NULL OR char_length(about_me) BETWEEN 1 AND 2000),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
  seating_location text CHECK (seating_location IS NULL OR char_length(seating_location) BETWEEN 1 AND 120),
  phone_extension text CHECK (phone_extension IS NULL OR phone_extension ~ '^[0-9]{1,10}$'),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,employee_id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS core_workspace_posts (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('post','policy')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
  author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 160),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (tenant_id,id)
);
CREATE INDEX IF NOT EXISTS core_workspace_posts_list_idx
  ON core_workspace_posts(tenant_id,kind,created_at DESC,id) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS core_projects (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  is_billable boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_projects_name_idx ON core_projects(tenant_id,lower(btrim(name)));

CREATE TABLE IF NOT EXISTS core_time_entries (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  project_id uuid NOT NULL,
  work_date date NOT NULL,
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  task text NOT NULL CHECK (char_length(btrim(task)) BETWEEN 1 AND 200),
  is_billable boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  FOREIGN KEY (tenant_id,project_id) REFERENCES core_projects(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS core_time_entries_employee_day_idx
  ON core_time_entries(tenant_id,employee_id,work_date DESC);

CREATE TABLE IF NOT EXISTS core_timesheets (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  week_start date NOT NULL CHECK (extract(isodow FROM week_start)=1),
  total_minutes integer NOT NULL CHECK (total_minutes BETWEEN 1 AND 10080),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 1000),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,employee_id,week_start),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK ((status='submitted')=(decided_at IS NULL) AND (decided_at IS NULL)=(decided_by IS NULL))
);
CREATE INDEX IF NOT EXISTS core_timesheets_status_idx ON core_timesheets(tenant_id,status,submitted_at DESC);

CREATE TABLE IF NOT EXISTS recruitment_openings (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  department text CHECK (department IS NULL OR char_length(department) <= 120),
  location text CHECK (location IS NULL OR char_length(location) <= 120),
  employment_type text NOT NULL DEFAULT 'full_time'
    CHECK (employment_type IN ('full_time','part_time','contractor','intern')),
  description text CHECK (description IS NULL OR char_length(description) <= 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id)
);

CREATE TABLE IF NOT EXISTS recruitment_saved_openings (
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  opening_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,employee_id,opening_id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  FOREIGN KEY (tenant_id,opening_id) REFERENCES recruitment_openings(tenant_id,id)
);

ALTER TABLE recruitment_candidates
  ADD COLUMN IF NOT EXISTS opening_id uuid,
  ADD COLUMN IF NOT EXISTS referred_by_employee_id uuid;
DO $candidate_links$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.recruitment_candidates'::regclass
      AND conname='recruitment_candidates_opening_fkey') THEN
    ALTER TABLE recruitment_candidates
      ADD CONSTRAINT recruitment_candidates_opening_fkey
        FOREIGN KEY (tenant_id,opening_id) REFERENCES recruitment_openings(tenant_id,id),
      ADD CONSTRAINT recruitment_candidates_referrer_fkey
        FOREIGN KEY (tenant_id,referred_by_employee_id) REFERENCES core_employees(tenant_id,id);
  END IF;
END $candidate_links$;
CREATE UNIQUE INDEX IF NOT EXISTS recruitment_candidates_referral_idx
  ON recruitment_candidates(tenant_id,opening_id,lower(email)) WHERE referred_by_employee_id IS NOT NULL;

DO $isolation$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['core_employee_profile_extras','core_workspace_posts','core_projects',
    'core_time_entries','core_timesheets','recruitment_openings','recruitment_saved_openings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=name
        AND policyname='tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I
        USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)
        WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',name);
    END IF;
  END LOOP;
END $isolation$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('052_hrms_employee_workspace')
ON CONFLICT (version) DO NOTHING;
