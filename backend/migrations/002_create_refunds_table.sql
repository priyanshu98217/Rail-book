BEGIN;

CREATE TABLE IF NOT EXISTS refunds (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES bookings(id),
  payment_id BIGINT NOT NULL REFERENCES payments(id),
  user_id BIGINT NOT NULL,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(3) NOT NULL DEFAULT 'INR',
  status VARCHAR(20) NOT NULL CHECK (status IN ('INITIATED', 'COMPLETED', 'FAILED')),
  idempotency_key UUID NOT NULL UNIQUE,
  provider_reference VARCHAR(100),
  failure_reason VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_refunds_one_active_per_payment
  ON refunds (payment_id)
  WHERE status IN ('INITIATED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_refunds_booking_id
  ON refunds (booking_id);

CREATE INDEX IF NOT EXISTS idx_refunds_payment_id
  ON refunds (payment_id);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS cancellation_idempotency_key UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bookings_cancellation_idempotency_key_key'
      AND conrelid = 'public.bookings'::regclass
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_cancellation_idempotency_key_key
      UNIQUE (cancellation_idempotency_key);
  END IF;
END $$;

COMMIT;
