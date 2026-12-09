# RailBook — Engineering Log

Daily log of architectural audits, design decisions, trade-offs, implementation work, and verified test outcomes.

---

## Session 0 — 2026-12-09 / 2026-12-10 (Initial Audit & 21-Day Plan Revision)

### Participants / Roles
- **Project Manager & Code Reviewer:** Repository audit, gap analysis, and 21-day (~42-hour) execution plan alignment.
- **Database / Security / QA / Documentation Audit:** Inspected all migrations, routes, workers, and config.

### Repository Inventory Inspected
- `.gitignore`
- `backend/package.json` (Express `5.3.0`, `pg` `8.23.1`, `dotenv` `18.0.9`, `cors` `2.8.6`, `nodemon` `3.1.14`)
- `backend/src/server.js`, `backend/src/app.js`, `backend/src/config/db.js`
- `backend/src/routes/trains.js` (`GET /api/trains/search`, `GET /api/trains/:journeyId/seats`)
- `backend/src/routes/bookings.js` (`POST /api/bookings/reserve`, `POST /api/bookings/cancel`)
- `backend/src/routes/payments.js` (`POST /api/payments/pay`)
- `backend/src/workers/expirationWorker.js`
- `backend/migrations/001_create_payments_table.sql`, `backend/migrations/002_create_refunds_table.sql`
- Untracked file noted: `backend/rate limiter.code-workspace` (personal workspace file, left untouched)

### Architectural Strengths & Decisions Already in Codebase
1. **Consistent Global Lock Ordering (`journey_seats` → `bookings` → `payments`):**
   - `/reserve`, `/pay`, `/cancel`, and `expirationWorker` all lock `journey_seats` first and `bookings` second (and `/cancel` locks `payments` third), preventing circular-wait deadlocks.
2. **Idempotency via Advisory Locks + Partial Unique Constraints:**
   - Endpoints serialize concurrent retries sharing an `idempotencyKey` via `pg_advisory_xact_lock(hashtextextended($1, <seed>))` (`0` = reserve, `1` = pay, `2` = cancel/refund) backed by `UNIQUE` constraints and partial unique indexes (`idx_payments_one_succeeded_per_booking`, `idx_refunds_one_active_per_payment`).
3. **Non-Blocking Background Expiration (`FOR UPDATE SKIP LOCKED`):**
   - `expirationWorker.js` sweeps expired `PENDING` holds using `FOR UPDATE SKIP LOCKED` so background sweeps do not block live checkout transactions, paired with lazy inline expiry checks in `/reserve`, `/pay`, and `/cancel`.
4. **Server-Side Fare Authority:**
   - `payments.js` ignores client-supplied amounts and uses `DEMO_FIXED_FARE` (`500.00 INR`) until dynamic fare calculation is added in Week 2.

### Plan Revision (2026-12-10)
- Updated programme from open-ended multi-week schedule to an **exact 21-day (3-week), ~2 hours/day (~42 hours total)** execution plan:
  - **Week 1 (Days 1–7):** Foundation and Reliability (reproducible DB, migrations, schema review, automated testing, transaction/locking/concurrency tests, critical bug fixes).
  - **Week 2 (Days 8–14):** Backend Features and Security (JWT auth, validation/error handling, train search & availability, strengthened payment/refund flows, API integration tests, security & DB performance review).
  - **Week 3 (Days 15–21):** Integration and Production Readiness (remaining backend features, optional frontend if feasible, API docs, structured logging, E2E tests, architecture diagrams, README, final code review, deployment prep, and final report).
- Added mandatory daily learning report requirement (`daily-reports/Day-XX.md` with 14 structured sections) and strict Day 21 stop condition.
- No implementation started yet per instruction ("Do not begin the next implementation session until the revised roadmap is saved").

### Checks Executed
- `git status` & `git log -n 10 --oneline` — clean except untracked `backend/rate limiter.code-workspace`.
- `node -c` syntax check across all 7 files in `backend/src/` — passed (exit code `0`).
- `npm test` in `backend/` — exited `1` (`"Error: no test specified"`), confirming no test suite is configured yet.
- `git branch --show-current; git diff --stat; npm --version` — branch `main`, npm `11.6.2`.
