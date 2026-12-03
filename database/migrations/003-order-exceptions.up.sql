BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE lms2.orders
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS exception_reason varchar(300),
  ADD COLUMN IF NOT EXISTS exception_note varchar(300),
  ADD COLUMN IF NOT EXISTS exception_by varchar(19);

-- Existing delivered orders keep a stable reference for the 7-day return rule.
UPDATE lms2.orders
SET delivered_at = COALESCE(up_date, cdate)
WHERE status = 4 AND delivered_at IS NULL;

ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE lms2.orders
  ADD CONSTRAINT orders_status_check CHECK (status IN (1, 2, 3, 4, 5, 6, 7));

ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_driver_status_check;
ALTER TABLE lms2.orders
  ADD CONSTRAINT orders_driver_status_check CHECK (
    (status = 1 AND duid IS NULL)
    OR (status IN (2, 3, 4, 6) AND duid IS NOT NULL)
    OR (status IN (5, 7))
  );

COMMIT;
