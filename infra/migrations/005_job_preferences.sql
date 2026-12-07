-- Additive, opt-in author preferences; old submissions retain their canonical hash.
ALTER TABLE jobs ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE jobs ADD CONSTRAINT job_preferences_object CHECK (jsonb_typeof(preferences) = 'object' AND octet_length(preferences::text) <= 256);
