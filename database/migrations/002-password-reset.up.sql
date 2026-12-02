BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE lms2.passwords
  ADD COLUMN IF NOT EXISTS reset_token_hash text,
  ADD COLUMN IF NOT EXISTS reset_expires_at timestamptz;
COMMIT;
