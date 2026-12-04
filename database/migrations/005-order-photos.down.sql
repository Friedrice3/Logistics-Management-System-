BEGIN;
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS lms2.order_photos_oid_created_idx;
DROP TABLE IF EXISTS lms2.order_photos;

COMMIT;
