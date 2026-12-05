const crypto = require("node:crypto");
const express = require("express");
const pool = require("../config/db");

const router = express.Router();

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Temporary server-controlled fixed demo fare until a fare calculation system is implemented.
// Client-supplied amounts are intentionally ignored so callers cannot tamper with pricing.
const DEMO_FIXED_FARE = "500.00";
const DEMO_CURRENCY = "INR";
const SIMULATED_FAILURE_REASON = "Simulated payment gateway failure";

async function findPaymentByIdempotencyKey(client, idempotencyKey) {
  const result = await client.query(
    `SELECT id, booking_id, user_id, amount, currency, status,
            provider_reference, failure_reason, created_at
     FROM payments
     WHERE idempotency_key = $1`,
    [idempotencyKey]
  );

  return result.rows[0] || null;
}

function buildExistingPaymentResponse(res, existingPayment, bookingId, userId) {
  const isSameRequest =
    String(existingPayment.booking_id) === String(bookingId) &&
    String(existingPayment.user_id) === String(userId);

  if (!isSameRequest) {
    return res.status(409).json({
      error: "This idempotency key has already been used for a different payment",
    });
  }

  if (existingPayment.status === "FAILED") {
    return res.status(402).json({
      error: "Payment failed",
      payment: existingPayment,
    });
  }

  if (existingPayment.status === "SUCCEEDED") {
    return res.status(200).json({
      message: "Payment already completed",
      payment: existingPayment,
    });
  }

  return res.status(200).json({
    message: "Payment already recorded",
    payment: existingPayment,
  });
}

