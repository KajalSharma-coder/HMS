# Phase 8B Patient Browser Preflight Remediation Plan

**Status:** Source inspection only. No files other than this report were changed. No services were started, no MongoDB connection was made, no fixture or record was created, and no Playwright test was run. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Findings

### Frontend API resolution

- `frontend/src/services/api.js` sets Axios `baseURL` to `import.meta.env.VITE_API_URL || '/api/v1'`.
- `frontend/vite.config.js` proxies relative `/api` requests to `http://localhost:5000` unconditionally.
- `frontend/package.json` runs Vite with `npm.cmd run dev`; no test-specific Vite mode or script exists.
- Therefore an absent/empty `VITE_API_URL` silently sends browser API requests through Vite to port 5000. The test runner separately defaults `PHASE8B_API_ORIGIN` to port 5100; these defaults do not enforce that the frontend uses the same backend.
- Vite injects `VITE_*` variables into the browser bundle from its process environment and frontend env files. The API client’s relative fallback still permits accidental port-5000 use if the variable is missing.

### Environment loading and working directories

- `backend/src/server.js`, `backend/test/browser-server.js`, and `backend/test/browser-fixture.js` each call `require('dotenv').config()` with no explicit path. dotenv therefore searches `.env` relative to the process current working directory, not relative to the source file.
- The guarded backend launcher must run with current directory `backend` to load `backend/.env`. It then validates `NODE_ENV=test`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, JWT secret length, and the exact isolated Mongo URI before binding loopback port 5100.
- The frontend runner imports `backend/test/browser-fixture.js` inside the frontend Node process. If run from `frontend`, that fixture’s `dotenv.config()` searches `frontend/.env`, not `backend/.env`. `frontend/.env` exists, but it is ignored by Git and was not read; its values are unknown here. The runner also checks the three test-mode variables in its own process before fixture creation.
- `frontend/vite.config.js` uses Vite’s normal env loading for the frontend process. An env file at `frontend/.env` or `frontend/.env.local` takes precedence according to Vite mode rules, while shell environment values are also available. No env-file contents were read, printed, or copied.
- The backend test guard in `backend/test/guard.js` verifies the exact configured test DB and Mongo `hello`; the standalone browser launcher has a matching exact target check. The normal development server does not enforce that target and starts notification/reminder workers, so it must not be used for this run.

## Why the current plan is not deterministic

The backend command’s `dotenv` lookup depends on running from `backend`. The browser runner’s fixture import performs another dotenv lookup using the runner’s current working directory. Starting Vite from `frontend` means the two processes may load different `.env` files. An inherited shell environment can make them consistent, but the existing workflow does not verify or require all values to be explicitly inherited. Separately, `VITE_API_URL` is not asserted by the runner; matching the runner’s API-origin variable does not prove the app bundle used that origin.

The frontend can therefore fall back to the `/api/v1` relative path and proxy to port 5000 while the runner health-checks port 5100. The request listener currently records a mismatch only for API paths observed on the page; it does not prove the initial Vite app configuration before login, and asynchronous listener assertions are not a reliable fail-closed mechanism.

## Proposed minimal remediation

No implementation is made by this assessment. After approval, make only test-infrastructure changes:

1. `frontend/vite.config.js`: add an opt-in `phase8b` mode that requires `VITE_API_URL` to equal the expected loopback API origin and rejects missing, non-loopback, non-HTTP, or port-5000 values. In that mode, remove/disable the `/api` proxy so a missing explicit base URL cannot silently fall back to port 5000. Preserve existing default development behavior outside that mode.
2. `frontend/src/services/api.js`: in the `phase8b` build mode, fail immediately if `VITE_API_URL` is absent or not the approved `http://127.0.0.1:5100/api/v1`; keep the current fallback for ordinary development. This is test configuration enforcement, not an API contract change.
3. `frontend/browser/patient-directory-persistence.mjs`: before importing/creating the fixture, assert test modes, exact API URL, exact frontend/backend origins, no redirects, and successful guarded backend health. Add a browser init script that observes the actual compiled API base (or verify a known configured non-mocked endpoint from the app) and make destination mismatches collected and asserted synchronously after navigation/actions. Keep all route mocks absent.
4. `backend/test/browser-fixture.js`: change dotenv loading to an explicit repository `backend/.env` path only if preserving local convenience is required, or preferably require all approved values to be inherited and load no env file in the fixture. The safer test runner option is explicit environment inheritance, avoiding accidental `frontend/.env` configuration.
5. `backend/test/browser-server.js`: retain the exact local allowlist and replica `hello` check. Optionally reject any URI query options beyond the expected replicaSet (excluding only documented harmless options) to reduce unknown target parameters. Do not change normal server startup.

The current launcher starts `app` directly and has no intervals or worker imports. `RAZORPAY_MODE=test` and `NOTIFICATION_DELIVERY_MODE=mock` are already required before listen. These controls should remain mandatory.

