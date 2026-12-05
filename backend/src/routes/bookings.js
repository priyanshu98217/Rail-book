const crypto = require("node:crypto");
const express = require("express");
const pool = require("../config/db");

const router = express.Router();

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIMULATED_REFUND_FAILURE_REASON = "Simulated refund gateway failure";

function buildExistingBookingResponse(res, existingBooking, userId, journeySeatId) {
  const isSameRequest =
    String(existingBooking.user_id) === String(userId) &&
    String(existingBooking.journey_seat_id) === String(journeySeatId);

  if (!isSameRequest) {
    return res.status(409).json({
      error: "This idempotency key has already been used for a different booking",
    });
  }

  return res.status(200).json({
    message: "Booking already exists",
    booking: {
      id: existingBooking.id,
      status: existingBooking.status,
      expires_at: existingBooking.expires_at,
    },
  });
}

async function findBookingByIdempotencyKey(client, idempotencyKey) {
  const result = await client.query(
    `SELECT id, user_id, journey_seat_id, status, expires_at
     FROM bookings
     WHERE idempotency_key = $1`,
    [idempotencyKey]
  );

  return result.rows[0] || null;
}

async function releaseExpiredHoldIfEligible(client, seat) {
  if (seat.status !== "HELD" || seat.held_by_booking_id == null) {
    return false;
  }

  const heldBookingResult = await client.query(
    `SELECT id, status, (expires_at IS NOT NULL AND expires_at <= NOW()) AS is_expired
     FROM bookings
     WHERE id = $1
     FOR UPDATE`,
    [seat.held_by_booking_id]
  );

  const heldBooking = heldBookingResult.rows[0];
  if (
    !heldBooking ||
    heldBooking.status !== "PENDING" ||
    !heldBooking.is_expired
  ) {
    return false;
  }

  await client.query(
    `UPDATE bookings
     SET status = 'EXPIRED'
     WHERE id = $1 AND status = 'PENDING'`,
    [heldBooking.id]
  );

  await client.query(
    `UPDATE journey_seats
     SET status = 'AVAILABLE',
         held_by_booking_id = NULL
     WHERE id = $1`,
    [seat.id]
  );

  return true;
}

router.post("/reserve", async (req, res) => {
  const { userId, journeySeatId, idempotencyKey } = req.body || {};

  // Validate request data including UUID format before querying PostgreSQL
  if (
    !Number.isSafeInteger(userId) || userId <= 0 ||
    !Number.isSafeInteger(journeySeatId) || journeySeatId <= 0 ||
    typeof idempotencyKey !== "string" ||
    !UUID_REGEX.test(idempotencyKey)
  ) {
    return res.status(400).json({
      error: "Invalid booking details",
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

    // 2. Serialize concurrent requests sharing the same idempotency key
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [normalizedIdempotencyKey]
    );

    // 3. Check idempotency key before checking or locking the seat
    const existingBooking = await findBookingByIdempotencyKey(
      client,
      normalizedIdempotencyKey
    );

    if (existingBooking) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return buildExistingBookingResponse(
        res,
        existingBooking,
        userId,
        journeySeatId
      );
    }

    // 4. Lock the requested seat
    const seatResult = await client.query(
      `SELECT id, status, held_by_booking_id
       FROM journey_seats
       WHERE id = $1
       FOR UPDATE`,
      [journeySeatId]
    );

    // 5. Check whether seat exists
    if (seatResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(404).json({
        error: "Seat not found",
      });
    }

    const seat = seatResult.rows[0];

    // 6. Release expired PENDING hold while holding the seat row lock
    const releasedExpiredHold = await releaseExpiredHoldIfEligible(client, seat);
    if (releasedExpiredHold) {
      seat.status = "AVAILABLE";
      seat.held_by_booking_id = null;
    }

    // 7. Check seat availability
    if (seat.status !== "AVAILABLE") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Seat is not available",
      });
    }

    // 8. Create booking
    const bookingResult = await client.query(
      `INSERT INTO bookings
       (user_id, journey_seat_id, status, idempotency_key, expires_at)
       VALUES ($1, $2, 'PENDING', $3, NOW() + INTERVAL '15 minutes')
       RETURNING id, status, expires_at`,
      [userId, journeySeatId, normalizedIdempotencyKey]
    );

    const booking = bookingResult.rows[0];

    // 9. Mark seat as HELD by this booking
    await client.query(
      `UPDATE journey_seats
       SET status = 'HELD',
           held_by_booking_id = $1
       WHERE id = $2`,
      [booking.id, journeySeatId]
    );

    // 10. Commit transaction
    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(201).json({
      message: "Seat held successfully",
      booking,
    });

  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        releaseError = rollbackError;
        console.error("Rollback failed:", rollbackError.message);
      }
    }

    console.error("Booking failed:", error.message);

    if (error.code === "23505" && !releaseError) {
      try {
        const existingBooking = await findBookingByIdempotencyKey(
          client,
          normalizedIdempotencyKey
        );

        if (existingBooking) {
          return buildExistingBookingResponse(
            res,
            existingBooking,
            userId,
            journeySeatId
          );
        }
      } catch (lookupError) {
        console.error("Idempotency lookup failed:", lookupError.message);
      }

      return res.status(409).json({
        error: "This idempotency key has already been used",
      });
    }

    return res.status(500).json({
      error: "Unable to reserve seat",
    });

  } finally {
    client.release(releaseError);
  }
});

