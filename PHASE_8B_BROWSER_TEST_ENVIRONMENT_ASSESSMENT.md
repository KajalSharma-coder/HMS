# Phase 8B Browser Test Environment Assessment

**Date:** 2026-11-20  
**Status:** Assessment only. No services were started, no fixtures were created, and no browser persistence tests were run. Phase 8B remains **INCOMPLETE**; Phase 8C is **NOT STARTED**.

## Existing configuration

### Frontend

- `frontend/package.json` provides `npm.cmd run dev` (`vite`) and numerous Playwright browser scripts.
- `frontend/vite.config.js` binds Vite to port `5173` and proxies `/api` to `http://localhost:5000`.
- `frontend/src/services/api.js` uses `VITE_API_URL` when provided, otherwise `/api/v1`; requests include credentials so the staff session cookie can be used.
- Vite reads its environment from frontend env files/process environment. No frontend env file was inspected for secrets.

### Backend and database

- `backend/package.json` provides `npm.cmd start` (`node src/server.js`), `npm.cmd run dev`, and the guarded test scripts.
- `backend/src/server.js` loads `backend/.env`, requires a JWT secret, connects to MongoDB, starts notification/reminder interval workers, and listens on `PORT` (default `5000`). The regular server is unsuitable for this assessment’s requested no-worker startup until a separately approved method exists.
- `backend/src/config/db.js` connects using `MONGODB_URI`; it does not itself restrict the URI to the isolated database.
- `backend/test/guard.js` requires exactly `127.0.0.1:27018`, database `careflow_hms_phase7_test`, replica set `hmsP7`, no credentials, and confirms the replica set through MongoDB `hello`. It guards the test runner, not the normal server startup.
- `backend/.env.example` describes the default development database at port `27017`; it is not the isolated test URI. No secret values were read or included in this report.
- The previously run guarded backend suite passed 71/71 with test notification/payment modes. Its integration tests start ephemeral in-process API servers and use synthetic fixtures.

### Authentication and fixtures

- Backend authentication is an HttpOnly cookie named by `COOKIE_NAME` (default `hms_token`). `POST /api/v1/auth/login` performs normal password verification; `GET /auth/me` resolves the cookie to an active user.
- Existing integration tests create synthetic hospitals/users and sign short-lived test JWT cookies using the local test process. Their cleanup is generally scoped to fixture hospital/user IDs, although cleanup implementations differ among test files.
- There is no dedicated browser authentication fixture or browser storage state for the isolated backend. Existing mocks fake `/auth/me` responses and do not represent a real session.
- `FRONTEND_URL` defaults to `http://localhost:5173`; CORS allows that configured origin with credentials.

### Browser scripts and cleanup

- Existing browser scripts use Playwright and install `page.route`/`context.route` handlers matching `**/api/v1/**`. These return deterministic JSON fixtures, including synthetic auth users. That is appropriate for visual/accessibility UI checks but cannot demonstrate database persistence.
- Backend integration test files create and remove synthetic records directly or through API calls. They are not exposed as a reusable browser fixture, and test cleanup is not a global database reset.
- No browser script currently records an allowlisted live API origin, test DB identity, or scoped browser-created record IDs across create/reload/update/cleanup.

## Minimum proposed architecture

Existing capabilities are the Vite proxy, cookie-based login, guarded local replica identity check, ephemeral API test-server patterns, and fixture-scoped backend cleanup. The following additions are proposed only; none have been made:

1. Add a **test-only backend launcher/guard** that refuses to start unless `MONGODB_URI` matches the exact isolated host/database/replica set, `RAZORPAY_MODE=test`, and `NOTIFICATION_DELIVERY_MODE=mock`. It should start the existing Express app without starting either notification/reminder interval worker. This avoids the current normal server’s worker startup and enforces the same database identity at server launch.
2. Add a **dedicated synthetic browser admin fixture** in the isolated DB, with a unique hospital and user created through test setup. Store only the generated login identity needed by the browser test process; sign in through the real `/auth/login` page and retain the resulting HttpOnly cookie in a Playwright context. Do not bypass role checks or create a production-like shared account.
3. Add a **live-browser persistence runner** that makes no `/api/v1` route mocks, asserts every API request’s origin is the expected local backend, and fails closed if requests go elsewhere. It should verify the backend health/identity guard before opening the UI and record request method, path, status, and request correlation without logging cookies, credentials, patient data, or environment values.
4. Create uniquely named, synthetic workflow records only through rendered UI actions. Record the returned IDs from the real API response (without logging sensitive fields), verify list/detail after reload, update and reload, perform supported status/cancel/archive action, reload to verify final state, then clean up by those exact IDs in `finally` cleanup. Cleanup must verify ownership by the fixture hospital and refuse bulk deletion.
5. Implement per-workflow coverage gradually. Existing routes and test capability differ, so unsupported operations should be NOT APPLICABLE and routes/pages without a safe fixture should remain NOT VERIFIED. Never imply 18/18 from a small representative subset.

