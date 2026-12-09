# RailBook — Project Roadmap

**Vision:** Transform RailBook into a production-quality, interview-defensible IRCTC-inspired railway reservation platform with strong transactional correctness, security, automated testing, observability, and a full-stack web UI.

---

## Milestone 1: Foundation, Reproducible Database & Test Harness (Sessions 2–3)
**Goal:** Make the repository self-contained, testable, and safe to evolve without regressions.
- [ ] Baseline PostgreSQL schema migration (`users`, `trains`, `journeys`, `journey_seats`, `bookings`) + idempotent migration runner (`schema_migrations` table) + realistic seed data.
- [ ] Fix `app.js` middleware ordering (`cors`, `express.json()`, 404 & error handler) and `trains.js` calendar date validation.
- [ ] Establish automated test suite (`node --test` / `supertest`):
  - Unit & validation tests for all existing endpoints.
  - Integration & concurrency tests (parallel `/reserve` race on same seat, idempotent retries on `/reserve`, `/pay`, `/cancel`, expired-hold reclamation, deadlock-free lock ordering).
- [ ] Add `README.md` with local setup, architecture diagram, and API quickstart.

## Milestone 2: Authentication, Authorization & Security Hardening (Sessions 4–5)
**Goal:** Eliminate `userId` body spoofing and enforce production-grade API security.
- [ ] User registration (`POST /api/auth/register`), login (`POST /api/auth/login`), and profile (`GET /api/auth/me`) with `bcrypt`/`argon2` password hashing and JWT access tokens (plus refresh token rotation or secure session strategy).
- [ ] Auth middleware deriving `req.user.id` from verified token; replace client-supplied `userId` in `/bookings/*` and `/payments/*` while preserving ownership checks (`403` on mismatch).
- [ ] Security middleware: `helmet`, `express-rate-limit` (stricter limits on auth and booking endpoints), strict CORS origins via env config, and parameterized query audit.
- [ ] Security audit documentation & auth integration tests.

## Milestone 3: Core IRCTC Domain Completeness (Sessions 6–9)
**Goal:** Move from single-seat demo booking to realistic railway reservation workflows.
- [ ] **Read APIs:** `GET /api/bookings` (user history with pagination/filters), `GET /api/bookings/:id` & PNR status lookup (`GET /api/bookings/pnr/:pnr`), `GET /api/trains/:journeyId` (train/class availability summary).
- [ ] **Dynamic Fare Engine:** Fare calculation based on route distance, train type, and `seat_class` (e.g., `SL`, `3A`, `2A`, `1A`), replacing `DEMO_FIXED_FARE`.
- [ ] **Multi-Seat / Multi-Passenger Bookings & PNR:** Support booking 1–6 passengers under one PNR; **strictly sort `journey_seat_id`s ascending before `FOR UPDATE`** to guarantee deadlock freedom.
- [ ] **Cancellation Rules & Partial Refunds:** Time-based cancellation fee schedule and partial/seat-level cancellation support.
- [ ] **RAC / Waitlist Queue (Design + Implementation):** Deterministic promotion worker/transaction when confirmed seats are cancelled.

## Milestone 4: Frontend Web Application (Sessions 10–13)
**Goal:** Build a clean, responsive React/TypeScript (or Next.js/Vite) frontend integrated with the backend.
- [ ] Project scaffolding (`frontend/`), routing, auth context, and API client with automatic idempotency-key generation (UUID v4 per booking/payment/cancel attempt).
- [ ] Train search page (origin, destination, date, class availability).
- [ ] Interactive seat map / coach layout & passenger details form with live 15-minute hold countdown timer.
- [ ] Simulated payment checkout (success & failure testing UI) and booking confirmation / PNR ticket view.
- [ ] "My Bookings" dashboard with cancellation & refund status tracking.

## Milestone 5: Observability, Performance & Portfolio Polish (Sessions 14+)
**Goal:** Make the system production-ready and interview-ready.
- [ ] Structured logging (`pino` + request correlation IDs), readiness/liveness probes, and worker health metrics.
- [ ] PostgreSQL query indexing & `EXPLAIN ANALYZE` review + connection pool tuning.
- [ ] Docker Compose (`app`, `postgres`, `frontend`) for one-command local startup.
- [ ] Comprehensive Architecture Decision Records (ADRs), OpenAPI/Swagger spec, and interview walkthrough guide.
