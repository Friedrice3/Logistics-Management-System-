BEGIN;
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS lms2.track_oid_tdate_idx;
DROP TABLE IF EXISTS lms2.track;

COMMIT;