The database guard is currently only in `backend/test/guard.js`. Reusing or extracting it for a no-worker launcher is the main safety-related code change. The browser auth fixture and live browser runner would be additional test-only files. A generic reusable cleanup utility should accept explicit recorded IDs and verify hospital ownership; it should never delete by a broad prefix or clear collections.

## Proposed commands after separate approval

These commands are a plan, not executed. Exact environment values should be loaded from a dedicated local test environment without printing them; do not reuse an unreviewed `backend/.env` database setting.

1. Start the no-worker guarded test backend from `backend` with the exact approved isolated URI and safe modes, using the proposed launcher (not `npm start`). Bind only to `127.0.0.1` on a dedicated test port such as `5100`.
2. Start Vite from `frontend` with `VITE_API_URL=http://127.0.0.1:5100/api/v1` and a test-specific `FRONTEND_URL`/allowed origin set to the actual local Vite origin. Vite remains on `127.0.0.1:5173`.
3. Run the new live browser test command, initially for one low-risk CRUD workflow, then expand only after the evidence and cleanup path pass review.
4. Stop only the two test server processes started by that test session and confirm the ports are closed. Do not terminate unrelated processes by name or clear browser profiles globally.

Exact package script names and final CLI syntax should be established when implementation is separately approved; no new command has been added yet.

## Proof that requests reach the isolated backend

Before test interaction, the guarded launcher should report only a non-secret confirmation of the fixed host/database/replica set, equivalent to the existing guard message. The live runner should additionally:

- assert `VITE_API_URL` is the local test backend origin and reject all non-loopback API origins;
- make a real browser request to `/api/v1/health` and require success;
- record API requests through Playwright observation without fulfilling/intercepting them;
- require the backend to expose a test-only identity response or signed test-run marker tied to the already verified Mongo connection (proposal requires review; no API contract change to production routes);
- after create/update, query the same record through the rendered list/detail UI after hard reload, and optionally use a test-only readback utility scoped to exact record ID and fixture hospital as supporting evidence;
- capture screenshot pairs with route, viewport, synthetic public identifier, reload stage, and test run ID, omitting tokens and sensitive personal fields.

The health endpoint alone does not prove which DB is connected; the launcher’s successful guarded Mongo `hello` check plus its process-local verified identity is needed. No browser API mock should match the API origin during these tests.

## Risks and safeguards

- **Wrong database URI:** ordinary backend startup has no environment allowlist. Use a guarded no-worker launcher that validates host, DB name, replica set, and replica `hello` before opening the listener; fail closed.
- **Notification/payment side effects:** enforce mock notification and test payment modes in the launcher, avoid test-notification UI actions, OTP requests, payment checkout and provider webhooks.
- **Workers:** normal `server.js` starts background workers. Proposed launcher should use the existing Express app without worker timers.
- **Authentication/RBAC:** use a synthetic fixture user and normal UI login. Do not bypass auth middleware, permissions or tenant scope.
- **Test-data cleanup:** track IDs as they are created; verify each record’s fixture hospital before removing; use exact-ID cleanup in `finally`; preserve an artifact of cleanup outcomes. No reset, broad delete, or migration.
- **PII and secrets:** use `example.test` email, reserved synthetic names and non-routable/safe contact data where validators permit; redact cookies, passwords, OTPs, authorization headers, full API bodies, and environment values from logs/screenshots.
- **Port/process safety:** choose dedicated loopback ports and stop only process IDs created by the test command.
- **Coverage scope:** backend suites do not establish browser reload behavior. Each workflow needs a genuine page and real persisted record; unsupported or unprepared workflows remain NOT VERIFIED.

## Rollback approach

The assessment made no implementation changes. If the proposed harness is later approved, keep it in test-only files and scripts. Rollback would remove only those newly added test files/scripts and fixture artifacts after confirming their paths; do not revert unrelated work or delete any database. Runtime rollback is stopping only the recorded test server process IDs. Synthetic records should be removed by their recorded IDs, with an audit of any cleanup failure; never reset the test database.

## Approval prerequisites

Before implementation or execution, separately approve:

- adding the guarded no-worker isolated backend launcher and test-only database identity check;
- adding the synthetic browser-auth fixture and ID-scoped cleanup helper;
- adding a real Playwright persistence runner and evidence artifact format;
- starting the guarded backend and frontend on loopback test ports;
- running an initial end-to-end browser persistence workflow against `careflow_hms_phase7_test`.

No backend business logic, API contract, database model, authentication/RBAC or tenant-isolation behavior is proposed for change. No production/Neon access, migrations, resets, deployment, real notification/OTP, or Phase 8C work is included.