async function findBookingByCancellationIdempotencyKey(client, idempotencyKey) {
  const result = await client.query(
    `SELECT id, user_id, journey_seat_id, status, expires_at
     FROM bookings
     WHERE cancellation_idempotency_key = $1`,
    [idempotencyKey]
  );

  return result.rows[0] || null;
}

async function findRefundByIdempotencyKey(client, idempotencyKey) {
  const result = await client.query(
    `SELECT r.id, r.booking_id, r.payment_id, r.user_id, r.amount, r.currency,
            r.status, r.provider_reference, r.failure_reason,
            b.status AS booking_status, b.expires_at AS booking_expires_at
     FROM refunds r
     JOIN bookings b ON b.id = r.booking_id
     WHERE r.idempotency_key = $1`,
    [idempotencyKey]
  );

  return result.rows[0] || null;
}

function buildExistingCancellationResponse(res, existingBooking, bookingId, userId) {
  const isSameRequest =
    String(existingBooking.id) === String(bookingId) &&
    String(existingBooking.user_id) === String(userId);

  if (!isSameRequest) {
    return res.status(409).json({
      error: "This idempotency key has already been used for a different cancellation",
    });
  }

  return res.status(200).json({
    message: "Booking already cancelled",
    booking: {
      id: existingBooking.id,
      status: existingBooking.status,
      expires_at: existingBooking.expires_at,
    },
    refund: null,
  });
}

function buildExistingRefundResponse(res, existingRefund, bookingId, userId) {
  const isSameRequest =
    String(existingRefund.booking_id) === String(bookingId) &&
    String(existingRefund.user_id) === String(userId);

  if (!isSameRequest) {
    return res.status(409).json({
      error: "This idempotency key has already been used for a different cancellation",
    });
  }

  const bookingPayload = {
    id: existingRefund.booking_id,
    status: existingRefund.booking_status,
    expires_at: existingRefund.booking_expires_at,
  };

  if (existingRefund.status === "FAILED") {
    return res.status(402).json({
      error: "Refund failed",
      booking: bookingPayload,
      refund: {
        id: existingRefund.id,
        payment_id: existingRefund.payment_id,
        amount: existingRefund.amount,
        currency: existingRefund.currency,
        status: existingRefund.status,
        provider_reference: existingRefund.provider_reference,
        failure_reason: existingRefund.failure_reason,
      },
    });
  }

  return res.status(200).json({
    message: "Booking already cancelled",
    booking: bookingPayload,
    refund: {
      id: existingRefund.id,
      payment_id: existingRefund.payment_id,
      amount: existingRefund.amount,
      currency: existingRefund.currency,
      status: existingRefund.status,
      provider_reference: existingRefund.provider_reference,
    },
  });
}

