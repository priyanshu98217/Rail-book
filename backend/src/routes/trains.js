
const express = require("express");
const pool = require("../config/db");

const router = express.Router();

router.get("/search", async (req, res) => {
  try {
    const { source, destination, date } = req.query;

    // Validate required query parameters
    if (!source || !destination || !date) {
      return res.status(400).json({
        error: "source, destination, and date are required",
      });
    }

    // Validate YYYY-MM-DD format
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({
        error: "date must use YYYY-MM-DD format",
      });
    }

    const query = `
      SELECT
        j.id AS journey_id,
        t.train_number,
        t.train_name,
        t.source,
        t.destination,
        j.journey_date,
        j.departure_time,
        j.arrival_time
      FROM journeys j
      JOIN trains t ON t.id = j.train_id
      WHERE LOWER(t.source) = LOWER($1)
        AND LOWER(t.destination) = LOWER($2)
        AND j.journey_date = $3::date
      ORDER BY j.departure_time;
    `;

    const result = await pool.query(query, [
      source.trim(),
      destination.trim(),
      date,
    ]);

    return res.json({
      count: result.rows.length,
      trains: result.rows,
    });
  } catch (error) {
    console.error("Train search failed:", error.message);

    return res.status(500).json({
      error: "Unable to search trains",
    });
  }
});

router.get("/:journeyId/seats", async (req, res) => {
  try {
    const journeyId = Number(req.params.journeyId);

    if (!Number.isSafeInteger(journeyId) || journeyId <= 0) {
      return res.status(400).json({
        error: "Invalid journey ID",
      });
    }

    const result = await pool.query(
      `SELECT id, seat_number, seat_class, status
       FROM journey_seats
       WHERE journey_id = $1
       ORDER BY seat_number`,
      [journeyId]
    );

    res.json({
      journeyId,
      count: result.rows.length,
      seats: result.rows,
    });
  } catch (error) {
    console.error("Seat search failed:", error.message);
    res.status(500).json({ error: "Unable to fetch seats" });
  }
});


module.exports = router;
