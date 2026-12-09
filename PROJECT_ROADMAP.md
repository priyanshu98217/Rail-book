# RailBook — Revised 3-Week (21-Day) Project Roadmap

**Programme Duration:** Exactly **21 days** (3 weeks)  
**Daily Target:** ~2 hours per session (~42 hours total)  
**Schedule:** Daily at 8:00 PM `Asia/Kolkata`  
**Hard Stop:** Stop implementation at the end of **Day 21** and produce the Final Engineering Completion Report. Do **not** extend beyond 21 days.

---

## Pre-Programme Baseline (Completed)
- **Session 0 (2026-12-09):** Read-only audit of the existing RailBook repository (`backend/src/`, `backend/migrations/`, `backend/package.json`), verification of `node -c` and `npm test` baseline, and creation of initial tracking docs.

---

## Week 1 (Days 1–7): Foundation and Reliability (~14 hours)

**Week Goal:** Reproducible PostgreSQL setup, schema review & improvements, comprehensive automated testing (unit, integration, transactions/locking/concurrency), and critical bug fixes.

- [ ] **Day 1 — Baseline Migrations & Reproducible DB Setup**
  - Author `000_create_core_tables.sql` (`users`, `trains`, `journeys`, `journey_seats`, `bookings`) matching all existing code and `001`/`002` foreign keys.
  - Review `001_create_payments_table.sql` and `002_create_refunds_table.sql` for missing FKs (`user_id`), indexes, and constraints; add additive migration if needed.
  - Implement an idempotent SQL migration runner (`schema_migrations` tracking table + npm script).
- [ ] **Day 2 — Seed Data, Schema Polish & Critical App/Validation Fixes**
  - Create deterministic seed script (`seed.sql` / `npm run seed`) for trains, journeys, seats across classes, and sample users.
  - Fix `backend/src/app.js` middleware ordering (`cors()`, `express.json()` before routes, 404 & centralized error handler).
  - Fix `backend/src/routes/trains.js` calendar date validation bug (reject impossible dates like `2026-02-30` with `400` instead of `500`).
- [ ] **Day 3 — Automated Test Harness & Input Validation Suite**
  - Configure `node --test` (plus `supertest` if installed, or HTTP test helper) in `backend/package.json`.
  - Write unit & API validation tests for `GET /`, `GET /health/db`, `GET /api/trains/search`, `GET /api/trains/:journeyId/seats`, and validation branches on `/reserve`, `/pay`, `/cancel`.
- [ ] **Day 4 — Booking, Payment & Refund Integration Tests**
  - Build isolated test database setup/teardown helpers (never touch production/dev data destructively without test DB isolation).
  - Test full workflows: `reserve -> pay (SUCCESS)` -> `cancel (SUCCESS refund)`, `reserve -> pay (FAILURE)` preserving `PENDING`/`HELD`, `reserve -> cancel` (unpaid), and `cancel (FAILURE refund)`.
- [ ] **Day 5 — Concurrency, Locking & Expiration Worker Tests**
  - Test parallel `/reserve` requests competing for the same seat (expect exactly one `201` and others `409`).
  - Test idempotency key replays (`200`) and mismatched payload conflicts (`409`) across `/reserve`, `/pay`, `/cancel`.
  - Test `expirationWorker.js` (`SKIP LOCKED`, batch sweeping, releasing expired holds) and inline expiry release in `/reserve`, `/pay`, `/cancel`.
- [ ] **Day 6 — Critical Bug Fixes & Edge-Case Hardening**
  - Fix `bookings.js` `/reserve` `23505` error handling to distinguish constraint names (`bookings_idempotency_key_key` vs others).
  - Verify pool error handling, graceful shutdown, and seat/booking invariant edge cases uncovered in Days 3–5.
- [ ] **Day 7 — Week 1 Review, Query Indexing & Milestone Checkpoint**
  - Audit PostgreSQL query plans (`EXPLAIN ANALYZE` on search, seat list, and expiration queries) and add missing indexes (e.g. `bookings(status, expires_at)` partial index).
  - Run full Week 1 test suite and verify all Week 1 deliverables.

---

## Week 2 (Days 8–14): Backend Features and Security (~14 hours)

**Week Goal:** JWT authentication & authorization, validation & error handling, train/seat & booking read APIs, stronger payment/refund flows, API integration tests, and security/DB performance review.

