
require("dotenv").config();

const app = require("./app");
const pool = require("./config/db");
const { createExpirationWorker } = require("./workers/expirationWorker");

const PORT = process.env.PORT || 4000;
const expirationWorker = createExpirationWorker({ pool });

const server = app.listen(PORT, () => {
  console.log(`RailBook API running on port ${PORT}`);
  expirationWorker.start();
});

let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`Received ${signal}. Shutting down RailBook API...`);

  try {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          return reject(error);
        }
        return resolve();
      });
    });

    await expirationWorker.stop();
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error("Graceful shutdown failed:", error.message);
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});
