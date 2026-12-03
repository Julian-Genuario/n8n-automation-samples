-- One row per Shopify order. Each step stores its result id, so a re-run only does what is missing.
CREATE SCHEMA IF NOT EXISTS orders;
CREATE TABLE IF NOT EXISTS orders.sync (
  order_id     bigint PRIMARY KEY,           -- Shopify order id: the idempotency key for the webhook
  order_name   text NOT NULL,                -- "#1001"
  webhook_id   text,                         -- X-Shopify-Webhook-Id of the first delivery
  payload      jsonb NOT NULL,
  shipment_id  text,                         -- set once the 3PL accepted the shipment
  invoice_id   text,                         -- set once the accounting system created the invoice
  status       text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'synced', 'parked', 'needs_human')),
  attempts     int  NOT NULL DEFAULT 0,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_parked_idx ON orders.sync (status) WHERE status = 'parked';
