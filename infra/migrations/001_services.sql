-- M0 records the independent worker's readiness; product tables start in M1.
CREATE TABLE service_heartbeats (
  service text PRIMARY KEY,
  seen_at timestamptz NOT NULL DEFAULT now()
);
