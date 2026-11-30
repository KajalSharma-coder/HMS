# Phase 8B Patient Directory Browser Test Implementation

**Implementation status:** Patient Directory Playwright workflow implemented; runtime status **NOT RUN**. No services were started, no MongoDB connection was made, and no records were created. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Preflight configuration safeguards

- `frontend/vite.config.js`: opt-in `--mode phase8b` requires `VITE_API_URL=http://127.0.0.1:5100/api/v1`, enforces port 5173, and disables the `/api` proxy fallback. Normal mode retains the existing `localhost:5000` proxy.
- `frontend/src/services/api.js`: no relative API fallback in phase8b mode; fails closed on missing/mismatched API base and exposes the effective base as `window.__HMS_API_BASE_URL__` for page inspection.
- `backend/test/browser-server.js`: requires explicitly inherited configuration (no cwd-dependent dotenv), retains exact Mongo host/database/replica allowlist and `hello` verification, rejects credentials and extra URI options, requires test payment/mock notification modes, binds loopback, and starts no workers.
- `backend/test/browser-fixture.js`: no implicit dotenv loading; requires explicit inherited test flags, Mongo URI, and JWT secret before fixture creation.
- `frontend/browser/patient-directory-persistence.mjs`: requires exact loopback frontend/backend targets, checks effective API base from the rendered page before fixture creation, blocks service workers, contains no API route mocks, and observes request destinations.

Runtime connection and effective browser routing remain **NOT RUN / NOT VERIFIED**. No secrets or environment values are recorded.

## Files changed

- `frontend/browser/patient-directory-persistence.mjs` — new real-browser workflow using the synthetic fixture, actual login form, patient directory controls, real backend responses, reload assertions, screenshots and JSON evidence.
- `frontend/package.json` — adds `test:patient-persistence` script.
- `backend/test/browser-fixture.js` — preserves exact patient Mongo ID plus fixture hospital ownership and performs exact scoped re-read before reporting retained synthetic records.

## Implemented UI workflow

The runner implements normal sign-in with the fixture account, opens Patients, creates a uniquely named patient, reads the patient public ID and Mongo ID from the real `POST /patients` response, verifies the rendered row, opens the profile dialog, and checks the synthetic name/mobile. It then reloads and checks the row, edits the full name, verifies the row, reloads and checks the updated name, deactivates using the confirmation dialog, reloads, filters to inactive records, and verifies the updated name and inactive status.

The workflow does not invent permanent deletion. The actual Patient Directory exposes deactivate/activate only. Runtime assertions are implemented but have not been executed; therefore this is not a browser persistence PASS.

## Persistence, target and evidence safeguards

- It performs a real `/health` request before browser interaction and requires the expected service identity.
- It accepts only loopback HTTP frontend/backend origins and checks every observed `/api/v1/` browser request against the configured backend origin.
- It does not register any Playwright `route`, `fulfill`, or API mock handler.
- Credentials are used only to fill the sign-in form and are not written into evidence. Request evidence records methods and paths/statuses, not headers or bodies.
- It captures screenshots for create/list, detail, after-create reload, update, after-update reload, deactivate, and after-deactivate reload. Structured JSON is written alongside those screenshots at runtime under `frontend/test-results/phase8b-patient-persistence/`.
- It registers the exact Mongo `_id` returned by create in the fixture ledger and associates it with the known fixture hospital.

## Cleanup limitations

The fixture cleanup re-reads a patient by the exact tracked `_id` and exact fixture hospital. It never issues a patient delete. It reports `retained_inactive_orphan_review` and leaves the inactive patient, fixture user and hospital intact because there is no permanent-delete UI/API and preserving audit/history/relationships is safer. The exact fixture cleanup outcome is included in the JSON evidence. Cleanup only runs if a fixture identity exists; errors propagate from the test `finally` path and are not suppressed.

The parent hospital and user retention can accumulate isolated synthetic fixtures across approved runs. They must be reviewed and handled manually; no broad cleanup is provided. If creation fails before an ID is returned, no patient is registered or deleted.