router.post("/cancel", async (req, res) => {
  const {
    bookingId,
    userId,
    idempotencyKey,
    simulateOutcome = "SUCCESS",
  } = req.body || {};

  // 1. Validate all inputs before acquiring a database client
  if (
    !Number.isSafeInteger(bookingId) || bookingId <= 0 ||
    !Number.isSafeInteger(userId) || userId <= 0 ||
    typeof idempotencyKey !== "string" ||
    !UUID_REGEX.test(idempotencyKey) ||
    typeof simulateOutcome !== "string"
  ) {
    return res.status(400).json({
      error: "Invalid cancellation details",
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
    // 2. Start transaction
    await client.query("BEGIN");
    transactionStarted = true;

    // 3. Cancellation-specific advisory lock (seed 2 separates cancel keys from reserve=0 and pay=1)
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 2))",
      [normalizedIdempotencyKey]
    );

    // 4. Check cancellation/refund idempotency before acquiring seat or booking row locks
    const existingRefund = await findRefundByIdempotencyKey(
      client,
      normalizedIdempotencyKey
    );

    if (existingRefund) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return buildExistingRefundResponse(
        res,
        existingRefund,
        bookingId,
        userId
      );
    }

    const existingCancelled = await findBookingByCancellationIdempotencyKey(
      client,
      normalizedIdempotencyKey
    );

    if (existingCancelled) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return buildExistingCancellationResponse(
        res,
        existingCancelled,
        bookingId,
        userId
      );
    }

    // 5. Discover the booking's journey_seat_id without locking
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

    // 6. Global lock order: journey_seats FOR UPDATE first, then bookings FOR UPDATE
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

    // 7. Verify booking ownership after locking
    if (String(booking.user_id) !== String(userId)) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(403).json({
        error: "Booking does not belong to this user",
      });
    }

    // 8. Reject already terminal bookings
    if (booking.status === "CANCELLED") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Booking is already cancelled",
      });
    }

    if (booking.status === "EXPIRED") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Expired booking cannot be cancelled",
      });
    }

    // 9. Handle CONFIRMED booking cancellation with simulated refund
    if (booking.status === "CONFIRMED") {
      if (seat.status !== "BOOKED" || seat.held_by_booking_id != null) {
        await client.query("ROLLBACK");
        transactionStarted = false;

        return res.status(409).json({
          error: "Seat is not in a booked state for this booking",
        });
      }

      // Lock successful payment THIRD (global order: journey_seats -> bookings -> payments)
      const paymentResult = await client.query(
        `SELECT id, booking_id, user_id, amount, currency, status
         FROM payments
         WHERE booking_id = $1 AND status = 'SUCCEEDED'
         FOR UPDATE`,
        [booking.id]
      );

      const payment = paymentResult.rows[0];
      if (
        paymentResult.rows.length !== 1 ||
        !payment ||
        String(payment.booking_id) !== String(booking.id) ||
        String(payment.user_id) !== String(booking.user_id) ||
        payment.status !== "SUCCEEDED" ||
        !(Number(payment.amount) > 0)
      ) {
        await client.query("ROLLBACK");
        transactionStarted = false;
        console.error(
          `Integrity error: CONFIRMED booking ${booking.id} lacks a valid SUCCEEDED payment`
        );

        return res.status(500).json({
          error: "Unable to cancel booking",
        });
      }

      if (normalizedOutcome === "FAILURE") {
        const failedRefundResult = await client.query(
          `INSERT INTO refunds
           (booking_id, payment_id, user_id, amount, currency, status,
            provider_reference, failure_reason, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, 'FAILED', NULL, $6, $7)
           RETURNING id, payment_id, amount, currency, status,
                     provider_reference, failure_reason`,
          [
            booking.id,
            payment.id,
            booking.user_id,
            payment.amount,
            payment.currency,
            SIMULATED_REFUND_FAILURE_REASON,
            normalizedIdempotencyKey,
          ]
        );

        await client.query("COMMIT");
        transactionStarted = false;

        return res.status(402).json({
          error: "Refund failed",
          booking: {
            id: booking.id,
            status: booking.status,
            expires_at: booking.expires_at,
          },
          refund: failedRefundResult.rows[0],
        });
      }

      const providerReference = `REF-${crypto
        .randomUUID()
        .replace(/-/g, "")
        .slice(0, 12)
        .toUpperCase()}`;

      const refundResult = await client.query(
        `INSERT INTO refunds
         (booking_id, payment_id, user_id, amount, currency, status,
          provider_reference, failure_reason, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, NULL, $7)
         RETURNING id, payment_id, amount, currency, status, provider_reference`,
        [
          booking.id,
          payment.id,
          booking.user_id,
          payment.amount,
          payment.currency,
          providerReference,
          normalizedIdempotencyKey,
        ]
      );

      const cancelledBookingResult = await client.query(
        `UPDATE bookings
         SET status = 'CANCELLED',
             cancellation_idempotency_key = $2
         WHERE id = $1 AND status = 'CONFIRMED'
         RETURNING id, status, expires_at`,
        [booking.id, normalizedIdempotencyKey]
      );

      if (cancelledBookingResult.rowCount !== 1) {
        throw new Error("Confirmed booking transition to CANCELLED failed");
      }

      const releasedSeatResult = await client.query(
        `UPDATE journey_seats
         SET status = 'AVAILABLE',
             held_by_booking_id = NULL
         WHERE id = $1
           AND status = 'BOOKED'
           AND held_by_booking_id IS NULL`,
        [seat.id]
      );

      if (releasedSeatResult.rowCount !== 1) {
        throw new Error("Booked seat transition to AVAILABLE failed");
      }

      await client.query("COMMIT");
      transactionStarted = false;

      return res.status(200).json({
        message: "Booking cancelled and refund completed",
        booking: cancelledBookingResult.rows[0],
        refund: refundResult.rows[0],
      });
    }

    if (booking.status !== "PENDING") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Booking is not in a cancellable state",
      });
    }

    // 10. Check expiry using PostgreSQL time; mark expired holds EXPIRED, never CANCELLED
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

    // 11. Verify seat hold ownership, cancel PENDING booking, and release seat atomically
    if (
      seat.status !== "HELD" ||
      seat.held_by_booking_id == null ||
      String(seat.held_by_booking_id) !== String(booking.id)
    ) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(409).json({
        error: "Seat hold is not valid for this booking",
      });
    }

    const cancelledBookingResult = await client.query(
      `UPDATE bookings
       SET status = 'CANCELLED',
           cancellation_idempotency_key = $2
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id, status, expires_at`,
      [booking.id, normalizedIdempotencyKey]
    );

    if (cancelledBookingResult.rowCount !== 1) {
      throw new Error("Booking status transition to CANCELLED failed");
    }

    const releasedSeatResult = await client.query(
      `UPDATE journey_seats
       SET status = 'AVAILABLE',
           held_by_booking_id = NULL
       WHERE id = $1
         AND status = 'HELD'
         AND held_by_booking_id = $2`,
      [seat.id, booking.id]
    );

    if (releasedSeatResult.rowCount !== 1) {
      throw new Error("Seat transition to AVAILABLE failed");
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(200).json({
      message: "Booking cancelled successfully",
      booking: cancelledBookingResult.rows[0],
      refund: null,
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
        transactionStarted = false;
      } catch (rollbackError) {
        releaseError = rollbackError;
        console.error("Cancellation rollback failed:", rollbackError.message);
      }
    }

    console.error("Booking cancellation failed:", error.message);

    if (error.code === "23505" && !releaseError) {
      if (error.constraint === "refunds_idempotency_key_key") {
        try {
          const existingRefund = await findRefundByIdempotencyKey(
            client,
            normalizedIdempotencyKey
          );

          if (existingRefund) {
            return buildExistingRefundResponse(
              res,
              existingRefund,
              bookingId,
              userId
            );
          }
        } catch (lookupError) {
          releaseError = lookupError;
          console.error("Refund idempotency lookup failed:", lookupError.message);
          return res.status(500).json({
            error: "Unable to cancel booking",
          });
        }
      }

      if (error.constraint === "bookings_cancellation_idempotency_key_key") {
        try {
          const existingCancelled = await findBookingByCancellationIdempotencyKey(
            client,
            normalizedIdempotencyKey
          );

          if (existingCancelled) {
            return buildExistingCancellationResponse(
              res,
              existingCancelled,
              bookingId,
              userId
            );
          }
        } catch (lookupError) {
          releaseError = lookupError;
          console.error("Cancellation idempotency lookup failed:", lookupError.message);
          return res.status(500).json({
            error: "Unable to cancel booking",
          });
        }
      }

      if (error.constraint === "idx_refunds_one_active_per_payment") {
        return res.status(409).json({
          error: "A refund has already been initiated or completed for this payment",
        });
      }

      return res.status(409).json({
        error: "This idempotency key has already been used",
      });
    }

    return res.status(500).json({
      error: "Unable to cancel booking",
    });
  } finally {
    client.release(releaseError);
  }
});

module.exports = router;