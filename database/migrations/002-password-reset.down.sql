BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE lms2.passwords
  DROP COLUMN IF EXISTS reset_token_hash,
  DROP COLUMN IF EXISTS reset_expires_at;
COMMIT;
