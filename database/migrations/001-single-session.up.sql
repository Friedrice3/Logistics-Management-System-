BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE lms2.sessions IN ACCESS EXCLUSIVE MODE;

-- Keep the unexpired session with the latest expiry for each account.
WITH ranked AS (
  SELECT tokenhash, expiretime,
    row_number() OVER (PARTITION BY uid ORDER BY expiretime DESC, tokenhash DESC) AS position
  FROM lms2.sessions
)
DELETE FROM lms2.sessions s
USING ranked r
WHERE s.tokenhash = r.tokenhash AND (r.position > 1 OR r.expiretime <= now());

ALTER TABLE lms2.sessions ADD CONSTRAINT sessions_one_per_uid UNIQUE (uid);
DROP INDEX IF EXISTS lms2.sessions_uid_idx;
COMMIT;