## Static checks and runtime status

| Check | Result |
|---|---|
| `node --check frontend/browser/patient-directory-persistence.mjs` | PASS — syntax only |
| `node --check backend/test/browser-fixture.js` | PASS — syntax only |
| `node --check backend/test/browser-server.js` | PASS — syntax only |
| `node --check frontend/src/services/api.js` | PASS — syntax only |
| `node --check frontend/vite.config.js` | PASS — syntax only |
| Parse `frontend/package.json` as JSON | PASS |
| Parse `backend/package.json` as JSON | PASS |
| `git diff --check` | NOT VERIFIED — shell reports workspace is not a Git worktree |
| Playwright/browser workflow | **NOT RUN** |
| Backend/frontend service startup | **NOT RUN** |
| MongoDB connection or fixture creation | **NOT RUN** |

No runtime behavior is verified. There are no generated screenshots or evidence artifacts yet; the paths above are output destinations for a future approved run.

## Known limitations

- Only Patient Directory is covered; other workflows are out of scope.
- The runner currently asserts English UI labels and uses a fixed synthetic mobile number. It has not been validated against a live page, so selector, translation, modal timing, or browser behavior issues may require follow-up after approval.
- In the test runner, fixture initialization connects through `verifyTarget`; the no-worker server independently verifies its target. This code path has not been runtime-tested.
- Backend target identity is checked by the server launcher against a fixed local replica configuration and MongoDB `hello`; health by itself does not identify the database. The runner relies on the guarded launcher being the server reached at its configured loopback API origin.

## Future runtime commands (not executed)

After separate approval, configure the isolated environment without printing secret values, then:

1. From `backend`, set `NODE_ENV=test`, exact guarded `MONGODB_URI`, `PORT=5100`, `FRONTEND_URL=http://127.0.0.1:5173`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, and the local JWT secret; run `node test/browser-server.js`.
2. From `frontend`, set `VITE_API_URL=http://127.0.0.1:5100/api/v1`; run `npm.cmd run dev -- --host 127.0.0.1`.
3. From `frontend`, set `NODE_ENV=test`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, `PHASE8B_FRONTEND_ORIGIN=http://127.0.0.1:5173`, `PHASE8B_API_ORIGIN=http://127.0.0.1:5100/api/v1`; run `npm.cmd run test:patient-persistence`.
4. Stop only those launched process IDs, inspect screenshots/JSON cleanup result, and manually review retained synthetic patient/hospital/user records.

These commands are future instructions only. The browser runner itself calls the fixture, which requires the backend test environment values and performs the isolated-target check before inserting its synthetic hospital/user.

## Rollback

No runtime state exists from this implementation. Remove only the newly added runner and report and revert only the `test:patient-persistence` script and scoped fixture edits after checking current paths. Never reset/drop the database. Any later created synthetic patient is intentionally retained and must be reviewed by its recorded exact IDs.

## Preflight ordering correction

The prior runner created its synthetic hospital/user after backend health verification but before opening the frontend and checking its effective API base. The runner now opens the frontend first, checks the rendered `window.__HMS_API_BASE_URL__` against the exact API URL, verifies the current frontend origin, requires observed API responses from the expected backend origin, rejects redirects or unexpected statuses (allowing the expected unauthenticated `/auth/me` 401), and checks navigation responses before calling `fixture.createFixture()`.

There is one `createFixture()` call site, after the routing assertions. The `finally` block invokes fixture cleanup only when fixture creation completed and a tracked patient ID exists; failure before fixture creation does not invoke fixture cleanup. The browser context is created with service workers blocked, and the runner installs no route mocks. These control-flow changes were syntax checked only; runtime status is **NOT RUN**.

## Controlled runtime attempt — stopped at environment preflight

The approved runtime attempt loaded only `MONGODB_URI` and `JWT_SECRET` from `backend/.env` into process environment without printing values, set `NODE_ENV=test`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, `PORT=5100`, and the loopback frontend origin, then attempted the documented direct invocation from `backend`: `node .\test\browser-server.js`.

