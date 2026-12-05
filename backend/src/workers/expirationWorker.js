const defaultPool = require("../config/db");

const DEFAULT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_BATCH_SIZE = 50;

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

async function processSingleCandidate(client, candidate) {
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    // Lock journey_seats FIRST to match POST /api/bookings/reserve lock ordering.
    // SKIP LOCKED avoids blocking or deadlocking against API transactions or peer workers.
    const seatResult = await client.query(
      `SELECT id, status, held_by_booking_id
       FROM journey_seats
       WHERE id = $1
       FOR UPDATE SKIP LOCKED`,
      [candidate.journey_seat_id]
    );

    if (seatResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return { expired: false, releasedSeat: false };
    }

    const seat = seatResult.rows[0];

    // Lock the booking SECOND, consistent with bookings.js.
    const bookingResult = await client.query(
      `SELECT id, status, (expires_at IS NOT NULL AND expires_at <= NOW()) AS is_expired
       FROM bookings
       WHERE id = $1
       FOR UPDATE SKIP LOCKED`,
      [candidate.id]
    );

    if (bookingResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return { expired: false, releasedSeat: false };
    }

    const booking = bookingResult.rows[0];

    if (booking.status !== "PENDING" || !booking.is_expired) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return { expired: false, releasedSeat: false };
    }

    await client.query(
      `UPDATE bookings
       SET status = 'EXPIRED'
       WHERE id = $1 AND status = 'PENDING'`,
      [booking.id]
    );

    let releasedSeat = false;
    if (
      seat.status === "HELD" &&
      seat.held_by_booking_id != null &&
      String(seat.held_by_booking_id) === String(booking.id)
    ) {
      const seatUpdateResult = await client.query(
        `UPDATE journey_seats
         SET status = 'AVAILABLE',
             held_by_booking_id = NULL
         WHERE id = $1
           AND status = 'HELD'
           AND held_by_booking_id = $2`,
        [seat.id, booking.id]
      );
      releasedSeat = seatUpdateResult.rowCount > 0;
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return { expired: true, releasedSeat };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          `[ExpirationWorker] Rollback failed for booking ${candidate.id}:`,
          rollbackError.message
        );
        throw rollbackError;
      }
    }

    console.error(
      `[ExpirationWorker] Failed processing booking ${candidate.id}:`,
      error.message
    );
    return { expired: false, releasedSeat: false };
  }
}

async function processExpiredBatch(dbPool, batchSize) {
  const client = await dbPool.connect();
  let releaseError = null;

  try {
    const candidatesResult = await client.query(
      `SELECT id, journey_seat_id
       FROM bookings
       WHERE status = 'PENDING'
         AND expires_at IS NOT NULL
         AND expires_at <= NOW()
       ORDER BY expires_at ASC, id ASC
       LIMIT $1`,
      [batchSize]
    );

    const candidates = candidatesResult.rows;
    let expiredBookings = 0;
    let releasedSeats = 0;

    for (const candidate of candidates) {
      const outcome = await processSingleCandidate(client, candidate);
      if (outcome.expired) {
        expiredBookings += 1;
      }
      if (outcome.releasedSeat) {
        releasedSeats += 1;
      }
    }

    return {
      scanned: candidates.length,
      expiredBookings,
      releasedSeats,
    };
  } catch (error) {
    releaseError = error;
    throw error;
  } finally {
    client.release(releaseError);
  }
}

function createExpirationWorker(options = {}) {
  const dbPool = options.pool || defaultPool;
  const pollIntervalMs = parsePositiveInt(
    options.pollIntervalMs ?? process.env.EXPIRATION_POLL_INTERVAL_MS,
    DEFAULT_POLL_INTERVAL_MS
  );
  const batchSize = parsePositiveInt(
    options.batchSize ?? process.env.EXPIRATION_BATCH_SIZE,
    DEFAULT_BATCH_SIZE
  );

  let timer = null;
  let isStarted = false;
  let isStopped = false;
  let isRunning = false;
  let currentRunPromise = null;

  function runOnce() {
    if (isRunning) {
      return Promise.resolve({
        skipped: true,
        scanned: 0,
        expiredBookings: 0,
        releasedSeats: 0,
      });
    }

    isRunning = true;
    currentRunPromise = processExpiredBatch(dbPool, batchSize)
      .then((stats) => {
        if (stats.expiredBookings > 0 || stats.releasedSeats > 0) {
          console.log(
            `[ExpirationWorker] Processed ${stats.expiredBookings} expired booking(s), released ${stats.releasedSeats} seat(s)`
          );
        }
        return { skipped: false, ...stats };
      })
      .catch((error) => {
        console.error("[ExpirationWorker] Sweep failed:", error.message);
        return {
          skipped: false,
          scanned: 0,
          expiredBookings: 0,
          releasedSeats: 0,
          error,
        };
      })
      .finally(() => {
        isRunning = false;
        currentRunPromise = null;
      });

    return currentRunPromise;
  }

  function scheduleNext() {
    if (isStopped) {
      return;
    }

    timer = setTimeout(async () => {
      timer = null;
      if (isStopped) {
        return;
      }
      await runOnce();
      scheduleNext();
    }, pollIntervalMs);
  }

  function start() {
    if (isStarted) {
      return;
    }

    isStarted = true;
    isStopped = false;
    console.log(
      `[ExpirationWorker] Worker started (intervalMs=${pollIntervalMs}, batchSize=${batchSize})`
    );
    scheduleNext();
  }

  async function stop() {
    if (!isStarted && !currentRunPromise) {
      return;
    }

    isStopped = true;
    isStarted = false;

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (currentRunPromise) {
      await currentRunPromise;
    }

    console.log("[ExpirationWorker] Worker stopped");
  }

  return {
    start,
    stop,
    runOnce,
    getConfig: () => ({ pollIntervalMs, batchSize }),
  };
}

module.exports = {
  createExpirationWorker,
  processExpiredBatch,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_BATCH_SIZE,
};
