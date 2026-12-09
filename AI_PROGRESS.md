# RailBook — AI Development Progress

**Programme Status:** `ACTIVE` — Ready for **Day 1 of 21**  
**Last Updated:** 2026-12-10 (21-Day Plan Revision Saved)  
**Repository:** `c:\Users\priya\OneDrive\Documents\Rail-book`  
**Current Branch:** `main`  
**Schedule:** Daily at 8:00 PM `Asia/Kolkata` (~2 hours/day, 21 days total, ~42 hours total)  
**Hard Stop Rule:** Stop implementation at the end of **Day 21** after generating `daily-reports/Day-21.md` and `FINAL_ENGINEERING_REPORT.md`.

---

## 1. Current Day Counter

- **Completed:** Session 0 (Initial Read-Only Audit & 21-Day Roadmap Setup)
- **Next Scheduled Session:** **Day 1 of 21** (`daily-reports/Day-01.md`)
- **Days Remaining:** 21

---

## 2. Current State Summary

RailBook currently has a **Node.js (CommonJS) + Express 5 + PostgreSQL (`pg`) backend** implementing core transactional train search, single-seat hold reservation, simulated payment, booking cancellation with simulated refund, and an expired-hold cleanup worker. There is no frontend, no authentication/authorization, no baseline DDL migrations for core tables, no automated test suite, and no API/architecture documentation yet.

### Component Status

| Area | Status | Notes |
| :--- | :--- | :--- |
| Backend Core (`backend/src/`) | Partial (Transactional Core Built) | `app.js`, `server.js`, `config/db.js`, `trains.js`, `bookings.js`, `payments.js`, `expirationWorker.js` |
| Database Migrations (`backend/migrations/`) | Incomplete | Only `001_create_payments_table.sql` and `002_create_refunds_table.sql` exist; core tables (`users`, `trains`, `journeys`, `journey_seats`, `bookings`) lack DDL/seed scripts |
| Booking & Refund Engine | Implemented (Single-seat) | Transactional locking (`journey_seats` → `bookings` → `payments`), advisory locks, idempotency keys, simulated payment/refund |
| Authentication & Authorization | Not Started (Week 2) | `userId` is currently accepted directly in `req.body` |
| Automated Tests | Not Started (Week 1) | `npm test` exits `1` (`"Error: no test specified"`) |
| Frontend (`frontend/`) | Not Started (Week 3, if feasible) | Core backend takes priority |
| Daily Learning Reports (`daily-reports/`) | Not Started | Starts on Day 1 (`daily-reports/Day-01.md`) |
| API Docs, README, Diagrams | Not Started (Week 3) | Tracking docs initialized |

---

## 3. Known Bugs & Gaps Identified in Baseline Audit

1. **Missing Baseline Schema Migrations:** `001` and `002` reference `bookings(id)` and routes query `trains`, `journeys`, `journey_seats`, and `bookings`, but no `000_*.sql` migration or `users` table exists in the repository.
2. **Missing Authentication / Authorization:** `/api/bookings/reserve`, `/api/bookings/cancel`, and `/api/payments/pay` trust `userId` in `req.body` without JWT verification.
3. **Middleware Ordering & Unused `cors` (`backend/src/app.js`):** `cors` is in `package.json` (`^2.8.6`) but not mounted; `express.json()` is mounted after `/api/trains`; no 404 or global error handler exists.
4. **Calendar Date Validation Bug (`backend/src/routes/trains.js`):** `GET /api/trains/search` validates `/^\d{4}-\d{2}-\d{2}$/` only, so invalid calendar dates like `2026-02-30` trigger a PostgreSQL error (`500`) instead of `400`.
5. **Hardcoded Demo Fare (`backend/src/routes/payments.js`):** `DEMO_FIXED_FARE = "500.00"` (`INR`) regardless of train, route, or `seat_class`.
6. **Zero Automated Tests & Missing Read APIs:** No `GET /api/bookings`, PNR lookup, or automated test coverage.

---

## 4. Next Session Tasks (Day 1 of 21 — Week 1: Foundation & Reliability)

1. **Database Engineer:** Author `backend/migrations/000_create_core_tables.sql` (`users`, `trains`, `journeys`, `journey_seats`, `bookings`) matching all columns/types/constraints expected by existing routes, `expirationWorker.js`, `001_*`, and `002_*`; review `001`/`002` for missing user FKs or indexes.
2. **Backend Engineer:** Implement an idempotent database migration runner script (`schema_migrations` tracking table + npm script in `backend/package.json`).
3. **QA Engineer:** Verify migrations apply cleanly (or validate SQL syntax & schema consistency against all queries in `routes/` and `workers/`).
4. **Code Reviewer & Documentation Engineer:** Review Day 1 changes, update `AI_PROGRESS.md`, `PROJECT_ROADMAP.md`, `ENGINEERING_LOG.md`, create `daily-reports/Day-01.md` (all 14 required sections), and commit verified work locally.