Preflight failed before Node launched: the expected `MONGODB_URI` key was unavailable in `backend/.env`. The launcher was not executed, so the fixed Mongo allowlist and replica identity were not checked on this attempt. No fallback database URI was supplied. Vite was not started; frontend effective API base and request routing were not checked. No fixture, user, or patient was created. No browser workflow ran; no screenshots or JSON evidence were generated. No services were started, so there were no task-owned processes to stop.

| Required check / workflow step | Result |
|---|---|
| Required explicit `MONGODB_URI` available | **FAIL — unavailable in backend/.env** |
| `JWT_SECRET` availability | Not disclosed; process stopped on missing URI before launch |
| Guarded launcher / Mongo allowlist / replica identity | **NOT RUN** |
| Backend service and health | **NOT RUN** |
| Vite phase8b startup and effective API base | **NOT RUN** |
| Actual API routing / mocks / redirects | **NOT RUN** |
| Synthetic fixture / patient create / persistence workflow | **NOT RUN** |
| Screenshots / structured JSON / retention verification | **NOT GENERATED** |
| Service shutdown | No services started |

Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Browser lifecycle diagnosis and probe correction — 2026-11-20

The harness now records browser/context/page lifecycle checkpoints (`browser.isConnected()`, `context.pages().length`, `page.isClosed()`, and the current page URL), main-frame navigation URLs, and page crash/close/disconnect events. The browser-originated health request has request and response listeners registered before it is triggered. Probe activity is bounded to 10 seconds; the in-page fetch has an 8-second abort bound. Probe promises are settled before any teardown. The original exception name, message, and stack are written to the run JSON before cleanup, and the guarded teardown path runs once.

### One guarded runtime attempt

Static syntax checks passed before the attempt. The temporary coordinator generated a fresh in-memory JWT secret (not logged or persisted), explicitly set the approved isolated Mongo URI and test-only modes, and started only the guarded backend plus Vite `phase8b`. The launcher confirmed the isolated database and bound to `127.0.0.1:5100`; backend health passed. Vite started at `127.0.0.1:5173`. The Playwright runner then verified the rendered API base and frontend origin before starting its browser probe.

The run JSON at `frontend/test-results/phase8b-patient-persistence/patient-1795184924529-95e8a0.json` contains the exact original exception and lifecycle evidence. The page-originated `/api/v1/health` request was observed, but no response was observed. Playwright’s original exception was `page.evaluate: Execution context was destroyed, most likely because of a navigation.` At exception capture, `browser.isConnected()` was `true`, `context.pages().length` was `1`, and `page.isClosed()` was `false`. Therefore this attempt did **not** show a browser-process crash, harness-initiated page/context closure, or premature `finally` teardown. The control flow shows the in-page evaluation rejected first; the previous sequential waiter arrangement could then be torn down and report a secondary closed-target error. The initiating navigation was not identified by this run, so its cause remains unresolved.

The harness correction now triggers the same real GET by navigating the browser page to the source-confirmed read-only endpoint, with Playwright request/response listeners already attached. It asserts the exact URL, GET, 200 response and expected JSON body, then returns to the frontend and rechecks origin and effective API base. This avoids relying on an in-page async evaluation surviving a document navigation. Main-frame navigation URLs are included in subsequent evidence. This correction has syntax evidence only; it was not runtime-retried.

| Stage | Result |
|---|---|
| Guarded isolated database target and replica verification | PASS |
| Backend startup and health | PASS |
| Vite `phase8b` startup | PASS |
| Rendered API base and frontend origin | PASS |
| Browser request to `/api/v1/health` observed | PASS — request observed; no response |
| Browser health response status/body/origin assertions | FAIL — response waiter timed out; in-page evaluation failed on execution-context destruction |
| Browser process/page closure | NOT THE CAUSE SHOWN — browser connected, one page present, page open at exception capture |
| Exact trigger for main-frame navigation | NOT VERIFIED |
| Fixture creation / patient workflow | NOT RUN — stopped before the sole `createFixture()` call |
| Patient or fixture records created | No |
| Screenshots | None; no workflow stage was reached |
| JSON evidence | `frontend/test-results/phase8b-patient-persistence/patient-1795184924529-95e8a0.json` |
| Backend and frontend shutdown | PASS — coordinator stopped both child processes after the failed run |

