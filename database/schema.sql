-- App-only schema: not exposed through the public Supabase Data API.
CREATE SCHEMA IF NOT EXISTS lms;
REVOKE ALL ON SCHEMA lms FROM PUBLIC;
CREATE TABLE IF NOT EXISTS lms.users (
  uid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uname varchar(20) NOT NULL,
  fname varchar(50) NOT NULL,
  lname varchar(50) NOT NULL,
  email varchar(100) NOT NULL,
  phone varchar(18) NOT NULL,
  location varchar(240),
  permission_role smallint NOT NULL DEFAULT 1 CHECK (permission_role IN (1,2,3)),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON lms.users (lower(email));
-- UName doubles as the user-chosen login name. Keep the existing varchar(20) type.
CREATE UNIQUE INDEX IF NOT EXISTS users_uname_lower_unique ON lms.users (lower(uname));
CREATE TABLE IF NOT EXISTS lms.passwords (
  uid bigint PRIMARY KEY REFERENCES lms.users(uid) ON DELETE CASCADE,
  password_hash text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lms.addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uid bigint NOT NULL REFERENCES lms.users(uid) ON DELETE CASCADE,
  address_en varchar(240) NOT NULL,
  receiver_name varchar(100) NOT NULL,
  tel varchar(18) NOT NULL,
  postal_code varchar(20),
  type smallint NOT NULL DEFAULT 1 CHECK (type IN (1,2))
);
CREATE INDEX IF NOT EXISTS addresses_uid_idx ON lms.addresses(uid);
CREATE TABLE IF NOT EXISTS lms.sessions (
  token_hash text PRIMARY KEY,
  uid bigint NOT NULL REFERENCES lms.users(uid) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON lms.sessions(expires_at);
