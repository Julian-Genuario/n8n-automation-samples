-- Lead intake schema (Postgres 13+).
CREATE SCHEMA IF NOT EXISTS leads;

-- Idempotency: the same email on the same day is processed once.
CREATE TABLE IF NOT EXISTS leads.seen (
  email      text NOT NULL,
  day        date NOT NULL DEFAULT current_date,
  first_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, day)
);

-- Dead-letter queue: leads the CRM rejected after every retry.
-- Nothing is dropped; the replay workflow picks these up.
CREATE TABLE IF NOT EXISTS leads.dead_letter (
  id          bigserial PRIMARY KEY,
  email       text NOT NULL,
  payload     jsonb NOT NULL,
  last_error  text,
  attempts    int  NOT NULL DEFAULT 1,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','replayed','gave_up')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
