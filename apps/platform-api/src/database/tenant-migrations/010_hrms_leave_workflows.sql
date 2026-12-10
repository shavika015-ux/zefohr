CREATE TABLE IF NOT EXISTS core_leave_request_events (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  leave_request_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('baseline','submitted','approved','rejected','cancelled')),
  previous_status text CHECK (previous_status IS NULL OR previous_status IN ('pending','approved','rejected','cancelled')),
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled')),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  actor_user_id uuid,
  actor_name text CHECK (actor_name IS NULL OR char_length(actor_name) <= 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,leave_request_id) REFERENCES leave_requests(tenant_id,id)
);

CREATE UNIQUE INDEX IF NOT EXISTS core_leave_request_events_baseline_idx
  ON core_leave_request_events(tenant_id,leave_request_id) WHERE event_type='baseline';
CREATE INDEX IF NOT EXISTS core_leave_request_events_history_idx
  ON core_leave_request_events(tenant_id,leave_request_id,created_at,id);

INSERT INTO core_leave_request_events
  (tenant_id,leave_request_id,event_type,previous_status,status,note,created_at)
SELECT tenant_id,id,'baseline',NULL,status,
       'Earlier workflow activity was not recorded.',updated_at
FROM leave_requests
ON CONFLICT (tenant_id,leave_request_id) WHERE event_type='baseline' DO NOTHING;

ALTER TABLE core_leave_request_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_leave_request_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_leave_request_events;
CREATE POLICY tenant_isolation ON core_leave_request_events
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('010_hrms_leave_workflows')
ON CONFLICT (version) DO NOTHING;

GRANT SELECT,INSERT ON TABLE core_leave_request_events TO zefohr_trial_app;
REVOKE UPDATE,DELETE ON TABLE core_leave_request_events FROM zefohr_trial_app;