### Static checks after the harness-only correction

- `node --check frontend/browser/patient-directory-persistence.mjs`: PASS.
- `node --check backend/test/phase8b-runtime-once.mjs`: PASS before its removal; this one-attempt helper was temporary and has been removed.
- Static control-flow inspection: the only `createFixture()` call remains after the full routing response/status/body/origin/no-redirect checks and post-probe frontend-origin/API-base recheck.
- `git diff --check`: NOT AVAILABLE; this workspace is not recognized as a Git repository by the command.
- Runtime re-execution after the probe correction: NOT RUN. The single approved attempt was consumed; no retry was made.

Phase 8B remains **INCOMPLETE**. Browser routing response verification and the Patient Directory persistence workflow remain unverified. Phase 8C remains **NOT STARTED**.

## Controlled runtime attempt — health passed; routing preflight stopped

The temporary Node ES-module launcher passed `node --check`, generated a fresh 32-byte random JWT secret in memory, explicitly supplied the approved Mongo URI and test modes to the guarded backend child, and did not print or persist the secret. The backend launcher reported **“Verified isolated browser test database”** and bound to `127.0.0.1:5100`. Its API health preflight used Node `fetch()` against the source-confirmed route `GET /api/v1/health`, requiring HTTP 200 and service `careflow-hms-api`; it passed.

Vite started using `--mode phase8b` on `127.0.0.1:5173`, with the required `VITE_API_URL=http://127.0.0.1:5100/api/v1`. The rendered page reported the exact expected `window.__HMS_API_BASE_URL__`, remained on the expected frontend origin, and no unexpected API origin was observed. The harness then failed closed at its additional API-response gate: **“Frontend API destination could not be observed”** because the login page generated no API response before fixture creation. Therefore the remaining actual browser routing evidence was inconclusive, and `createFixture()` was not called.

| Stage | Result |
|---|---|
| Temporary launcher syntax check | PASS |
| Fresh in-memory JWT and explicit child environment | PASS; secret not logged or saved |
| Fixed isolated Mongo target and Mongo replica identity | PASS — guarded launcher confirmation |
| Backend startup / loopback binding | PASS — `127.0.0.1:5100` |
| Node `fetch()` health status and service identity | PASS — 200, expected service |
| Vite phase8b startup / port | PASS — `127.0.0.1:5173` |
| Rendered API base equality | PASS — `http://127.0.0.1:5100/api/v1` |
| Frontend origin | PASS — expected loopback origin |
| API response observation before fixture | FAIL — no `/api/v1` response observed on login page |
| Fixture creation / patient workflow | NOT RUN — stopped before `createFixture()` |
| Patient / parent fixture records | Not created |
| Screenshots / persistence JSON | Not generated |
| Services stopped | PASS — ports 5100 and 5173 confirmed closed |
| Temporary launcher files | Removed after attempt |

No patient was created or retained. No other module ran. The preflight failure should be addressed in the test harness only after review; this attempt did not bypass it. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Browser health-routing probe retry — stopped before fixture creation

Source inspection confirmed the exact safe read-only route in `backend/src/app.js`: `GET /api/v1/health`, returning HTTP 200 JSON `{ "success": true, "service": "careflow-hms-api", "status": "ok" }`. The harness now requests `${window.__HMS_API_BASE_URL__}/health` from the rendered browser page, with Playwright request/response listeners, and asserts exact URL, GET method, 200 status, expected body, expected backend origin, and no redirect before its sole fixture-creation call. Syntax check passed.

