CREATE TABLE IF NOT EXISTS platform_statutory_rule_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code text NOT NULL CHECK (
    rule_code IN ('pf','esi','professional_tax','lwf','minimum_wage','bonus','gratuity')
  ),
  jurisdiction_type text NOT NULL CHECK (jurisdiction_type IN ('all_india','state','zone')),
  state_code text NOT NULL DEFAULT '',
  zone_code text NOT NULL DEFAULT '',
  version integer NOT NULL CHECK (version > 0),
  effective_from date NOT NULL,
  effective_to date,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending_approval','approved','published','withdrawn')),
  rule_data jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(rule_data)='object' AND octet_length(rule_data::text)<=65536),
  source_title text,
  source_reference text,
  source_url text,
  change_note text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  submitted_by uuid REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (
    (jurisdiction_type='all_india' AND state_code='' AND zone_code='')
    OR (jurisdiction_type='state' AND state_code<>'' AND zone_code='')
    OR (jurisdiction_type='zone' AND state_code<>'' AND zone_code<>'')
  ),
  UNIQUE (rule_code,jurisdiction_type,state_code,zone_code,version)
);

CREATE INDEX IF NOT EXISTS platform_statutory_rule_lookup_idx
  ON platform_statutory_rule_sets(rule_code,status,effective_from,effective_to);
CREATE INDEX IF NOT EXISTS platform_statutory_rule_scope_idx
  ON platform_statutory_rule_sets(rule_code,jurisdiction_type,state_code,zone_code,version DESC);

GRANT SELECT,INSERT,UPDATE ON TABLE platform_statutory_rule_sets TO zefohr_platform_app;
REVOKE DELETE ON TABLE platform_statutory_rule_sets FROM zefohr_platform_app;
