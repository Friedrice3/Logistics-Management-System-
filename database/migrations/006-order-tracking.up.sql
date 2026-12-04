BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS lms2.track (
  uuid uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  oid bigint NOT NULL REFERENCES lms2.orders(oid) ON DELETE CASCADE,
  auuid uuid REFERENCES lms2.addresses(uuid) ON DELETE SET NULL,
  type smallint NOT NULL DEFAULT 1 CHECK (type IN (1, 2)),
  location_name varchar(150) NOT NULL CHECK (length(btrim(location_name)) > 0),
  note varchar(200),
  lat numeric(9, 6) CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  lng numeric(9, 6) CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180)),
  recorded_by varchar(19) REFERENCES lms2.passwords(uid) ON DELETE SET NULL,
  tdate timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT track_coords_pair_check CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE INDEX IF NOT EXISTS track_oid_tdate_idx
  ON lms2.track (oid, tdate DESC, uuid DESC);

REVOKE ALL ON TABLE lms2.track FROM PUBLIC, anon, authenticated;

COMMIT;
