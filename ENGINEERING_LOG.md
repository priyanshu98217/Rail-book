# RailBook — Engineering Log

Daily log of architectural audits, design decisions, trade-offs, implementation work, and verified test outcomes.

---

## Session 1 — 2026-12-09 (Initial Read-Only Audit & Programme Setup)

### Participants / Roles
- **Project Manager & Code Reviewer:** Repository audit, gap analysis, roadmap prioritization.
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

### Architectural Strengths & Decisions Already in Codebase (Interview Notes)
1. **Consistent Global Lock Ordering (`journey_seats` → `bookings` → `payments`):**
   - `/reserve`, `/pay`, `/cancel`, and `expirationWorker` all lock `journey_seats` first and `bookings` second (and `/cancel` locks `payments` third).
   - **Why this matters:** Prevents circular wait deadlocks when concurrent transactions touch the same booking and seat.
   - **Critical future invariant:** When multi-seat booking is added later, `journey_seats` rows MUST be locked in sorted `id ASC` order.
2. **Idempotency via Advisory Locks + Partial Unique Constraints:**
   - Endpoints serialize concurrent retries sharing an `idempotencyKey` with `pg_advisory_xact_lock(hashtextextended($1, <seed>))` using distinct namespace seeds (`0` = reserve, `1` = pay, `2` = cancel/refund) AND back it up with `UNIQUE` constraints (`23505` fallback) and partial unique indexes (`idx_payments_one_succeeded_per_booking`, `idx_refunds_one_active_per_payment`).
   - **Trade-off:** Advisory locks serialize only requests with the *same* key without holding table-wide locks, while partial unique indexes enforce at-most-one succeeded payment / active refund even under bugs or manual queries.
3. **Non-Blocking Background Expiration (`FOR UPDATE SKIP LOCKED`):**
   - `expirationWorker.js` sweeps expired `PENDING` holds using `FOR UPDATE SKIP LOCKED`, so background sweeps never block or deadlock live checkout transactions, and `/reserve` + `/pay` + `/cancel` also lazily check `expires_at <= NOW()` inline.
4. **Server-Side Fare Authority:**
   - `payments.js` intentionally ignores client-supplied amounts and uses `DEMO_FIXED_FARE` (`500.00 INR`) until a real fare service is built.

### Gaps & Bugs Identified
- **Database:** Missing baseline migrations for `users`, `trains`, `journeys`, `journey_seats`, and `bookings`; no migration runner.
- **Security:** No authentication; `userId` is trusted from `req.body`; `cors` installed but unused in `app.js`; no rate limiting or `helmet`.
- **Validation Bug:** `trains.js` accepts invalid calendar dates like `2026-02-30` and fails with `500` from PostgreSQL instead of `400`.
- **Testing:** `npm test` exits `1` (`no test specified`); zero automated tests exist.
- **Product Scope:** No read endpoints (`GET /api/bookings`, PNR lookup), no multi-seat/passenger support, no dynamic fare/class/RAC/waitlist, no frontend.

### Checks Executed
- `git status` & `git log -n 10 --oneline` — clean except untracked `backend/rate limiter.code-workspace`; 2 commits on `main`.
- `node -c` syntax check across all 7 files in `backend/src/` — passed (exit code `0`).
- `npm test` in `backend/` — exited `1` (`"Error: no test specified"`), confirming no test suite is configured yet.

### Artifacts Created
- `AI_PROGRESS.md`
- `PROJECT_ROADMAP.md`
- `ENGINEERING_LOG.md`
