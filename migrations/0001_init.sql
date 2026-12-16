-- SGTK bokning: grundschema. Belopp lagras i öre, tider i millisekunder (epoch).
-- Bokade tider lagras som lokal svensk tid: datum (YYYY-MM-DD) + starttimme.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,          -- alltid gemener
  name          TEXT,
  phone         TEXT,
  birth_year    INTEGER,
  google_sub    TEXT UNIQUE,
  source        TEXT NOT NULL DEFAULT 'signup', -- signup | import | admin
  notes         TEXT,
  last_login_at INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,                  -- SHA-256 av cookie-token
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE login_tokens (
  id         TEXT PRIMARY KEY,                  -- SHA-256 av token i mejllänken
  email      TEXT NOT NULL,
  next       TEXT,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX login_tokens_email ON login_tokens(email, created_at);

CREATE TABLE admins (
  email      TEXT PRIMARY KEY,
  added_by   TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE memberships (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year       INTEGER NOT NULL,
  status     TEXT NOT NULL,                     -- active | cancelled
  free_hours INTEGER NOT NULL,
  amount     INTEGER NOT NULL DEFAULT 0,        -- betalt belopp i öre
  source     TEXT NOT NULL,                     -- stripe | manual | import | mock
  payment_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, year)
);
CREATE INDEX memberships_year ON memberships(year, status);

CREATE TABLE bookings (
  id              TEXT PRIMARY KEY,
  user_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind            TEXT NOT NULL DEFAULT 'booking', -- booking | block
  status          TEXT NOT NULL,                   -- pending | confirmed | cancelled | expired
  youth           INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0,      -- att betala, öre
  free_hours_used INTEGER NOT NULL DEFAULT 0,
  note            TEXT,                            -- t.ex. "Träning" för blockeringar
  payment_id      TEXT,
  hold_expires_at INTEGER,                         -- för pending: när reservationen släpps
  created_by      TEXT,
  cancelled_by    TEXT,
  cancelled_at    INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX bookings_user ON bookings(user_id, created_at);
CREATE INDEX bookings_status ON bookings(status, hold_expires_at);

CREATE TABLE booking_slots (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  court      INTEGER NOT NULL,
  date       TEXT NOT NULL,
  hour       INTEGER NOT NULL,
  price      INTEGER NOT NULL DEFAULT 0,          -- öre
  free       INTEGER NOT NULL DEFAULT 0,          -- 1 = medlemmens fria timme
  active     INTEGER NOT NULL DEFAULT 1           -- 0 när bokningen avbokats/släppts
);
-- Garanterar att en bana/timme aldrig kan dubbelbokas.
CREATE UNIQUE INDEX booking_slots_taken ON booking_slots(court, date, hour) WHERE active = 1;
CREATE INDEX booking_slots_booking ON booking_slots(booking_id);
CREATE INDEX booking_slots_date ON booking_slots(date);

CREATE TABLE payments (
  id               TEXT PRIMARY KEY,
  user_id          TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind             TEXT NOT NULL,                 -- booking | membership
  ref_id           TEXT,                          -- boknings-id eller medlemsår
  amount           INTEGER NOT NULL,              -- öre
  provider         TEXT NOT NULL,                 -- stripe | mock
  provider_ref     TEXT,                          -- Stripe Checkout Session
  provider_payment TEXT,                          -- Stripe PaymentIntent
  method           TEXT,                          -- card | swish | ...
  status           TEXT NOT NULL,                 -- pending | paid | failed | expired | cancelled | refunded
  refunded_amount  INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  paid_at          INTEGER,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX payments_provider_ref ON payments(provider_ref);
CREATE INDEX payments_user ON payments(user_id, created_at);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT,
  action     TEXT NOT NULL,
  details    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX audit_log_created ON audit_log(created_at);
