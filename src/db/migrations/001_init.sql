CREATE TABLE users (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('organizer', 'participant'))
);

CREATE TABLE sessions (
  token      text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE events (
  id           text PRIMARY KEY,
  organizer_id text NOT NULL REFERENCES users (id),
  name         text NOT NULL,
  starts_at    timestamptz NOT NULL,
  venue        text NOT NULL,
  capacity     integer NOT NULL CHECK (capacity >= 1),
  price_cents  integer NOT NULL CHECK (price_cents > 0),
  published_at timestamptz,
  cancelled_at timestamptz
);

CREATE INDEX events_organizer ON events (organizer_id);

CREATE TABLE tickets (
  id              text PRIMARY KEY,
  code            text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{8}$'),
  event_id        text NOT NULL REFERENCES events (id),
  buyer_user_id   text REFERENCES users (id),
  buyer_email     text NOT NULL,
  price_cents     integer NOT NULL CHECK (price_cents > 0),
  status          text NOT NULL
                  CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  checked_in_at   timestamptz,
  gateway_outcome text NOT NULL CHECK (gateway_outcome IN ('approved', 'declined')),
  gateway_due_at  timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX tickets_event_status ON tickets (event_id, status);
CREATE INDEX tickets_buyer ON tickets (buyer_user_id);
CREATE INDEX tickets_pending_due ON tickets (gateway_due_at) WHERE status = 'pending';