- [ ] **Day 8 — Authentication System (`register`, `login`, `me`)**
  - Implement password hashing (`bcryptjs` or Node `crypto.scrypt` with salt + timing-safe compare), JWT issuance/verification, and `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`.
- [ ] **Day 9 — Route Authorization & Ownership Enforcement**
  - Add auth middleware (`req.user.id`) to `/api/bookings/*` and `/api/payments/*`; stop trusting `req.body.userId` while preserving `403` ownership checks and backward-clean error contracts.
  - Add auth + authorization tests (unauthenticated `401`, cross-user access `403`).
- [ ] **Day 10 — Validation, Security Hardening & Error Handling**
  - Add `helmet`, `express-rate-limit` (stricter limits on `/api/auth/*` and `/api/bookings/reserve`), strict CORS origin configuration via env, and unified error response schema.
- [ ] **Day 11 — Train Search, Seat Availability & Booking Read APIs**
  - Enhance `GET /api/trains/search` with optional `seatClass` filter, pagination, and available seat counts per class.
  - Add `GET /api/trains/:journeyId` summary and `GET /api/bookings` (authenticated user's booking history) + `GET /api/bookings/:id`.
- [ ] **Day 12 — Dynamic Fare Calculation & PNR Lookup**
  - Add `fare` / pricing schema (per journey/class or fare table) so `payments.js` computes authoritative server-side fares instead of hardcoded `500.00`.
  - Generate unique PNR codes on booking and implement `GET /api/bookings/pnr/:pnr`.
- [ ] **Day 13 — Strengthen Payment & Refund Workflows**
  - Add `GET /api/payments/:bookingId` and `GET /api/refunds/:bookingId`.
  - Harden retry behavior after `FAILED` payment/refund, time-aware cancellation/refund calculation rules, and `updated_at` / audit consistency.
- [ ] **Day 14 — Week 2 Integration Tests, Security & Performance Review**
  - Expand API integration tests covering auth, search filters, dynamic fares, PNR, payments, and refunds.
  - Conduct Week 2 security audit and PostgreSQL performance review; checkpoint milestone.

---

## Week 3 (Days 15–21): Integration and Production Readiness (~14 hours)

**Week Goal:** Complete remaining backend capabilities, structured logging, API docs, optional scoped frontend integration, E2E testing, architecture diagrams, README, deployment setup, final review, and final report.

- [ ] **Day 15 — Remaining Core Backend Completion**
  - Complete passenger details / multi-seat reservation (with sorted `journey_seat_id ASC` locking to preserve deadlock freedom) or final domain edge cases prioritized from Week 2.
- [ ] **Day 16 — Structured Logging & Observability**
  - Add structured JSON logging with request correlation IDs, duration/status logging, `/health/live` and `/health/ready` probes, and worker sweep telemetry.
- [ ] **Day 17 — API Documentation**
  - Create OpenAPI 3.0 specification (`docs/openapi.yaml` or JSON) and human-readable `docs/API.md` covering all endpoints, status codes, idempotency headers/keys, and error contracts.
- [ ] **Day 18 — Frontend Integration (Scoped, Backend-First Priority)**
  - Build a clean, minimal web UI (`frontend/` using Vite + React or lightweight HTML/JS) for Search -> Seat Map -> Hold Timer -> Payment -> My Bookings/Cancel, **only if** core backend & tests remain 100% green.
- [ ] **Day 19 — End-to-End (E2E) Testing**
  - Write and run full E2E scenarios (`register -> login -> search -> reserve -> pay -> PNR lookup -> cancel/refund`, plus expiry and failure-retry journeys).
- [ ] **Day 20 — Architecture Diagrams, README & Deployment Prep**
  - Create Mermaid architecture, ER, and concurrency/lock-ordering sequence diagrams (`docs/ARCHITECTURE.md`).
  - Write comprehensive `README.md`, `.env.example`, `Dockerfile` / `docker-compose.yml` (if feasible), and deployment instructions; perform full code review.
- [ ] **Day 21 — Final Verification, Day 21 Report & Programme Stop**
  - Run the complete automated test suite cleanly; verify all 11 final deliverables.
  - Generate `daily-reports/Day-21.md` and `FINAL_ENGINEERING_REPORT.md`.
  - Mark `AI_PROGRESS.md` as `COMPLETED (Day 21 of 21)` and **stop further implementation**.
