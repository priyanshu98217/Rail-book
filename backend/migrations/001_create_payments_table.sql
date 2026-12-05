CREATE TABLE IF NOT EXISTS payments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES bookings(id),
  user_id BIGINT NOT NULL,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(3) NOT NULL DEFAULT 'INR',
  status VARCHAR(20) NOT NULL CHECK (status IN ('INITIATED', 'SUCCEEDED', 'FAILED')),
  idempotency_key UUID NOT NULL UNIQUE,
  provider_reference VARCHAR(100),
  failure_reason VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_one_succeeded_per_booking
  ON payments (booking_id)
  WHERE status = 'SUCCEEDED';

CREATE INDEX IF NOT EXISTS idx_payments_booking_id
  ON payments (booking_id);
