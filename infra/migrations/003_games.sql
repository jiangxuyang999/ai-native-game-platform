CREATE TABLE games (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  owner_id uuid NOT NULL REFERENCES users(id),
  published_version_id text,
  published_at timestamptz,
  CHECK ((published_version_id IS NULL) = (published_at IS NULL))
);

CREATE TABLE game_versions (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  game_id text NOT NULL REFERENCES games(id),
  source_job_id text UNIQUE,
  source_kind text NOT NULL CHECK (source_kind IN ('curated', 'create')),
  mode text CHECK (mode IN ('demo', 'live')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 500),
  tags text[] NOT NULL CHECK (cardinality(tags) BETWEEN 1 AND 8),
  instructions text NOT NULL CHECK (char_length(instructions) BETWEEN 1 AND 600),
  manifest_key text NOT NULL UNIQUE,
  manifest_sha256 text NOT NULL CHECK (manifest_sha256 ~ '^[a-f0-9]{64}$'),
  cover_key text NOT NULL UNIQUE,
  object_index jsonb NOT NULL CHECK (jsonb_typeof(object_index) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, id),
  CHECK ((source_kind = 'create') = (source_job_id IS NOT NULL)),
  CHECK ((source_kind = 'create') = (mode IS NOT NULL))
);

ALTER TABLE games ADD CONSTRAINT current_version_belongs_to_game
  FOREIGN KEY (id, published_version_id) REFERENCES game_versions (game_id, id);
CREATE INDEX games_public_order ON games (published_at DESC, id) WHERE published_version_id IS NOT NULL;
