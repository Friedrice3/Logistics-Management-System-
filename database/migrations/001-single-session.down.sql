BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE lms2.sessions DROP CONSTRAINT IF EXISTS sessions_one_per_uid;
CREATE INDEX IF NOT EXISTS sessions_uid_idx ON lms2.sessions (uid);
COMMIT;
