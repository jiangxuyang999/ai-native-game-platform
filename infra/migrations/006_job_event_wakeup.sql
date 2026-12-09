-- NOTIFY is delivered at COMMIT, on every API instance. Send only an opaque
-- job identifier; rows, authorisation and resume cursors stay in the database.
CREATE FUNCTION starport_wake_job_stream() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('starport_job_event_v1', NEW.job_id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER starport_job_event_insert AFTER INSERT ON job_events
  FOR EACH ROW EXECUTE FUNCTION starport_wake_job_stream();
