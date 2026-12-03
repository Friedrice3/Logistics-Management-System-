BEGIN;
SET LOCAL lock_timeout = '5s';

-- 003 must already be applied; fail clearly instead of creating a partial audit schema.
DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'lms2.orders'::regclass
      AND conname = 'orders_status_check' AND contype = 'c'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'lms2.orders'::regclass
      AND conname = 'orders_driver_status_check' AND contype = 'c'
  ) THEN
    RAISE EXCEPTION 'Apply 003-order-exceptions before 004-order-exception-audit.';
  END IF;
END
$do$;

-- Clean legacy data before enforcing referential integrity and non-empty reasons.
UPDATE lms2.orders o
SET exception_by = NULL
WHERE o.exception_by IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM lms2.passwords p WHERE p.uid = o.exception_by);

UPDATE lms2.orders
SET exception_reason = '未提供原因（系統補錄）'
WHERE status IN (5, 6)
  AND (exception_reason IS NULL OR length(btrim(exception_reason)) = 0);

ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_exception_by_fkey;
ALTER TABLE lms2.orders
  ADD CONSTRAINT orders_exception_by_fkey FOREIGN KEY (exception_by)
    REFERENCES lms2.passwords(uid) ON DELETE SET NULL;

ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_exception_reason_required_check;
ALTER TABLE lms2.orders
  ADD CONSTRAINT orders_exception_reason_required_check CHECK (
    status NOT IN (5, 6)
    OR (exception_reason IS NOT NULL AND length(btrim(exception_reason)) > 0)
  );

CREATE INDEX IF NOT EXISTS orders_pending_exception_idx
  ON lms2.orders (status, cdate DESC, oid DESC)
  WHERE status IN (5, 6);

CREATE TABLE IF NOT EXISTS lms2.order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  oid bigint NOT NULL REFERENCES lms2.orders(oid) ON DELETE CASCADE,
  action text NOT NULL
    CHECK (action IN ('damage_reported', 'return_requested', 'return_confirmed', 'return_rejected')),
  from_status smallint,
  to_status smallint,
  actor_uid varchar(19) NOT NULL REFERENCES lms2.passwords(uid),
  reason varchar(300),
  note varchar(300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_oid_created_idx
  ON lms2.order_events (oid, created_at DESC, id DESC);

COMMIT;
