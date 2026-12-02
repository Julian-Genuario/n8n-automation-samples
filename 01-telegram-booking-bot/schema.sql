-- Booking bot schema (Postgres 13+). Run once before activating the workflow.
-- The exclusion constraint is what makes double bookings impossible, even when
-- two people confirm the same slot in the same millisecond.

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- lets "resource WITH =" live inside a GiST index
CREATE SCHEMA IF NOT EXISTS booking;

-- One row per Telegram chat: where the user is in the conversation.
CREATE TABLE IF NOT EXISTS booking.sessions (
  chat_id      bigint PRIMARY KEY,
  name         text,
  email        text,
  state        text NOT NULL DEFAULT 'new',   -- new | awaiting_email | awaiting_slot | booked
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Telegram re-delivers a webhook if it does not get a fast 200.
-- update_id is unique per bot, so we claim it once and ignore repeats.
CREATE TABLE IF NOT EXISTS booking.processed_updates (
  update_id    bigint PRIMARY KEY,
  received_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS booking.bookings (
  id           bigserial PRIMARY KEY,
  chat_id      bigint NOT NULL,
  email        text   NOT NULL,
  resource     text   NOT NULL DEFAULT 'room-1',   -- chair, room, staff member...
  slot         tsrange NOT NULL,                     -- business-local time
  status       text   NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  -- Overlapping confirmed bookings on the same resource are rejected by the database.
  -- Cancelled rows are outside the WHERE clause, so they never block a slot.
  CONSTRAINT no_double_booking
    EXCLUDE USING gist (resource WITH =, slot WITH &&) WHERE (status = 'confirmed')
);

-- If HubSpot is down after all retries, the booking still succeeds and the
-- contact sync is parked here for a later replay.
CREATE TABLE IF NOT EXISTS booking.crm_outbox (
  id           bigserial PRIMARY KEY,
  email        text NOT NULL,
  payload      jsonb NOT NULL,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  synced_at    timestamptz
);
