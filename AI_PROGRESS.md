# RailBook — AI Development Progress

**Last Updated:** 2026-12-09 (Session 1 — Initial Repository Audit)  
**Repository:** `c:\Users\priya\OneDrive\Documents\Rail-book`  
**Current Branch:** `main` (`61957d0`)

---

## 1. Current State Summary

RailBook currently has a **Node.js (CommonJS) + Express 5 + PostgreSQL (`pg`) backend** implementing core transactional train search, seat hold reservation, simulated payment, booking cancellation with simulated refund, and an expired-hold cleanup worker. There is **no frontend**, **no authentication/authorization**, **no baseline DDL migrations for core tables**, **no automated test suite**, and **no project documentation** yet.

### Component Status

| Area | Status | Notes |
| :--- | :--- | :--- |
| Backend Core (`backend/src/`) | Partial (Transactional Core Built) | `app.js`, `server.js`, `config/db.js`, `trains.js`, `bookings.js`, `payments.js`, `expirationWorker.js` |
| Database Migrations (`backend/migrations/`) | Incomplete | Only `001_create_payments_table.sql` and `002_create_refunds_table.sql` exist; baseline tables (`users`, `trains`, `journeys`, `journey_seats`, `bookings`) lack repo DDL/seed scripts |
| Booking & Refund Engine | Implemented (Single-seat) | Transactional locking, idempotency keys, advisory locks, simulated payment/refund success & failure |
| Authentication & Authorization | Not Started | `userId` is currently trusted directly from `req.body` |
| Frontend (`frontend/`) | Not Started | No UI directory exists |
| Automated Tests | Not Started | `npm test` fails with placeholder `"Error: no test specified"` |
| Documentation | Initialized (Session 1) | `AI_PROGRESS.md`, `PROJECT_ROADMAP.md`, `ENGINEERING_LOG.md` created; `README.md` and API docs pending |

---

## 2. Observed Baseline Verification Results

- **Environment:** Node.js `v24.11.1`, npm `11.6.2`, Git `2.55.0.windows.4`
- **`npm test` (in `backend/`):** Exited `1` (`"Error: no test specified"`).
- **Working Tree:** Untracked `backend/rate limiter.code-workspace` (references unrelated external directories; flagged for cleanup/ignore).

---

## 3. Known Bugs, Gaps & Risks Found in Session 1 Audit

1. **Missing Baseline Schema Migrations:** `payments` and `refunds` reference `bookings(id)`, and routes query `trains`, `journeys`, `journey_seats`, and `bookings`, but no `000_*.sql` migration or `users` table exists in the repository.
2. **Missing Authentication / Authorization (Critical Security Gap):** `/api/bookings/reserve`, `/api/bookings/cancel`, and `/api/payments/pay` accept `userId` in `req.body` without JWT/session verification.
3. **Unused `cors` & Middleware Ordering (`backend/src/app.js`):** `cors` is declared in `backend/package.json` (`^2.8.6`) but not mounted; `express.json()` is mounted after `/api/trains`; no `helmet`, rate limiting, 404 handler, or global error handler exists.
4. **Calendar Date Validation Bug (`backend/src/routes/trains.js`):** `GET /api/trains/search` checks `/^\d{4}-\d{2}-\d{2}$/` regex, so invalid calendar dates like `2026-02-30` pass validation and trigger a PostgreSQL error (`500`) instead of `400`.
5. **Hardcoded Demo Fare (`backend/src/routes/payments.js`):** `DEMO_FIXED_FARE = "500.00"` (`INR`) regardless of train, route, or `seat_class`.
6. **Single-Seat Only & Missing Read APIs:** No `GET /api/bookings/:id` / PNR lookup / user booking history, no multi-passenger booking, and no waitlist/RAC state machine yet.
7. **Zero Automated Tests:** No unit tests, integration tests, or concurrency tests exist to guard the locking and idempotency invariants.

---

## 4. Next Session Tasks (Session 2)

Assigned priorities for the next scheduled engineering session (~60 min budget):
1. **Database Engineer + QA Engineer:** Reconstruct and verify the baseline PostgreSQL schema migration (`000_create_core_tables.sql`) + seed script (`seed.sql`) matching all columns/constraints used by `trains.js`, `bookings.js`, `payments.js`, `expirationWorker.js`, `001_*`, and `002_*`, plus a migration runner script.
2. **QA Engineer:** Set up Node's built-in test runner (`node --test`) or Vitest/Jest + `supertest` in `backend/package.json`, and write unit/API validation tests for existing routes (`GET /`, `GET /api/trains/search`, input validation on `/reserve`, `/pay`, `/cancel`).
3. **Backend Engineer:** Fix the `trains.js` calendar date validation (`400` on impossible dates like `2026-02-30`), mount `cors()` and `express.json()` cleanly at the top of `app.js`, and add a centralized error + 404 JSON handler without altering existing booking/payment/cancel semantics.
4. **Code Reviewer + Documentation Engineer:** Review Session 2 changes, run tests, commit locally, and update `AI_PROGRESS.md` and `ENGINEERING_LOG.md`.
