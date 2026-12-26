CREATE TABLE IF NOT EXISTS platform_api_minute_metrics (
  minute_start timestamptz PRIMARY KEY,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  server_error_count integer NOT NULL DEFAULT 0 CHECK (server_error_count >= 0),
  latency_buckets integer[] NOT NULL
    DEFAULT ARRAY[0,0,0,0,0,0,0,0,0,0,0]::integer[]
    CHECK (cardinality(latency_buckets)=11),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_service_checks (
  service_code text NOT NULL CHECK (service_code IN ('platform_api','platform_worker','platform_database')),
  sampled_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('healthy','unhealthy')),
  response_ms integer CHECK (response_ms IS NULL OR response_ms >= 0),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_-]{1,80}$'),
  PRIMARY KEY (service_code,sampled_at)
);
CREATE INDEX IF NOT EXISTS platform_service_checks_history_idx
  ON platform_service_checks(service_code,sampled_at DESC);

CREATE TABLE IF NOT EXISTS platform_service_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_code text NOT NULL CHECK (service_code IN ('platform_api','platform_worker','platform_database')),
  started_at timestamptz NOT NULL,
  resolved_at timestamptz,
  error_code text NOT NULL CHECK (error_code ~ '^[A-Z0-9_-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (resolved_at IS NULL OR resolved_at >= started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_service_incidents_open_idx
  ON platform_service_incidents(service_code) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS platform_service_incidents_recent_idx
  ON platform_service_incidents(started_at DESC);

GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE
  platform_api_minute_metrics,platform_service_checks,platform_service_incidents
TO zefohr_platform_app;