router.post("/pay", async (req, res) => {
  const {
    bookingId,
    userId,
    idempotencyKey,
    simulateOutcome = "SUCCESS",
  } = req.body || {};

  if (
    !Number.isSafeInteger(bookingId) || bookingId <= 0 ||
    !Number.isSafeInteger(userId) || userId <= 0 ||
    typeof idempotencyKey !== "string" ||
    !UUID_REGEX.test(idempotencyKey) ||
    typeof simulateOutcome !== "string"
  ) {
    return res.status(400).json({
      error: "Invalid payment details",
    });
  }

  const normalizedOutcome = simulateOutcome.toUpperCase();
  if (normalizedOutcome !== "SUCCESS" && normalizedOutcome !== "FAILURE") {
    return res.status(400).json({
      error: "simulateOutcome must be SUCCESS or FAILURE",
    });
  }

  const normalizedIdempotencyKey = idempotencyKey.toLowerCase();
  const client = await pool.connect();
  let transactionStarted = false;
  let releaseError = null;

  try {
    // 1. Start transaction
    await client.query("BEGIN");
    transactionStarted = true;

    // 2. Payment-specific advisory lock (seed 1 keeps payment keys separate from booking keys)
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 1))",
      [normalizedIdempotencyKey]
    );

    // 3. Check idempotency key before processing the booking
    const existingPayment = await findPaymentByIdempotencyKey(
      client,
      normalizedIdempotencyKey
    );

    if (existingPayment) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return buildExistingPaymentResponse(
        res,
        existingPayment,
        bookingId,
        userId
      );
    }

    // 4. Discover journey_seat_id without locking bookings first
    const bookingLookupResult = await client.query(
      `SELECT id, journey_seat_id
       FROM bookings
       WHERE id = $1`,
      [bookingId]
    );

    if (bookingLookupResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(404).json({
        error: "Booking not found",
      });
    }

    const { journey_seat_id: journeySeatId } = bookingLookupResult.rows[0];

    // 5. Global lock order: journey_seats FIRST, bookings SECOND
    const seatResult = await client.query(
      `SELECT id, status, held_by_booking_id
       FROM journey_seats
       WHERE id = $1
       FOR UPDATE`,
      [journeySeatId]
    );

    if (seatResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(404).json({
        error: "Seat not found",
      });
    }

    const seat = seatResult.rows[0];

    const bookingResult = await client.query(
      `SELECT id, user_id, journey_seat_id, status, expires_at,
              (expires_at IS NOT NULL AND expires_at <= NOW()) AS is_expired
       FROM bookings
       WHERE id = $1
       FOR UPDATE`,
      [bookingId]
    );

    if (bookingResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(404).json({
        error: "Booking not found",
      });
    }

    const booking = bookingResult.rows[0];

    if (String(booking.journey_seat_id) !== String(seat.id)) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Booking seat mismatch",
      });
    }

    // 6. Verify booking ownership
    if (String(booking.user_id) !== String(userId)) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(403).json({
        error: "Booking does not belong to this user",
      });
    }

    // 7. Verify booking status
    if (booking.status === "CONFIRMED") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Booking is already confirmed",
      });
    }

    if (booking.status !== "PENDING") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Booking is not in a payable state",
      });
    }

    // 8. If hold has expired, expire booking, conditionally release seat, commit, and return 409
    if (booking.is_expired) {
      await client.query(
        `UPDATE bookings
         SET status = 'EXPIRED'
         WHERE id = $1 AND status = 'PENDING'`,
        [booking.id]
      );

      if (
        seat.status === "HELD" &&
        seat.held_by_booking_id != null &&
        String(seat.held_by_booking_id) === String(booking.id)
      ) {
        await client.query(
          `UPDATE journey_seats
           SET status = 'AVAILABLE',
               held_by_booking_id = NULL
           WHERE id = $1
             AND status = 'HELD'
             AND held_by_booking_id = $2`,
          [seat.id, booking.id]
        );
      }

      await client.query("COMMIT");
      transactionStarted = false;

      return res.status(409).json({
        error: "Booking hold has expired",
      });
    }

    // 9. Verify seat ownership before processing payment
    if (
      seat.status !== "HELD" ||
      seat.held_by_booking_id == null ||
      String(seat.held_by_booking_id) !== String(booking.id)
    ) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Seat hold is no longer valid for this booking",
      });
    }

    // 10. Simulated FAILURE: record FAILED payment, preserve PENDING booking and HELD seat
    if (normalizedOutcome === "FAILURE") {
      const failedPaymentResult = await client.query(
        `INSERT INTO payments
         (booking_id, user_id, amount, currency, status, failure_reason, idempotency_key)
         VALUES ($1, $2, $3, $4, 'FAILED', $5, $6)
         RETURNING id, booking_id, user_id, amount, currency, status,
                   provider_reference, failure_reason, created_at`,
        [
          booking.id,
          userId,
          DEMO_FIXED_FARE,
          DEMO_CURRENCY,
          SIMULATED_FAILURE_REASON,
          normalizedIdempotencyKey,
        ]
      );

      await client.query("COMMIT");
      transactionStarted = false;

      return res.status(402).json({
        error: "Payment failed",
        payment: failedPaymentResult.rows[0],
      });
    }

    // 11. Simulated SUCCESS: insert SUCCEEDED payment, confirm booking, mark seat BOOKED
    const providerReference = `SIM-${crypto
      .randomUUID()
      .replace(/-/g, "")
      .slice(0, 12)
      .toUpperCase()}`;

    const paymentResult = await client.query(
      `INSERT INTO payments
       (booking_id, user_id, amount, currency, status, provider_reference, idempotency_key)
       VALUES ($1, $2, $3, $4, 'SUCCEEDED', $5, $6)
       RETURNING id, booking_id, user_id, amount, currency, status,
                 provider_reference, failure_reason, created_at`,
      [
        booking.id,
        userId,
        DEMO_FIXED_FARE,
        DEMO_CURRENCY,
        providerReference,
        normalizedIdempotencyKey,
      ]
    );

    const confirmedBookingResult = await client.query(
      `UPDATE bookings
       SET status = 'CONFIRMED'
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id, status, expires_at`,
      [booking.id]
    );

    if (confirmedBookingResult.rowCount !== 1) {
      throw new Error("Booking status transition to CONFIRMED failed");
    }

    const bookedSeatResult = await client.query(
      `UPDATE journey_seats
       SET status = 'BOOKED',
           held_by_booking_id = NULL
       WHERE id = $1
         AND status = 'HELD'
         AND held_by_booking_id = $2`,
      [seat.id, booking.id]
    );

    if (bookedSeatResult.rowCount !== 1) {
      throw new Error("Seat transition to BOOKED failed");
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(201).json({
      message: "Payment succeeded and booking confirmed",
      payment: paymentResult.rows[0],
      booking: confirmedBookingResult.rows[0],
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
        transactionStarted = false;
      } catch (rollbackError) {
        releaseError = rollbackError;
        console.error("Payment rollback failed:", rollbackError.message);
      }
    }

    console.error("Payment processing failed:", error.message);

    if (error.code === "23505" && !releaseError) {
      if (error.constraint === "payments_idempotency_key_key") {
        try {
          const existingPayment = await findPaymentByIdempotencyKey(
            client,
            normalizedIdempotencyKey
          );

          if (existingPayment) {
            return buildExistingPaymentResponse(
              res,
              existingPayment,
              bookingId,
              userId
            );
          }
        } catch (lookupError) {
          releaseError = lookupError;
          console.error("Payment idempotency lookup failed:", lookupError.message);
          return res.status(500).json({
            error: "Unable to process payment",
          });
        }
      }

      return res.status(409).json({
        error: "Booking has already been paid or idempotency key conflict occurred",
      });
    }

    return res.status(500).json({
      error: "Unable to process payment",
    });
  } finally {
    client.release(releaseError);
  }
});

module.exports = router;
