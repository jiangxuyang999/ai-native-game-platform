CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_normalized text NOT NULL CONSTRAINT users_email_normalized_key UNIQUE,
  -- NULL means this identity cannot log in with an email password (e.g. the curated game owner).
  password_hash text,
  display_name text NOT NULL,
  CONSTRAINT users_email_normalized_check CHECK (
    length(email_normalized) BETWEEN 3 AND 254 AND email_normalized = lower(btrim(email_normalized))
  ),
  CONSTRAINT users_system_email_check CHECK (
    email_normalized NOT LIKE '%@system.invalid' OR password_hash IS NULL
  )
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);

-- Schema only; no OAuth providers are enabled or populated at M1.
CREATE TABLE auth_identities (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  subject text NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX auth_identities_user_id_idx ON auth_identities (user_id);
