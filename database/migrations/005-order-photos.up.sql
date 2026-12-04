BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS lms2.order_photos (
  photo_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  oid bigint NOT NULL REFERENCES lms2.orders(oid) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('delivery', 'damage', 'return')),
  storage_path text NOT NULL UNIQUE CHECK (length(btrim(storage_path)) > 0),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  uploaded_by varchar(19) NOT NULL REFERENCES lms2.passwords(uid),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_photos_oid_created_idx
  ON lms2.order_photos (oid, created_at DESC, photo_id DESC);

REVOKE ALL ON TABLE lms2.order_photos FROM PUBLIC, anon, authenticated;

COMMIT;