Runtime: the guarded backend again verified the isolated Mongo target and started on loopback port 5100. Vite started in `phase8b` mode on port 5173 with the exact API base. The runner passed the external Node health check, rendered effective API-base assertion, and expected frontend-origin checks, then failed at the browser request probe: `page.waitForResponse: Target page, context or browser has been closed` at the `waitForResponse` registered for the browser health request. The runner stopped before `fixture.createFixture()`; no test account, hospital or patient was created. No browser screenshots or structured persistence evidence were generated.

| Check | Result |
|---|---|
| Health route source and expected response confirmed | PASS |
| Temporary launcher syntax / fresh in-memory test secret | PASS |
| Guarded isolated Mongo allowlist and replica verification | PASS |
| Backend startup and Node health check | PASS |
| Vite `phase8b` startup | PASS |
| Rendered effective API base / frontend origin | PASS |
| Browser-originated health request observation | FAIL — page/context/browser closed while waiting for response |
| Fixture / patient workflow | NOT RUN — fixture creation was not reached |
| Patient retained | No patient created |
| Screenshots / structured persistence evidence | Not generated |
| Services stopped and temporary files removed | PASS — ports 5100/5173 closed; temporary scripts removed |

No other module was run. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Controlled runtime retry — stopped before browser preflight

The exact approved isolated URI was passed explicitly to the backend process, with `NODE_ENV=test`, `RAZORPAY_MODE=test`, `NOTIFICATION_DELIVERY_MODE=mock`, `PORT=5100`, and loopback `FRONTEND_URL`. The guarded launcher connected to the target and printed its non-secret confirmation: **“Verified isolated browser test database.”** Thus its fixed allowlist and Mongo replica `hello` check passed for this attempt.

The attempt then stopped before health check, Vite startup, fixture creation, or Playwright. PowerShell did not support the attempted `RandomNumberGenerator.Fill` method, so a fresh in-memory JWT secret was not generated. An inherited JWT secret was already present in the process environment and allowed the launcher to start; I stopped the backend immediately rather than continue with that secret. No fixture/user/patient was created, and no browser/API routing evidence or screenshots were produced.

| Check | Result |
|---|---|
| Exact isolated URI explicitly inherited | PASS |
| Fixed host/database/replica allowlist and replica identity | PASS — launcher confirmation |
| Test modes (`NODE_ENV`, Razorpay, notifications) | PASS — launcher accepted them |
| Fresh non-persisted JWT secret provisioned | FAIL — PowerShell RNG API unavailable; existing inherited secret was not used for fixture creation |
| Backend health | NOT RUN |
| Vite phase8b / rendered effective API URL | NOT RUN |
| Patient Directory workflow | NOT RUN |
| Screenshots / structured run evidence | NOT GENERATED |
| Fixture/patient created and retained | No |
| Services shutdown | PASS — ports 5100 and 5173 confirmed closed |

No other workflow was run. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Isolated health probe page runtime attempt — 2026-11-20

The harness now creates a second page in the same Playwright context for the read-only health check. Before navigating it, the harness attaches `request`, `response`, `requestfailed`, and main-frame navigation listeners. It verifies exact URL `http://127.0.0.1:5100/api/v1/health`, GET, HTTP 200, backend origin, no redirect, the expected `{ "success": true, "service": "careflow-hms-api", "status": "ok" }` payload, and no failed request. The original application page is not navigated by the probe. Both page URLs and closed states, page count, and browser connection state are stored at checkpoints. The probe page closes only after those checks.

Static syntax validation passed for the harness before the one runtime attempt. The guarded backend verified the approved isolated MongoDB target and passed health. Vite started in `phase8b` mode. The actual browser probe succeeded: evidence records a GET to the exact health URL, HTTP 200, `redirected: false`, the expected endpoint navigation, and no request failures. The original page was open on `http://127.0.0.1:5173/login` both immediately before and after the probe.

