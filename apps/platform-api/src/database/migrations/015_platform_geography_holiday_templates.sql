CREATE TABLE IF NOT EXISTS platform_geo_countries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z]{2}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (code)
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_geo_countries_name_unique
  ON platform_geo_countries(lower(name));

CREATE TABLE IF NOT EXISTS platform_geo_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_id uuid NOT NULL REFERENCES platform_geo_countries(id),
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 24),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_geo_states_name_unique
  ON platform_geo_states(country_id,lower(name));
CREATE INDEX IF NOT EXISTS platform_geo_states_country_idx
  ON platform_geo_states(country_id,status,name);

CREATE TABLE IF NOT EXISTS platform_geo_cities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_id uuid NOT NULL REFERENCES platform_geo_states(id),
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 32),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (state_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_geo_cities_name_unique
  ON platform_geo_cities(state_id,lower(name));
CREATE INDEX IF NOT EXISTS platform_geo_cities_state_idx
  ON platform_geo_cities(state_id,status,name);

CREATE TABLE IF NOT EXISTS platform_minimum_wage_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_id uuid NOT NULL REFERENCES platform_geo_states(id),
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 32),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (state_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_minimum_wage_zones_name_unique
  ON platform_minimum_wage_zones(state_id,lower(name));
CREATE INDEX IF NOT EXISTS platform_minimum_wage_zones_state_idx
  ON platform_minimum_wage_zones(state_id,status,name);

CREATE TABLE IF NOT EXISTS platform_time_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(btrim(code)) BETWEEN 1 AND 80),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_holiday_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_id uuid REFERENCES platform_geo_states(id),
  calendar_year integer NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  optional_holiday_limit integer NOT NULL DEFAULT 0 CHECK (optional_holiday_limit BETWEEN 0 AND 30),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  change_note text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES users(id),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status='draft' AND published_by IS NULL AND published_at IS NULL)
    OR (status='published' AND published_by IS NOT NULL AND published_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_holiday_templates_version_unique
  ON platform_holiday_templates(COALESCE(state_id,'00000000-0000-0000-0000-000000000000'::uuid),calendar_year,version);
CREATE INDEX IF NOT EXISTS platform_holiday_templates_year_idx
  ON platform_holiday_templates(calendar_year,status,state_id,version DESC);

CREATE TABLE IF NOT EXISTS platform_holiday_template_dates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES platform_holiday_templates(id),
  holiday_date date NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('public','optional')),
  source_reference text,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_holiday_template_dates_active_unique
  ON platform_holiday_template_dates(template_id,holiday_date) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS platform_holiday_template_dates_list_idx
  ON platform_holiday_template_dates(template_id,holiday_date,sort_order) WHERE archived_at IS NULL;

GRANT SELECT,INSERT,UPDATE ON TABLE platform_geo_countries,platform_geo_states,
  platform_geo_cities,platform_minimum_wage_zones,platform_time_zones,
  platform_holiday_templates,platform_holiday_template_dates TO zefohr_platform_app;
REVOKE DELETE ON TABLE platform_geo_countries,platform_geo_states,
  platform_geo_cities,platform_minimum_wage_zones,platform_time_zones,
  platform_holiday_templates,platform_holiday_template_dates FROM zefohr_platform_app;
