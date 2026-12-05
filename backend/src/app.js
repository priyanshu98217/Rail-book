
const express = require("express");
const pool = require("./config/db");
const trainRoutes = require("./routes/trains");
const bookingRoutes = require("./routes/bookings");
const paymentRoutes = require("./routes/payments");
const app = express();
app.use("/api/trains", trainRoutes);
app.use(express.json());
app.use("/api/bookings", bookingRoutes);
app.use("/api/payments", paymentRoutes);
app.get("/", (req, res) => {
  res.json({ message: "Welcome to RailBook API" });
});

app.get("/health/db", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW() AS database_time");

    res.json({
      status: "connected",
      databaseTime: result.rows[0].database_time,
    });
  } catch (error) {
    console.error("Database health check failed:", error.message);
    res.status(500).json({ status: "disconnected" });
  }
});

module.exports = app;
