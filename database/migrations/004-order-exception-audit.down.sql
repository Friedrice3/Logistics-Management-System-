BEGIN;
SET LOCAL lock_timeout = '5s';

-- Audit history is intentionally removed on rollback; export it first if needed.
DROP INDEX IF EXISTS lms2.order_events_oid_created_idx;
DROP TABLE IF EXISTS lms2.order_events;
DROP INDEX IF EXISTS lms2.orders_pending_exception_idx;

ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_exception_reason_required_check;
ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_exception_by_fkey;

COMMIT;
