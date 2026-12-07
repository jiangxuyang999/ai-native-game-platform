CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  object_key text NOT NULL UNIQUE,
  mime text NOT NULL CHECK (mime = 'image/png'),
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 8388608),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 4096),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_owner_id_idx ON assets (owner_id);

CREATE TABLE jobs (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  owner_id uuid NOT NULL REFERENCES users(id),
  prompt text NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 1200),
  input_asset_ids uuid[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(input_asset_ids) <= 1 AND array_position(input_asset_ids, NULL) IS NULL),
  mode text NOT NULL CHECK (mode IN ('demo', 'live')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
  stage text NOT NULL DEFAULT 'plan' CHECK (stage IN ('plan', 'build', 'validate', 'repair', 'store', 'done')),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{1,96}$'),
  input_hash text NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  run_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  call_budget integer NOT NULL DEFAULT 3 CHECK (call_budget BETWEEN 0 AND 3),
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (owner_id, idempotency_key),
  CHECK ((run_token IS NULL) = (lease_until IS NULL)),
  CHECK (status <> 'succeeded' OR stage = 'done'),
  CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  CHECK (error_message IS NULL OR char_length(error_message) BETWEEN 1 AND 250)
);
CREATE INDEX jobs_pending_order ON jobs (created_at, id) WHERE status = 'pending';
CREATE INDEX jobs_running_lease ON jobs (lease_until) WHERE status = 'running';

CREATE TABLE job_events (
  job_id text NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  seq integer NOT NULL CHECK (seq >= 1),
  stage text NOT NULL CHECK (stage IN ('plan', 'build', 'validate', 'repair', 'store', 'done')),
  role text NOT NULL,
  outcome text NOT NULL,
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 300),
  input_summary jsonb,
  output_summary jsonb,
  elapsed_ms integer NOT NULL DEFAULT 0 CHECK (elapsed_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, seq)
);

ALTER TABLE game_versions ADD CONSTRAINT source_job_exists FOREIGN KEY (source_job_id) REFERENCES jobs(id);