## Deterministic launch sequence after approval

Use explicit process environment variables so cwd and dotenv cannot select different values. Populate the Mongo URI and JWT secret from a separately approved isolated test env source without echoing values. Do not use the production env file. The exact isolated URI shape is:

`mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7`

PowerShell outline (commands are proposed, not run):

1. **Backend shell, cwd `backend`:** set process variables `NODE_ENV=test`, the exact `MONGODB_URI` above, `PORT=5100`, `FRONTEND_URL=http://127.0.0.1:5173`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, and `JWT_SECRET` from an approved local test secret source; then run `node test/browser-server.js`. The launcher verifies the target and binds only `127.0.0.1:5100` without worker/scheduler startup.
2. **Frontend shell, cwd `frontend`:** set `VITE_API_URL=http://127.0.0.1:5100/api/v1`; run `npm.cmd run dev -- --mode phase8b --host 127.0.0.1 --port 5173 --strictPort`. The proposed phase8b Vite guard rejects missing or unexpected API destinations and strictPort prevents fallback to a different frontend port.
3. **Runner shell, cwd `frontend`:** inherit `NODE_ENV=test`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, exact `MONGODB_URI`, `JWT_SECRET`, `VITE_API_URL`, `PHASE8B_FRONTEND_ORIGIN=http://127.0.0.1:5173`, and `PHASE8B_API_ORIGIN=http://127.0.0.1:5100/api/v1`; run `npm.cmd run test:patient-persistence`.

The run must stop before fixture creation unless all runtime values are explicit and validated. Do not place secrets on command lines or print environment objects. A dedicated ignored local test env file or secret prompt can supply the secret, but the choice requires implementation approval. Never source `backend/.env.production.example`, production configuration, Neon credentials, or an unreviewed default database URI.

## Fail-closed checks required before browser actions

- Backend server independently validates exact host, DB, replica set, no credentials, successful Mongo `hello`, test node mode, safe payment/notification modes, valid local JWT secret, and loopback bind.
- Frontend phase8b config requires the exact API origin/base URL and has no `/api` proxy fallback.
- Runner verifies configured frontend and API origins are loopback, exact expected ports/path, and disallows redirects; health service identity is required.
- Browser API request/response observation must reject any request whose origin differs from the expected backend. The test must register no `page.route`, `context.route`, service-worker mock, or Playwright route fulfillment. Disable service workers for the browser context and fail if one controls the page.
- The browser must use the real sign-in form and verify successful `POST /auth/login` and `GET /auth/me` against the guarded API before opening Patients.
- Missing config, port occupied, health mismatch, unexpected origin, auth failure, redirect, or runner assertion failure prevents patient creation. On a failure after patient creation, retain the exact-ID record and write failure/retention evidence; do not attempt permanent deletion.

## Production and Neon rejection

The backend launcher has a positive allowlist for one literal loopback host/database/replica-set identity and verifies `hello`; it rejects any URI outside that identity, including cloud/Neon hosts and databases. Keep this exact allowlist. The Vite test mode and runner should positively allow only `127.0.0.1` frontend/backend endpoints on the designated ports and fail on any other host. Do not rely solely on substring checks for “neon” or “production”; reject all unknown targets.

## Implementation update

The approved configuration corrections are implemented. In `frontend/vite.config.js`, `--mode phase8b` requires `VITE_API_URL=http://127.0.0.1:5100/api/v1`, sets strict port 5173, and omits the `/api` proxy. Other modes retain the existing port and `localhost:5000` proxy behavior. `frontend/src/services/api.js` rejects a missing or different API base in phase8b mode; it exposes the effective configured base as `window.__HMS_API_BASE_URL__` for the rendered-page preflight.

`backend/test/browser-server.js` and `backend/test/browser-fixture.js` no longer call dotenv implicitly. Each process must inherit explicit configuration. The launcher retains its exact `127.0.0.1:27018` / `careflow_hms_phase7_test` / `hmsP7` allowlist and verifies Mongo `hello`; it rejects credentials and unexpected URI options. It requires test mode, payment test mode, mock notifications, and a valid local JWT secret before binding only to loopback port 5100. The existing production/development server was not changed.

`frontend/browser/patient-directory-persistence.mjs` requires the exact loopback frontend/backend origins, verifies the live health response, checks the rendered frontend’s effective API base before fixture creation/login, blocks service workers, installs no API route mocks, and records unexpected API destinations for assertion. These are implemented safeguards; their runtime behavior has **NOT BEEN VERIFIED**.

Static checks: syntax checks passed for all changed JavaScript/MJS source files and `frontend/package.json` parsed successfully. Git diff whitespace verification was attempted in the implementation pass but the shell reported that the workspace is not recognized as a Git worktree; no pass is claimed for `git diff --check`. No services, database, fixtures, or browser tests were run. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.