The run nevertheless stopped before fixture creation because the harness captured its `originalLoginUrl` too early, while the SPA was still transitioning from `/` to `/login`; the later comparison failed (`/` versus `/login`). The lifecycle evidence shows the transition was already complete before the probe began, so it was application startup navigation rather than probe-induced navigation. The implementation now waits for the visible email field and `/login` route before recording the original route. This baseline correction received syntax validation only; runtime was not retried because the authorized single attempt was used.

| Stage | Result |
|---|---|
| Guarded isolated Mongo allowlist and replica identity | PASS |
| Backend health and Vite `phase8b` startup | PASS |
| Rendered API base and frontend origin | PASS |
| Probe page request, exact URL/method/origin | PASS |
| Probe response status/payload/no redirect | PASS |
| Probe request-failure listener | PASS — no failures observed |
| Original page open and on login route before/after probe | PASS — lifecycle records both checkpoints |
| Probe page closure after assertions | NOT REACHED — later original-route assertion stopped the test before the explicit close; context teardown closed it |
| Fixture and Patient Directory operations | NOT RUN — no fixture was created |
| Patient retained / screenshots | No patient; no workflow screenshots |
| Structured evidence | `frontend/test-results/phase8b-patient-persistence/patient-1795185231819-97d2fb.json` |
| Services stopped | PASS — coordinator stopped Vite and guarded backend |
| Post-correction runtime retry | NOT RUN — single approved attempt consumed |

Phase 8B remains **INCOMPLETE**. The health endpoint browser routing is evidenced, but the completed end-to-end Patient Directory persistence workflow has not run. Phase 8C remains **NOT STARTED**.

## Final approved Patient Directory runtime attempt — 2026-11-20

The harness syntax check passed before startup. A fresh in-memory JWT secret was generated and supplied only through child process environments; it was not printed or saved. The backend received the exact approved URI `mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7` with `NODE_ENV=test`, `RAZORPAY_MODE=test`, and `NOTIFICATION_DELIVERY_MODE=mock`. The guarded launcher verified the isolated target and bound to `127.0.0.1:5100`. Backend health passed. Vite started in `phase8b` mode on `127.0.0.1:5173`.

Rendered frontend API base matched `http://127.0.0.1:5100/api/v1`. The harness waited for the email field and `/login` route before capturing the original page baseline. A separate page in the same browser context sent `GET http://127.0.0.1:5100/api/v1/health`; request/response/failure/navigation listeners were attached before navigation. It received HTTP 200 and `{ "success": true, "service": "careflow-hms-api", "status": "ok" }`, with exact URL and origin, no redirect, and no request failure. Lifecycle evidence confirms the original page remained open on `/login` before and after the probe; the probe page closed after assertions. The full preflight passed before the fixture call.

The synthetic account authenticated successfully (`POST /auth/login` returned 200). Exactly one patient was created through the UI; `POST /patients` returned 201. The directory row showed the patient, and the detail dialog displayed the patient name and phone. After detail verification, the page was reloaded. The SPA returned to `/dashboard`, while the runner expected the Patients heading, so the 30-second heading wait failed before it re-opened the directory. The JSON shows no subsequent `GET /patients` after reload. Therefore persistence after reload is **NOT VERIFIED**. Edit, updated-value reload, deactivation, and deactivated-state reload were not reached.

Patient created and retained for manual review:

- Public patient ID: `HMS-2026-000201`.
- MongoDB patient ID: `6b005b39f15a0f217b822758`.
- Synthetic fixture hospital ID: `6b005b3743f98d130cb180a2`.
- The fixture’s exact-ID, hospital-scoped readback returned `retained_inactive_orphan_review`; no patient deletion occurred. The patient was not deactivated by this incomplete run. The fixture hospital and user were also retained.

