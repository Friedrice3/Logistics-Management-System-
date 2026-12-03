BEGIN;
SET LOCAL lock_timeout = '5s';

-- Restoring the 1..4 constraints fails (and rolls the whole migration back)
-- if any status 5..7 rows still exist, so data is never silently destroyed.
ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE lms2.orders
  ADD CONSTRAINT orders_status_check CHECK (status IN (1, 2, 3, 4));

ALTER TABLE lms2.orders DROP CONSTRAINT IF EXISTS orders_driver_status_check;
ALTER TABLE lms2.orders
  ADD CONSTRAINT orders_driver_status_check CHECK (
    (status = 1 AND duid IS NULL)
    OR (status IN (2, 3, 4) AND duid IS NOT NULL)
  );

ALTER TABLE lms2.orders
  DROP COLUMN IF EXISTS delivered_at,
  DROP COLUMN IF EXISTS exception_reason,
  DROP COLUMN IF EXISTS exception_note,
  DROP COLUMN IF EXISTS exception_by;

COMMIT;