| Stage | Result |
|---|---|
| Guarded isolated target / Mongo replica verification | PASS |
| Backend health and Vite startup | PASS |
| Rendered API destination | PASS — exact approved base |
| Login route baseline | PASS — `/login`, email field visible |
| Separate-page browser health routing | PASS — exact GET, 200, expected payload, no redirect/failure |
| Original page remained open on `/login` | PASS |
| Synthetic login | PASS — API login response 200 |
| Create one synthetic patient | PASS — API response 201 |
| Directory listing and detail values | PASS — row and detail dialog verified |
| Persistence after reload | NOT VERIFIED — reload returned to dashboard; directory listing was not re-opened |
| Edit and updated-value reload | NOT RUN |
| Deactivate and final reload | NOT RUN |
| Patient retention / exact ownership readback | PASS — retained; no deletion |
| Screenshot evidence | `frontend/test-results/phase8b-patient-persistence/patient-1795185460697-2a672f-created-listed.png`; `frontend/test-results/phase8b-patient-persistence/patient-1795185460697-2a672f-detail.png` |
| Structured run evidence | `frontend/test-results/phase8b-patient-persistence/patient-1795185460697-2a672f.json` |
| Workflow test result | FAIL — timed out waiting for Patients heading after reload |
| Services stopped | PASS — guarded backend and Vite stopped; no listeners remained on ports 5100 or 5173 |

This was the one authorized runtime attempt; no retry was made. Phase 8B remains **INCOMPLETE** because the reload, edit, and deactivation checks did not complete, and other Phase 8B requirements remain outstanding. Phase 8C remains **NOT STARTED**.

## Existing-patient continuation preparation

The first continuation change made the runner reopen Patients after a dashboard reload. At that stage, runtime had not started because the existing synthetic account's random password was unavailable. The previous fixture generated that password in process memory and did not save it. The follow-up section records the approved exact-account credential reset and the completed continuation; the final runner resumes the existing patient and does not create a fixture account or patient.

## Existing-patient persistence continuation — PASS

Following approval to reset only the existing synthetic administrator password, the fixture helper verified the exact approved Mongo target, hospital ID, patient Mongo ID/public ID, and exactly one active synthetic hospital administrator scoped to that hospital. It generated a fresh in-memory password and updated only that user's password hash. User identity, hospital, active state, and `hospital_admin` role remained the same. The runner was changed to resume the exact existing patient and contains no patient-creation path for this continuation.

The runner reopened the Patients view after each dashboard reload. It verified the initial listing and detail, compared the complete listing row before and after reload, edited the existing patient's name through the UI and verified it after reload, then deactivated the patient through the UI and verified the inactive row after reload. The guarded fixture cleanup re-read the exact patient under the exact hospital and retained it; no patient, hospital, or user was deleted. No second patient or account was created.

| Check | Result |
|---|---|
| `node --check frontend/browser/patient-directory-persistence.mjs` | PASS |
| `node --check backend/test/browser-fixture.js` | PASS |
| `node --check backend/test/phase8b-resume-existing-patient.mjs` | PASS — temporary runtime coordinator, removed after use |
| Guarded isolated Mongo target and replica identity | PASS |
| Backend health / Vite `phase8b` | PASS |
| Rendered API target and separate-page health probe | PASS |
| Existing synthetic account normal UI login | PASS |
| Existing patient list/detail | PASS |
| Persistence after reload | PASS — exact row values matched before and after reload |
| UI edit and updated-value persistence after reload | PASS |
| UI deactivation and inactive state after reload | PASS |
| Patient exact-ID ownership re-read / retained | PASS — `retained_inactive_orphan_review`; record is inactive |
| New patient/user records | None |
| Browser workflow result | PASS — one Playwright test, all assertions passed |
| Services stopped | PASS — no listeners remained on 5100 or 5173 |

Screenshots:

- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-existing-listed.png`
- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-existing-detail.png`
- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-reload-existing.png`
- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-updated.png`
- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-reload-updated.png`
- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-deactivated.png`
- `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84-reload-deactivated.png`
- Structured evidence: `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84.json`

The Playwright test reported success. Its Node process remained open after assertions because the fixture's Mongoose connection stays open; the process was stopped after success, and port checks confirmed both services were closed. Phase 8B remains **INCOMPLETE** because other required Phase 8B verification remains outstanding. Phase 8C remains **NOT STARTED**.
