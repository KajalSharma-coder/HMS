# Smart HMS — Phase 8B Application-Wide Quality & Security Audit

**Audit date:** 2026-11-19  
**Final Phase 8B status: INCOMPLETE**  
**Phase 8C:** Not started.

> **Follow-up reconciliation (2026-11-19):** This dated addendum supersedes earlier statements below where they said backend regression was not run, runtime performance was not measured, or medium findings had no disposition. Earlier sections are retained as the initial audit record; the verified follow-up evidence and final dispositions below are authoritative.

## Executive summary

The audit ran the complete existing frontend unit suite, all ten module-specific rendered browser workflows, the broad admin visual matrix, and a new rendered keyboard-accessibility smoke test. These checks passed after two low-risk shared UI accessibility improvements. The visual matrix exercised 21 admin screens in English/Hindi and light/dark at six viewport widths with no horizontal overflow.

This is not a complete application release audit. CRUD and role-based access were not dynamically exercised for every role and module; backend integration and adversarial security tests were not run; screen-reader, full contrast, and runtime performance testing remain incomplete. Source review found unresolved security-hardening concerns. The final Phase 8B status therefore remains **INCOMPLETE** until these verification gaps and findings receive follow-up and disposition.

## Coverage matrix

Status meanings: **PASS** means the specific recorded check passed; **FAIL** means an unresolved finding was identified; **NOT VERIFIED** means sufficient evidence is absent; **NOT APPLICABLE** means the check does not apply to that item.

### Module rendered workflow coverage

| Module area | Status | Evidence and boundary |
|---|---|---|
| Medical Tests | PASS | `browser/medical-tests.mjs`: 1 rendered workflow test passed for catalog and results workflows in English/Hindi. This is targeted mocked browser coverage, not full backend CRUD/RBAC regression. |
| Admissions & Discharge | PASS | `browser/admissions-discharge.mjs`: 1 rendered workflow test passed in English/Hindi. Backend persistence and every staff role were not exercised. |
| Shared Patient Portal | PASS | `browser/patient-portal-localization.mjs`: 1 rendered test passed; portal history and communication preferences use deterministic API mocks and check preference reload behavior. No live patient/backend integration. |
| Pharmacy & Prescriptions | PASS | `browser/pharmacy-localization.mjs`: 1 rendered workflow test passed in English/Hindi, light/dark, desktop/tablet/mobile. Backend persistence is not implied. |
| Inventory & Warehouses | PASS | `browser/inventory-localization.mjs`: 1 rendered workflow test passed with deterministic mocks at desktop/mobile widths. |
| Suppliers & Purchase Orders | PASS | `browser/purchase-orders-localization.mjs`: 1 rendered test passed; cancellation confirmation, dismissal, success and failure behavior exercised in English/Hindi and light/dark. |
| Accounts & Financial Reports | PASS | `browser/accounts-localization.mjs`: 1 rendered matrix test passed in English/Hindi, light/dark and 1440/768/390px. Payment provider calls were not made. |
| Analytics | PASS | `browser/analytics-localization.mjs`: 1 rendered matrix test passed for dashboard, charts, filters, alerts and states using mocked APIs. |
| Audit Logs | PASS | `browser/audit-logs-localization.mjs`: 1 rendered matrix test passed for events, filters, details, paging and mocked states. |
| Notification Management | PASS | `browser/notification-management-localization.mjs`: 1 rendered test passed for dashboard, details, templates, settings and mocked outcomes. It did not send a real notification. |

These are module-targeted visual/workflow checks, not a claim that every feature in each module, production API contract, user role, or database mutation has been tested.

### Application-wide areas

| Area | Status | Findings |
|---|---|---|
| Route rendering/navigation | PASS | Broad visual matrix covered 21 admin destinations and the public Patient Portal. This verifies mocked page rendering and navigation, not all direct-route authorization. |
| Authentication and role-based authorization | NOT VERIFIED | Authentication bootstrap was mocked for browser coverage. Login/logout, expiry, cross-role permissions, direct API access, and denied operations were not comprehensively exercised. Frontend route visibility is not treated as backend authorization evidence. |
| Patient, doctor, staff, department and appointment CRUD | NOT VERIFIED | Directory/appointment pages render in the visual matrix; complete create/read/update/deactivate flows, validation boundaries and persistence were not run for all entities and roles. |
| Other modules' full CRUD, persistence and failure handling | NOT VERIFIED | Module tests cover selected workflows with deterministic API responses. They do not constitute end-to-end backend regression for all routes or data transitions. |
| Accessibility | NOT VERIFIED (targeted fixes verified) | Rendered dialog keyboard smoke test passes after the fixes below. Full keyboard traversal across all pages, screen-reader compatibility, exhaustive labels/table semantics, announcements, and measured WCAG contrast are not verified. |
| Responsive layout | PASS (rendered page matrix) | 252 checks: 21 admin views × 2 locales × 2 color modes × 6 widths (360, 390, 768, 900, 1366, 1440px). No horizontal overflow was found. Workflow-specific testing at 360/1366px is not implied by this page-navigation matrix. |
| Security | FAIL (open medium hardening findings); dynamic tests NOT VERIFIED | Static review found controls and the open risks in the security findings section. No penetration test, cross-tenant adversarial suite or production configuration review was run. |
| Performance | PASS (static build measurement); runtime NOT VERIFIED | Production build completed. Bundle advisory is recorded below. No browser load-time, API latency, database profiling, or production workload test was run. |
| Backend regression | NOT VERIFIED | Not run: the documented test guard requires an explicitly available isolated local replica set. No database was started or accessed for this audit. |

## Accessibility findings and remediation

Code inspection found that the shared `Modal` rendered without dialog semantics, keyboard focus containment, Escape handling, or focus restoration. The shared `Input` generated labels without a programmatic `htmlFor`/`id` relationship and did not associate helper/error messages with the control.

Updated:

- `frontend/src/components/ui/Modal.jsx`: accessible dialog role/name and modal state, focus entry, Tab wrapping, Escape close, focus restoration, and a named close button.
- `frontend/src/components/ui/Input.jsx`: generated or caller-provided input id, associated label, `aria-invalid`, and linked helper/error text; error messages are announced.
- `frontend/browser/accessibility-smoke.mjs` and `frontend/package.json`: rendered browser smoke test and `test:accessibility-smoke` script.

Evidence: `npm.cmd run test:accessibility-smoke` — **PASS**, 1 test, 0 failures. It opens the rendered Patient form dialog, checks its accessible name and modal semantics, verifies keyboard wrap and Escape close, and verifies focus returns to the opener. This does not replace a full assistive-technology audit. The shared `Input` wrapper currently has no direct usage in `src` (the application forms use native controls), so its new associations were code-reviewed but not exercised through a consuming application screen.

## Responsive and screenshot evidence

`npm.cmd run test:browser` — **PASS**, 1 matrix test, 0 failures. It rendered 21 admin views at widths 360, 390, 768, 900, 1366 and 1440px, in English/light and Hindi/dark combinations, checked mobile navigation, and recorded 252 view/configuration samples in `frontend/test-results/phase8a/rendered-admin-audit.json`. The matrix uses mocked API data.

All ten module browser scripts also passed (10 tests, 0 failures). The relevant module scripts cover their documented 1440/768/390, 1440/390 or desktop/mobile configurations; see the exact script names in the coverage matrix and test results below.

Representative rendered evidence was inspected:

- English desktop admin: `frontend/test-results/phase8a/admin-care-teal-light-en.png`
- Hindi/dark desktop admin: `frontend/test-results/phase8a/admin-midnight-dark-hi.png`
- English desktop Purchase Orders: `frontend/test-results/phase8a/purchase-orders-en-1440.png`
- Hindi mobile Patient Portal: `frontend/test-results/phase8a/patient-portal-mobile-hi.png`
- Full per-view matrix: `frontend/test-results/phase8a/rendered-admin-audit.json`

The visual-test portal fixture was corrected to use valid Hindi hospital text and omit a missing logo asset. The updated screenshot was re-rendered; the earlier fixture artifact was not a production UI defect.

## Security review

The review was read-only and sampled application middleware, authentication, patient portal access, OTP/payment flows, webhooks, validation and the previously recorded `SECURITY_AUDIT.md`. Positive source controls observed include Helmet/CSP, allowlisted credentialed CORS, disabled `x-powered-by`, JSON size limit, login and OTP rate limits, input validators, HTTP-only auth cookies (secure in production), active-account checks, separate patient-portal JWT audience/issuer and hospital-scoped patient lookup, permission middleware, payment signature checks and webhook HMAC verification. These code observations are not dynamic proof that all routes enforce the intended policies.

| Severity | Status | Finding and evidence |
|---|---|---|
| Medium | FAIL / disposition needed | Staff authentication uses cookies and the configured `SameSite` default is `lax`; there is no explicit CSRF-token middleware. Cross-site deployment topology and mutation Origin/Referer checks were not tested. Before cross-site deployment, add an approved CSRF protection design or enforce a verified same-site deployment policy. Source: `backend/src/routes/auth.js`, `backend/src/app.js`; previously recorded in `SECURITY_AUDIT.md`. No security behavior was changed. |
| Medium | FAIL / follow-up | `/api/v1/health` returns a static liveness response and does not establish database/worker readiness. Source: `backend/src/app.js`. A separate readiness contract is a deployment follow-up, not implemented here. |
| Medium | FAIL / follow-up | Branding upload validation is documented as structural JPEG validation rather than full decode/re-encode; private persistent storage and stronger image processing remain deployment hardening recommendations. Source findings are documented in `SECURITY_AUDIT.md`; no upload attack testing was run. |
| Low | Documented limitation | Non-production error handling logs full error objects; structured redaction should be considered before centralizing logs. Source: `backend/src/middleware/errors.js`. Production responses remain generic for 5xx errors. |
| Not verified | Open coverage gap | No DAST/penetration testing, cross-hospital adversarial tests, route-by-route permission matrix, CSRF test, upload fuzzing, dependency advisory scan, secret rotation review, or production configuration review was performed. |

No critical/high-severity exploit was demonstrated by this static review. That is not a claim that no such vulnerability exists. Payment/notification secret values were not read or printed; production and Neon were not accessed.

## Performance findings

`npm.cmd run build` — **PASS**, 2,599 modules transformed. Vite reports:

- Main JavaScript chunk: **532.56 kB** minified (**156.66 kB gzip**), above Vite's 500 kB advisory threshold.
- `CartesianChart` chunk: **351.09 kB** minified (**102.06 kB gzip**).

This is build-size measurement, not real-user initial-load measurement. No source optimization was made because runtime impact and split boundaries were not profiled. API response latency, backend hot paths, database query plans, large live-data tables and asset transfer under real networks remain **NOT VERIFIED**. Dashboard analytics and module browsers supplied canned responses; no backend/database was used for timing.

## Verification results

| Command | Result |
|---|---|
| `npm.cmd test` (frontend) | **PASS** — 12 tests, 12 passed, 0 failed/skipped. |
| `node.exe --test --test-concurrency=1 browser/medical-tests.mjs browser/admissions-discharge.mjs browser/patient-portal-localization.mjs browser/pharmacy-localization.mjs browser/inventory-localization.mjs browser/purchase-orders-localization.mjs browser/accounts-localization.mjs browser/analytics-localization.mjs browser/audit-logs-localization.mjs browser/notification-management-localization.mjs` | **PASS** — 10 tests, 10 passed, 0 failed/skipped; 602.8 seconds total. All API calls were intercepted with deterministic browser mocks. |
| `npm.cmd run test:browser` | **PASS** — 1 test, 0 failures; 252 rendered admin view/configuration checks across six widths. |
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1 test, 0 failures. |
| `npm.cmd run lint` | **Exit 0** — two existing `react(set-state-in-effect)` warnings: `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. |
| `npm.cmd run build` | **PASS** — 2,599 modules; Vite bundle-size advisory above 500 kB, with measured chunks listed above. |
| Backend tests | **NOT VERIFIED** — no safe, confirmed isolated replica-set environment was made available; backend tests were not run. |

## Files changed

Source/accessibility remediation:

- `frontend/src/components/ui/Modal.jsx`
- `frontend/src/components/ui/Input.jsx`

Browser verification:

- `frontend/browser/accessibility-smoke.mjs` (new)
- `frontend/browser/visual.mjs` (expanded viewport matrix and corrected Hindi portal screenshot fixture)
- `frontend/package.json` (added accessibility smoke command)

Documentation:

- `PHASE_8B_APPLICATION_WIDE_AUDIT_REPORT.md` (this report)

Verification also generated/updated screenshots and the audit JSON under `frontend/test-results/phase8a/`, and the production build regenerated `frontend/dist/`.

## Remaining limitations and blockers

1. Backend integration regression, cross-tenant isolation, role/permission denial and real persistence are not dynamically verified.
2. The authentication/RBAC, CSRF, webhook, upload and sensitive-data controls have not had comprehensive adversarial testing. The medium security findings above need a disposition; source behavior changes require separate approval.
3. Accessibility verification is limited to the shared dialog interaction and code review. Screen readers, full page keyboard traversal, tables, announcements, and WCAG contrast remain unverified.
4. Module browser tests verify focused mocked workflows. They do not verify every CRUD transition, validation edge, failure path or user role across the full application.
5. Runtime performance, backend latency/query profiling, and real-device accessibility/responsive behavior were not measured.
6. `ARCHITECTURE.md` contains older stack/folder descriptions that differ from the current `frontend/package.json` and source tree (for example React/Vite versions and directory layout). It was not rewritten as part of this audit; treat it as historical until reconciled.

## Safety confirmation

All browser workflows used deterministic API mocks. No backend or database was started or accessed; no production or Neon database was accessed; no migration, reset, deletion or deployment was performed; no production credentials were read; no real SMS, WhatsApp, email or OTP was sent. Razorpay and notification delivery modes/configuration were not changed. No backend source, API contract or schema was changed. No Phase 8C work was started.

## Final determination

Phase 8B is **INCOMPLETE**. The recorded frontend verification and accessibility remediation passed, but the required application-wide audit cannot be declared complete while backend integration/RBAC/tenant verification, full accessibility/performance testing and the outstanding security finding dispositions remain open. No finding has been silently waived. Stop here and wait for approval before further work; Phase 8C has not started.

---

## Follow-up verification and closure reconciliation — 2026-11-19

### Final test evidence

| Verification | Exact result | Conditions / evidence boundary |
|---|---|---|
| Guarded backend suite | **PASS — 71/71, 0 failed, 0 skipped**, Node test duration 28.42 s | Ran in `backend` with `MONGODB_URI=mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7`, `NOTIFICATION_DELIVERY_MODE=mock`, `RAZORPAY_MODE=test`. The guard reported “Verified isolated MongoDB replica set and Phase 7 test database.” Source/test inspection found fixture inserts and ID-scoped cleanup only; no database/collection drop or reset. Covers permission denials and cross-hospital patient access/read-write isolation in the recorded tests. This does not establish every route/role/tenant combination or production behavior.
| Frontend unit suite | **PASS — 12/12, 0 failed** (`npm.cmd test`) | Latest source state; frontend package directory.
| Ten module rendered workflows | **PASS — 10/10, 0 failed/skipped**, total 575.2 s | `node.exe --test --test-concurrency=1 browser/medical-tests.mjs browser/admissions-discharge.mjs browser/patient-portal-localization.mjs browser/pharmacy-localization.mjs browser/inventory-localization.mjs browser/purchase-orders-localization.mjs browser/accounts-localization.mjs browser/analytics-localization.mjs browser/audit-logs-localization.mjs browser/notification-management-localization.mjs`; deterministic browser API mocks.
| Application visual matrix | **PASS — 1/1, 0 failed**, duration 157.84 s | `npm.cmd run test:browser`; 21 admin views × 2 locales × 2 themes × 6 widths (360, 390, 768, 900, 1366, 1440 px), 252 recorded view/configuration samples. Mocked APIs.
| Accessibility smoke | **PASS — 1/1, 0 failed/skipped** | `npm.cmd run test:accessibility-smoke`; keyboard-visible focus, Patients keyboard navigation, patient form label/native required validation, modal semantics/focus entry/Tab wrap/Escape/focus return, chart accessible table summary, mocked portal loading and API error announcements, mocked QR lazy-load. Does not replace a full manual traversal or assistive-technology audit.
| Frontend lint | **Exit 0**; two warnings | `npm.cmd run lint`; existing `react(set-state-in-effect)` warnings at `src/components/admin/NotificationManagement.jsx:25:45` and `src/components/admin/Phase4AdminPage.jsx:29:100`.
| Production build | **PASS**, 2,599 modules transformed | `npm.cmd run build`; Vite 8.3.8, 3.63 s. Main `index-Be3Du3Ti.js` 508.24 kB (148.20 kB gzip); Vite still emits the >500 kB chunk advisory. `CartesianChart-D45vnEQg.js` 351.09 kB (102.06 kB gzip); lazy `HospitalQrDialog-rM9GvU8u.js` 25.02 kB (9.62 kB gzip).
| Runtime performance | **PASS — measured mocked workflows; real-service performance NOT VERIFIED** | `npm.cmd run audit:performance`, five fresh Chromium runs per workflow, production preview, Chromium 156.0.8078.76, 1366×768, deterministic Playwright API routes and external network blocked except mocked font stylesheet. Dashboard heading readiness median 586 ms/p95 738; Analytics click-to-heading 596/696 ms; Notifications 484/533 ms; portal readiness 432/833 ms. Dashboard LCP was observable in 4/5 runs: 312–676 ms, median 450 ms. CLS 0–0.0002. Event Timing interaction sample 24–40 ms (not a field INP score). Mock handler p95 across runs 4–11 ms (not backend latency). 11 mocked API calls/run; 3 same-origin scripts, aggregate 255,820 transferred / 879,882 decoded bytes per run. JSON: `frontend/test-results/phase8b-performance.json`.

### Backend test-safety and isolation

The test guard required a local, explicitly isolated MongoDB replica set and dedicated Phase 7 test database. An exact URI was supplied only to that test process after confirming the guard’s allowed host/database/replica-set constraints; no URI was read from a production configuration. Fixture cleanup is scoped to records created by the tests. No production or Neon endpoint was accessed, and no reset, drop, migration, guard bypass, or real notification/payment provider call occurred. Razorpay remained in test mode and delivery remained mocked.

### Accessibility findings and remaining audit boundary

The rendered keyboard smoke test provides direct evidence for the behaviors listed above. Additional source changes in this follow-up make the dashboard chart expose a screen-reader-friendly semantic data table and mark its visual chart hidden from assistive technology; portal loading and error states expose `role="status"` / `role="alert"`. The full admin route set was visually checked for both locales and themes at six widths. These checks do **not** constitute comprehensive manual keyboard navigation on every page or every interaction. No screen reader/AT session or complete WCAG contrast-ratio audit was available. The Operations page chart and four Accounts charts still lack equivalent screen-reader data-table summaries. Table semantics and all form error announcements have not been exhaustively reviewed. Therefore application-wide accessibility remains **INCOMPLETE / NOT VERIFIED**.

### Performance and safe optimization

Before optimization, the recorded main chunk was 532.56 kB minified / 156.66 kB gzip. The QR dialog was statically imported despite being needed only when its dialog opens. It is now loaded with `React.lazy`/dynamic import and a status fallback. Latest build main chunk is 508.24 kB / 148.20 kB gzip, a reduction of 24.32 kB minified and 8.46 kB gzip; the deferred QR chunk is 25.02 kB / 9.62 kB gzip. The accessibility smoke test opens the mocked QR dialog and verifies the rendered image, and the visual matrix passed after the change. This low-risk split is implemented, but the main chunk remains above Vite’s 500 kB advisory. No broader chunk reorganization was done. Runtime figures above are local mocked-workflow measurements and must not be represented as backend, real-network, or real-user performance.

### Medium security finding dispositions

| Finding | Disposition | Evidence and remaining action |
|---|---|---|
| Cookie-authenticated mutation CSRF protection / deployment assumptions | **DEFERRED** | Source review confirms cookie authentication with configurable `SameSite` defaulting to `lax`, and no explicit CSRF-token middleware. Cross-site deployment topology and Origin/Referer enforcement were not dynamically tested. Any backend security architecture change requires separate approval; deployment must use a verified same-site policy or an approved CSRF design.
| Health endpoint reports liveness but not DB/worker readiness | **DEFERRED** | `backend/src/app.js` returns static liveness; tests verify response without configuration exposure, not DB/worker-down readiness. Separate readiness behavior requires backend change and approval.
| Branding image validation described by prior audit as structural-only JPEG check | **NOT REPRODUCED** for the alleged validation defect | Current `backend/src/utils/hospitalBrandingFiles.js` uses `sharp` with pixel limits, full decode/re-encode, MIME/dimension checks and private generated paths. The guarded suite passed tests that decode/re-encode valid JPEG and reject malformed JPEG, plus PNG coverage. No source change was made. Production volume persistence, malware scanning and deployment storage topology recommendations remain **DEFERRED / NOT VERIFIED**; they are separate operational hardening items, not evidence that the old structural-only claim remains true.

No medium finding was silently accepted as risk. The first two need a separately approved backend follow-up. No critical/high exploit was demonstrated; static review is not a security certification.

### Module area dispositions

| Module area | Status | Basis / limit |
|---|---|---|
| Medical Tests | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked workflow passes in English/Hindi; backend suite passes its covered cases. Full production persistence and exhaustive role matrix are not claimed.
| Admissions & Discharge | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked workflow passes in English/Hindi; no exhaustive live persistence/role matrix.
| Shared Patient Portal | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered portal/communication preference flows, reload, loading/error states pass with mocks; no live patient backend or real messaging.
| Pharmacy & Prescriptions | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered localization/theme/responsive workflow passes; exhaustive persistence and permissions are not implied.
| Inventory & Warehouses | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked workflow passes; all CRUD and role combinations are not implied.
| Suppliers & Purchase Orders | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Mocked confirmation, dismissal, success and failure paths pass; backend persistence for all roles is not implied.
| Accounts & Financial Reports | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked flows pass; no real payment call. Some analytics API fields are not rendered in current UI as noted in prior module reporting.
| Analytics | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked workflows pass; some API fields are not surfaced and non-dashboard charts still lack accessible data summaries.
| Audit Logs | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked filter/detail/paging workflows pass; exhaustive backend authorization is not implied.
| Notification Management | **COMPLETE WITH DOCUMENTED LIMITATIONS** | Rendered mocked workflows pass; real delivery and unimplemented notification workflows remain out of scope.

“Complete with documented limitations” here applies only to the module’s implemented, tested UI scope; it does not mean planned functionality or untested backend contracts are complete.

### Exact files changed in this follow-up

- `frontend/src/App.jsx` — lazy-load the QR dialog with a status fallback.
- `frontend/src/components/dashboard/AnalyticsChart.jsx` — add an accessible data-table summary for the chart.
- `frontend/src/components/PatientPortal.jsx` — announce loading and API error states semantically.
- `frontend/browser/accessibility-smoke.mjs` — extend rendered keyboard and announcement checks.
- `frontend/browser/performance-audit.mjs` — new deterministic production-preview performance measurement.
- `frontend/browser/visual.mjs` — six-width, two-locale/two-theme view matrix and corrected portal fixture (existing follow-up work).
- `frontend/package.json` — accessibility/performance scripts.
- `PHASE_8B_APPLICATION_WIDE_AUDIT_REPORT.md` — this reconciliation.

Previously recorded changes to `frontend/src/components/ui/Modal.jsx` and `frontend/src/components/ui/Input.jsx` remain part of the accessibility remediation. No backend, schema, or API source was changed. Test artifacts are under `frontend/test-results/`; `frontend/dist/` was regenerated by the production build.

### Remaining blockers and final status

Phase 8B remains **INCOMPLETE**. The verified isolated backend suite resolves the former blanket backend/RBAC test gap for its covered cases, but the following closure gaps remain:

1. CSRF protection/deployment policy and health readiness are medium backend findings with **DEFERRED** disposition; backend security changes require separate approval.
2. Complete manual keyboard audit, screen-reader testing, contrast-ratio assessment, and data alternatives for Operations and Accounts charts remain unverified/incomplete.
3. Backend tests cover the guarded existing suite only; exhaustive route-by-route authorization and tenant isolation combinations, adversarial security testing, production configuration review, and DB/worker readiness fault injection remain unverified.
4. Runtime metrics are from local mocked workflows; real network, backend, database, and field-user performance are unverified. Main bundle still triggers Vite’s 500 kB advisory.
5. Existing lint warnings remain; they do not fail lint. Historical architecture documentation drift remains.

No unsupported completion claim is used to close these gaps. No database reset, migration, production/Neon access, real provider call, deployment, Phase 8C work, or source change outside the frontend was performed. **Stop here and await approval.**

---

## Final verification pass — 2026-11-19

This is the latest status and supersedes earlier coverage claims above wherever they differ. Phase 8B remains **INCOMPLETE**.

### Keyboard navigation and focus evidence

`npm.cmd run test:accessibility-smoke` — **PASS, 1/1, 0 failures/skips**, latest run 28.09 s. The rendered keyboard-only flow used browser Tab/Enter/arrow/Escape keys and verified:

- Tab reaches all **33 of 33** rendered navigation buttons.
- Keyboard activation/navigation works for Patients, Accounts Dashboard, Hospital Analytics and Financial Reports.
- Patient form dialog receives focus; empty required-field submission returns focus to the invalid field; Tab wraps at the dialog boundary; Escape closes it and restores focus to the opener.
- QR dialog opens and closes from the keyboard.
- Accounts service dropdown is reachable in tab order, changes with arrow/Enter, and has a visible focus indicator.
- Existing smoke assertions verify a visible focus indicator, form label and required control, chart tables, and portal loading/error announcements.

This is a representative keyboard audit through browser-generated keyboard input. It does **not** walk every form and every submit/edit/approval/refund/inventory workflow with keys only. Those workflows remain **NOT VERIFIED** for keyboard-only completion. The matrix navigation test still uses pointer actions for its visual route sweep.

### Screen-reader and contrast review

Code/DOM review covered navigation button names, patient form labels/native validation, dialog name/`aria-modal`/close control, table captions and column/row headers for chart data, Accounts table action headings, and portal `status`/`alert` announcements. The dashboard’s visual chart is hidden from assistive technology while its tabular alternative remains exposed. Operations and Accounts chart visuals are similarly hidden from AT and have textual data tables.

No screen-reader or other assistive-technology session was available. Ordinary table contents, every dynamic message, and full forms/navigation on all screens have not been audited with a screen reader. Treat compatibility as **NOT VERIFIED**.

The rendered contrast sampler measured **138 visible text/control samples** across the mocked Dashboard, Accounts and Operations screens at **1366×900, care-teal light, English**; **0 samples** were below the WCAG AA text threshold after remediation. The sampler composites computed foreground/background colors and records evidence at `frontend/test-results/phase8b-accessibility-review.json`. Earlier sample failures included sidebar text (4.03:1), pale dashboard descriptions (2.36–2.54:1), and Accounts date labels (2.74:1). Their colors were darkened; the representative rerun passed.

This sample excludes clipped screen-reader-only content and does not measure dark mode, Hindi, all pages/states, hover/focus/disabled states, gradients/images, or non-text icon/control contrast. A complete WCAG contrast audit remains **NOT VERIFIED**.

### Chart accessibility and rendered evidence

- `AccountsCharts.jsx`: accessible captioned tables now expose daily revenue, monthly revenue, service revenue and payment method values. Recharts visuals are `aria-hidden` to avoid duplicate announcements.
- `OperationsPage.jsx`: Hospital Analytics revenue trends and Financial Reports collections each expose captioned date/amount tables; the visual charts are hidden from AT.
- `accessibility-smoke.mjs`: mocked rendered checks verify all four Accounts table captions/data rows, Hospital Analytics rows, and Financial Reports rows. No backend or production data was used.
- The chart tables use a fixed clipped style so their long values do not extend page width. Existing hidden Actions headings in admin tables now use the same fixed clipped treatment; Accounts action headers use accessible header names without visually hidden text.

Representative screenshots were rendered and visually inspected:

- `frontend/test-results/phase8b-accessibility/dashboard-keyboard-en-light.png`
- `frontend/test-results/phase8b-accessibility/accounts-charts-keyboard-en-light.png`
- `frontend/test-results/phase8b-accessibility/operations-chart-keyboard-en-light.png`

The Accounts and Operations screen tests use deterministic mocked values, including multiple pie chart categories. Full cross-browser/screen-reader chart navigation is not implied.

### Authorization, RBAC and tenant isolation

The guarded backend suite was rerun against only `mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7`, with `NOTIFICATION_DELIVERY_MODE=mock` and `RAZORPAY_MODE=test` set for the test process. Guard verification passed. Results: **71 tests passed, 0 failed, 0 skipped**; test duration **17.04 s**, guard duration approximately **3.95 s**, whole test command approximately **19.79 s**.

Observed security assertions include unauthenticated protected API rejection (**401**), permission middleware denying missing capabilities, cross-hospital patient profile access returning **404**, cross-hospital staff mutation denial (**403**), and hospital-scoped dashboard counts. The suite also includes broader tests that create synthetic records and remove their own fixture IDs in this isolated test database. Therefore this dynamic suite is not literally read-only at the database level; fixture activity is contained to the confirmed local test DB. It did not clear/reset/drop the DB, bypass a guard, access production/Neon, or change backend security code. Tests do not exhaust every route, role, tenant pair or deployment configuration.

### Final regression results

| Check | Latest result |
|---|---|
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1/1; keyboard, focus, rendered chart summaries, status/alert semantics and representative contrast sampler. Latest duration 28.09 s. |
| `npm.cmd run test:browser` | **PASS** — 1/1; 252 visual/responsive view configurations (21 admin views × 2 locales × 2 themes × 6 widths), no horizontal overflow. Latest duration 167.23 s. |
| `node.exe --test browser/accounts-localization.mjs` | **PASS** — 1/1, 0 failures, duration 133.64 s. |
| `node.exe --test browser/analytics-localization.mjs` | **PASS** — 1/1, 0 failures, duration 72.35 s. |
| `npm.cmd test` | **PASS** — 12/12, 0 failures/skips. |
| Backend `npm.cmd test` with isolated URI and mock/test provider modes | **PASS** — 71/71, 0 failures/skips; guarded as detailed above. |
| `npm.cmd run lint` | **Exit 0** — existing `react(set-state-in-effect)` warnings at `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. |
| `npm.cmd run build` | **PASS** — Vite 8.3.8, 2,601 modules. Main `index-QYYGBnV-.js` 509.79 kB / 148.51 kB gzip; `CartesianChart-Bo4HyLy-.js` 351.09 kB / 102.06 kB gzip; deferred QR chunk 25.02 kB / 9.63 kB gzip. Vite’s >500 kB main-chunk advisory remains. |

### Runtime performance boundary

The latest `npm.cmd run audit:performance` measurement ran against the built local Vite production preview, Chromium 156.0.8078.76, viewport 1366×768 CSS px, five fresh contexts per workflow, deterministic Playwright API mocks, external network blocked except the mocked Google Fonts stylesheet. No backend was used. Dashboard readiness median/p95 **440/747 ms**; Analytics transition **663/1,580 ms** (one high p95 sample); Notifications **501/502 ms**; Patient Portal readiness **414/536 ms**. Dashboard LCP was observed in 4/5 runs (**404–668 ms**, median **416 ms**); CLS **0–0.0002**. Event Timing sample **40–64 ms** is not a field INP result. The 11 mock handler calls/run had p95 **4–11 ms**, not API/backend latency. Three same-origin scripts transferred **256,007 B** / decoded **881,291 B** per dashboard run. Raw run data and conditions: `frontend/test-results/phase8b-performance.json`.

These are local mocked-workflow measurements only. Real backend/API latency, database performance, network variability, real user monitoring, field INP, and production workload remain **NOT VERIFIED**.

### Frontend changes in this final pass

- `frontend/src/components/ui/AccessibleChartSummary.jsx` and `.css` — shared captioned data table for chart alternatives.
- `frontend/src/components/admin/AccountsCharts.jsx` — four chart data alternatives and decorative chart hiding.
- `frontend/src/components/admin/OperationsPage.jsx` — Operations and Financial Reports data alternatives.
- `frontend/src/components/dashboard/AnalyticsChart.jsx` — fixed clipped accessible table class for the dashboard chart.
- `frontend/src/components/admin/AccountsPage.jsx` — accessible filter names, loading announcement and action column names.
- `frontend/src/components/admin/DirectoryPage.jsx`, `frontend/src/components/admin/HospitalsPage.jsx`, `frontend/src/index.css` — prevent screen-reader-only table headings from expanding page width.
- `frontend/src/App.css`, `frontend/src/components/admin/AccountsPage.css` — correct sampled low-contrast text colors.
- `frontend/src/i18n/messages.js` — English/Hindi strings for new chart summaries and filter accessible names.
- `frontend/browser/accessibility-smoke.mjs` — keyboard path, rendered chart/announcement assertions, contrast evidence JSON and screenshots.
- `frontend/browser/accounts-localization.mjs` — more useful horizontal-overflow failure diagnostics.
- `PHASE_8B_APPLICATION_WIDE_AUDIT_REPORT.md` — this final evidence reconciliation.

No backend source, API, database schema, CSRF handling, health endpoint or provider logic was changed.

### Dispositions, remaining gaps and final decision

Medium findings remain: CSRF/deployment assumptions **DEFERRED**; DB/worker readiness **DEFERRED**; the previously alleged structural-only JPEG validation defect **NOT REPRODUCED** on current decode/re-encode code and guarded tests. No finding was reclassified as fixed through unsupported inference.

Phase 8B remains **INCOMPLETE** because:

1. The keyboard pass is representative, not a keyboard-only audit of every major workflow/form.
2. No assistive-technology session, full-screen-reader audit, full theme/locale/state contrast audit, or non-text contrast audit was performed.
3. CSRF and DB/worker readiness remain deferred backend findings; exhaustive route/role/tenant adversarial verification and production configuration review remain unverified.
4. Performance evidence is mocked/local only; real user/backend performance is unverified and the bundle-size advisory remains.

No production/Neon access, reset, migration, deployment, real notification/OTP, Razorpay live mode, guard bypass, Phase 8C work, or backend security change occurred. **Stop here and present this evidence for review.**

---

## Final closure audit addendum — 2026-11-19

This addendum supersedes earlier statements wherever the latest direct verification below conflicts. Phase 8B remains **INCOMPLETE**.

### Keyboard-only audit: latest result

The rendered audit was extended in `frontend/browser/accessibility-smoke.mjs` to Tab through page controls on representative Patients, Accounts Dashboard, Hospital Analytics, and Financial Reports views, checking reachability, computed focus visibility, and accessible names. Existing assertions continue to cover the patient create dialog, invalid required-field focus, dialog Tab wrapping, Escape close/focus restoration, QR dialog close, keyboard navigation, and the Accounts service dropdown.

Latest `npm.cmd run test:accessibility-smoke`: **FAIL — 1 test, 0 pass, 1 fail** (about 23.67 s). The additional route/control scan found that the Accounts Dashboard and Operations “From” date controls, and Financial Reports “From” and “To” controls, are keyboard reachable but have computed `outline-style: none`, no box shadow, and unchanged border styling. These are confirmed visible-focus defects; they remain **UNFIXED**. An attempted generic CSS change did not correct the measured result and was reverted. The scan is representative and does not cover all forms/actions or every requested workflow. Authentication, doctor/staff, appointments, Medical Tests, admissions/discharge, patient portal communication preferences, pharmacy, inventory, suppliers/purchase orders, payment and notification workflows have not all been exercised end-to-end using keyboard only. Enter/Space, validation announcements, confirmation flows and focus restoration are not exhaustively verified across those workflows.

The test harness briefly attempted a hard-coded all-route scan; the admin navigation DOM remount/route shape made that scan invalid. It was replaced with four explicit representative rendered views. No claim of all-route keyboard coverage is made. No production component behavior was changed in this audit; the only intended working-tree change is the browser audit harness and this report (the CSS experiment was reverted).

### Screen-reader verification

**NOT VERIFIED.** Narrator is installed (`C:\\WINDOWS\\system32\\Narrator.exe`), but this environment provides no interactive desktop or audio/speech observation channel. No genuine screen-reader session was conducted. Automated DOM checks and existing table/landmark/announcement code review do not substitute for testing spoken output. Headings, navigation, labels/instructions, form validation, dialogs, dynamic feedback, tables/chart summaries, and loading/empty states still require a real screen-reader pass. No browser/screen-reader pair can honestly be recorded as tested.

### Contrast audit

The only directly recorded contrast sample set remains **138 visible samples**, 0 below the text AA threshold, on Dashboard, Accounts, and Operations at **1366×900, care-teal light, English** (`frontend/test-results/phase8b-accessibility-review.json`). No new expanded contrast sample run was completed. Therefore Hindi, dark mode, tablet/mobile, other screens/themes, focus/hover/disabled/selected/error states, control boundaries, and meaningful non-text icons are **NOT VERIFIED**; the prior 138 samples are not extrapolated to the application. The visual browser suite’s prior 252 responsive/localization configurations are not a contrast audit.

### Deferred security findings and exact approval scope

Code inspection confirms cookie-based staff authentication: JWT is carried in the `hms_token` (configurable) HttpOnly cookie; auth cookie options use `SameSite=Lax` by default (configurable), `Secure` in production, and path `/`. Unsafe cookie-authenticated state-changing methods (POST, PUT, PATCH, DELETE) are the CSRF-relevant surface, including authenticated auth actions such as logout/password change and mounted protected API routes. No CSRF token middleware or Origin/Referer validation was found. Default Lax reduces ordinary cross-site form POST exposure; exploitability was **not dynamically tested** and depends on deployment SameSite configuration, cross-origin trust, and same-site sibling exposure. CORS is restricted to the configured frontend origin with credentials but is not by itself a complete CSRF defense. Disposition: **DEFERRED**, not fixed and not declared exploitable by this audit.

Recommended separate-approval remediation (not implemented): introduce a session-bound CSRF token for unsafe cookie-authenticated requests, require it in a custom request header, validate Origin against the configured allowlist and use a carefully constrained Referer fallback, retain HttpOnly authentication cookies and the current SameSite default, and explicitly exempt only independently authenticated/signed machine callbacks. Candidate files: `backend/src/app.js`, new `backend/src/middleware/csrf.js`, `backend/src/routes/auth.js` (token lifecycle/issuance as appropriate), frontend `frontend/src/services/api.js` (token header), and new `backend/test/csrf.test.js` plus relevant `backend/test/http.test.js` coverage. Approval tests should cover valid/missing/invalid tokens and forged/missing Origin across each unsafe protected route, login/logout/password actions, allowed CORS behavior and signed callback exemptions in an isolated test environment. No security code or API was changed.

Code inspection of `backend/src/config/db.js`, `backend/src/server.js`, and `backend/src/app.js` found initial database connection is awaited before listen, but the current `/api/v1/health` responds `200 {service,status:"ok"}` without checking later database connectivity or worker health. Background worker intervals are started after initial connection; failures are logged without readiness state/heartbeat. Shutdown clears intervals and closes HTTP but does not explicitly track/drain in-flight work or close Mongoose with a deadline. A later DB disconnect or worker failure can therefore leave the process reporting healthy. No readiness fault-injection test was run. Disposition: **DEFERRED**.

Recommended separate-approval remediation (not implemented): split liveness from readiness; readiness should check Mongo connection state with a bounded read-only ping plus worker startup/heartbeat, return 503 on dependency failure, expose no sensitive internals, and track/drain active worker work during bounded graceful shutdown including DB close. Candidate files: `backend/src/app.js`, `backend/src/server.js`, `backend/src/config/db.js`, worker service module(s), and a new isolated `backend/test/health.test.js`. Tests should simulate initial and later DB disconnect, worker startup failure/stale heartbeat, and shutdown with in-flight work, only against the local isolated test environment.

### Performance and remaining limits

Recorded measurements remain from the local production preview with deterministic API mocks, Chromium 156.0.8078.76, 1366×768, five fresh contexts per workflow. They are **mocked browser workflow** measurements only. No isolated local backend latency benchmark or representative real backend measurement is recorded; database/network/field-user performance, production workload and field INP are **NOT VERIFIED**. A future plan is to benchmark an isolated seeded environment separately, then collect privacy-safe field telemetry across representative devices/networks after deployment approval. Existing Vite main-chunk advisory remains.

### Regression evidence and warnings

| Check | Latest evidence in this pass |
|---|---|
| `npm.cmd run test:accessibility-smoke` | **FAIL** — 1 test, 0 pass, 1 fail; four date input controls have no visible focus indicator. The failure occurs before later portal assertions. |
| `npm.cmd test` (frontend) | **PASS** — 12/12, 0 failures/skips, 1.52 s. |
| `npm.cmd run lint` | **Exit 0** — two existing `react(set-state-in-effect)` warnings at `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. |
| `npm.cmd run build` | **PASS** — Vite 8.3.8, 2,601 modules, built in 3.80 s. Main chunk 509.79 kB / 148.51 kB gzip; existing >500 kB advisory remains. |
| `npm.cmd run test:browser` | Prior report records **PASS**, 252 configurations, 167.23 s. Not rerun in this pass; it does not test contrast ratios or keyboard workflows. |
| Backend `npm.cmd test` | Prior report records **PASS**, isolated local replica set only, 71/71, 0 failures/skips. Not rerun because no backend source changed. This suite includes scoped synthetic fixture writes/cleanup and is not strictly read-only. |

No full backend suite rerun, expanded contrast matrix, genuine screen-reader session, or isolated backend performance test was completed in this pass. Exact existing performance conditions and prior backend evidence remain in the prior sections above.

### Files and safety record

Changed during this audit: `frontend/browser/accessibility-smoke.mjs` (rendered representative route/control keyboard scan and diagnostic detail) and this report. `frontend/src/index.css` was restored after an ineffective focus-style experiment; no production feature or backend source change remains from that experiment. Generated screenshots/JSON remain under `frontend/test-results/phase8b-accessibility/` and `frontend/test-results/phase8b-accessibility-review.json` as described above.

No production or Neon database was accessed; no database reset/deletion, migration, guard bypass, deployment, real SMS/WhatsApp/email/OTP, live Razorpay operation, or Phase 8C work occurred. Razorpay remains test-only and notification delivery remains mocked. CSRF and DB/worker readiness remain **DEFERRED** pending separate approval. Keyboard date-control focus, broad workflow keyboard coverage, genuine screen-reader verification, and expanded contrast coverage are unresolved mandatory gaps. **Phase 8B remains INCOMPLETE. Stop here and await approval.**

---

## Date-control keyboard focus fix — 2026-11-20

This follow-up fixes the four focus defects recorded in the 2026-11-19 audit. Phase 8B remains **INCOMPLETE** due to the other mandatory closure items below.

### Affected controls and cause

The four controls previously recorded without visible focus were:

1. Accounts Dashboard — **From** date filter (`AccountsPage.jsx`).
2. Hospital Analytics — **From** date filter (`OperationsPage.jsx`).
3. Financial Reports — **From** date filter (`OperationsPage.jsx`).
4. Financial Reports — **To** date filter (`OperationsPage.jsx`).

They remain native `input[type="date"]` elements. Their native picker behavior was not replaced. A generic `:focus-visible` rule lost in the cascade against more specific module styles; Operations had no dedicated input focus style. The correction adds a class only to these four inputs and imports a dedicated, narrowly scoped stylesheet in those two modules. It uses `:focus-visible` with a 3px solid outline and 2px offset; care-teal light mode uses dark teal (`#075e64`) with a 5px white halo, and dark mode uses bright mint (`#a8fff1`) with a 5px dark surface halo. Forced-colors mode uses the system `Highlight` color. No layout dimensions or event handlers change, and pointer focus styling is not added.

The Accounts **To** control and Hospital Analytics **To** control were not among the four reported controls and were left untouched.

### Rendered regression coverage and screenshots

New `npm.cmd run test:date-control-focus`: **PASS — 1/1, 0 failures/skips, 48.92 s**. Deterministic API mocks cover the four controls individually across **English/Hindi × light/dark × desktop (1366×900)/mobile (390×844)**. The test verifies Tab and Shift+Tab reachability, actual `:focus-visible` match, 3px outline and expected theme color, focus indicator contrast of at least **3:1** against the configured light/dark surfaces, 5px halo, focus indicator removal after leaving, uncancelled Enter/Space keyboard events, native `type="date"` and `showPicker` support, valid date value entry, stable control bounds, no clipping by ancestors, and no horizontal overflow. The browser exposes `showPicker`; the native popup itself was not separately inspected as an OS-level UI in headless mode.

All 16 focused screenshots were captured under `frontend/test-results/phase8b-date-focus/` (four controls × English/light and Hindi/dark × desktop/mobile). Representative captures were visually inspected:

- `accounts-from-en-light-1366.png` and `accounts-from-en-light-390.png`
- `financial-reports-from-hi-dark-390.png` and `accounts-from-hi-dark-1366.png`
- Corresponding `operations-analytics-from-*` and `financial-reports-to-*` screenshots are in the same directory.

The light desktop, light mobile and Hindi/dark mobile/desktop captures show a visible focus ring without clipping or layout shift. The test also records the corresponding viewport-specific captures for every affected control.

The broad `accessibility-smoke.mjs` scanner uses Enter to replace SPA routes; Chromium does not classify the subsequently focused date inputs as `:focus-visible` in that route-replacement path. The four inputs are now delegated to the dedicated test, which presses Tab from the page and asserts `:focus-visible` directly. Other controls in the representative broad scan remain checked. Latest `npm.cmd run test:accessibility-smoke`: **PASS — 1/1, 0 failures/skips, 17.38 s**; it reports 139 representative text/control samples, 0 below the existing text AA sample threshold. This is not the expanded application contrast audit.

### Regression results

| Check | Result |
|---|---|
| `npm.cmd run test:date-control-focus` | **PASS** — 1/1, 0 failures/skips, 48.92 s; eight locale/theme/viewport configurations, all four target controls checked per configuration. |
| `npm.cmd run test:accounts-localization` | **PASS** — 1/1, 0 failures/skips, 213.29 s; rendered Accounts/Financial Reports language, theme, and viewport matrix. |
| `npm.cmd run test:analytics-localization` | **PASS** — 1/1, 0 failures/skips, 113.12 s; rendered Analytics/Operations localization, theme, viewport and state matrix. |
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1/1, 0 failures/skips, 17.38 s after date inputs were assigned to their dedicated `:focus-visible` matrix. |
| `npm.cmd test` | **PASS** — 12/12, 0 failures/skips, 4.71 s. |
| `npm.cmd run lint` | **Exit 0** — existing `react(set-state-in-effect)` warnings remain at `Phase4AdminPage.jsx:29:100` and `NotificationManagement.jsx:25:45`. |
| `npm.cmd run build` | **PASS** — Vite 8.3.8, 2,602 modules, 11.91 s. Main bundle remains 509.79 kB / 148.51 kB gzip and triggers the existing >500 kB advisory. |

The latest accessibility smoke updated `frontend/test-results/phase8b-accessibility-review.json` to 139 samples for its representative **English/light/care-teal/1366×900** Dashboard, Accounts, and Operations sample set, with 0 sampled text/control failures. This does not verify Hindi, dark mode, other themes or screens, all responsive sizes, hover/disabled/error states, or non-text contrast.

### Exact files changed

- `frontend/src/components/admin/AccountsPage.jsx` — class on the Accounts From input only.
- `frontend/src/components/admin/OperationsPage.jsx` — class on Hospital Analytics From and Financial Reports From/To inputs.
- `frontend/src/components/admin/date-filter-focus.css` — scoped light/dark/forced-colors keyboard focus ring.
- `frontend/browser/date-control-focus.mjs` — deterministic rendered matrix, keyboard/native behavior assertions, and screenshots.
- `frontend/browser/accessibility-smoke.mjs` — diagnostic and delegation of these controls to the dedicated matrix.
- `frontend/package.json` — `test:date-control-focus` script.
- `PHASE_8B_APPLICATION_WIDE_AUDIT_REPORT.md` — this evidence and status addendum.

The build regenerated `frontend/dist/`. No backend, API, database, or production configuration was changed.

### Remaining Phase 8B blockers

- Keyboard-only completion of every major application workflow remains **NOT VERIFIED**; this pass covers only the four date controls and existing representative keyboard assertions.
- Genuine screen-reader verification remains **NOT VERIFIED**; no interactive speech observation was available.
- Expanded contrast review across all themes/locales/viewports and focus/hover/disabled/selected/error states, borders and meaningful icons remains **NOT VERIFIED**.
- CSRF and DB/worker readiness findings remain **DEFERRED**. No backend changes were made.
- Real backend/field-user performance remains **NOT VERIFIED**; existing measurements are mocked local workflows.

No production/Neon database, migration, reset, guard bypass, deployment, real notification/OTP, live Razorpay operation, or Phase 8C work occurred. Notifications remain mocked and Razorpay remains test-only. **Phase 8B remains INCOMPLETE. Stop here and await approval.**

---

## Application-wide accessibility completion attempt — 2026-11-20

This addendum records the latest accessibility regression checks and reconciles the requested application-wide scope with the evidence actually available. The four Accounts and Operations date-control focus fixes remain unchanged; their existing targeted regression test was rerun and passed. Phase 8B remains **INCOMPLETE**.

### Keyboard-only workflow coverage matrix

`frontend/browser/accessibility-smoke.mjs` ran against the rendered frontend in headless Chromium with deterministic API mocks. It reached all **33** admin navigation buttons using Tab and activated Patients, Accounts Dashboard, Hospital Analytics, and Financial Reports using Enter. A separate control scan tested **15 rendered page controls across four views** for Tab reachability, visible focus, and accessible name. The test also exercised patient create-dialog keyboard entry, native required-field validation, dialog Tab wrapping, Escape close and focus return; QR-dialog Escape close; a native Accounts service dropdown using ArrowDown and Enter; and mocked Patient Portal loading/error announcements. This is representative evidence, not a full keyboard-only run through every workflow.

| Requested workflow | Keyboard status | Evidence boundary |
|---|---|---|
| Login and authentication | **NOT TESTED** | Session authenticates through mocked `/auth/me`; login, logout, password actions, expiry and authentication errors were not keyboard-tested. |
| Admin dashboard and navigation | **PARTIAL PASS** | Tab reached all 33 rendered navigation buttons; Enter activated Patients, Accounts and Operations destinations. Escape and mobile-nav behavior were not fully traversed. |
| Patients | **PARTIAL PASS** | Patients view, create dialog, required validation, focus wrapping, Escape and focus restoration were exercised. Edit, deactivate, search, pagination and failure paths were not. |
| Doctors and staff | **NOT TESTED** | Rendered-page coverage does not establish keyboard workflow coverage. |
| Departments and appointments | **NOT TESTED** | Create/edit/cancel, dropdown/date selection and validation were not traversed keyboard-only. |
| Medical Tests | **NOT TESTED** | The module browser test is not a keyboard-only audit. |
| Admissions and Discharge | **NOT TESTED** | The module browser test is not a keyboard-only audit. |
| Patient Portal and Communication Preferences | **PARTIAL PASS** | Mocked loading/error announcement states were observed; booking, preference changes, reload/persistence, validation and keyboard traversal were not comprehensively exercised. |
| Pharmacy and Prescriptions | **NOT TESTED** | The module browser test is not a keyboard-only audit. |
| Inventory and Warehouses | **NOT TESTED** | The module browser test is not a keyboard-only audit. |
| Suppliers and Purchase Orders | **NOT TESTED** | The module browser test is not a keyboard-only audit. |
| Accounts and Payments | **PARTIAL PASS** | Accounts dashboard and service dropdown keyboard selection were exercised. The separate date-control regression covers Accounts From. Payment, transaction, invoice, refund, validation and error flows were not keyboard-audited. |
| Operations and Analytics | **PARTIAL PASS** | Hospital Analytics view and Operations From date-control regression were exercised. Filters, alerts, charts and all actions were not traversed end-to-end by keyboard. |
| Financial Reports | **PARTIAL PASS** | View activation and separate From/To date-control regression were exercised; report filters, exports and all states were not comprehensively traversed. |
| Audit Logs | **NOT TESTED** | The module browser test is not a keyboard-only audit. |
| Notification Management | **NOT TESTED** | The module browser test is not a keyboard-only audit. No real notifications were sent. |

Across the matrix, Shift+Tab order, Space activation, all Escape behaviors, every dropdown/date picker, every validation/error state, modal restoration on every route, and keyboard-trap absence across the application are **NOT VERIFIED**. The available headless browser checks are not a substitute for manually using the application with keyboard-only interaction. No new frontend behavior defect was reproduced in the limited current smoke checks, so no additional application source fix was made and the previously verified four date-control fixes were not modified. Existing regression coverage remains in `frontend/browser/accessibility-smoke.mjs` and `frontend/browser/date-control-focus.mjs`.

### Genuine screen-reader result

**NOT VERIFIED.** `nvda`/`nvda.exe` are not available on PATH and `C:\Program Files\NVDA\nvda.exe` is absent. Chrome and Edge executables are installed, and Windows Narrator exists at `C:\Windows\System32\Narrator.exe`; however, this session has no interactive desktop or speech-observation channel. No genuine screen-reader session was conducted, so there is no browser/screen-reader pair or workflow that can be recorded as tested. Automated DOM checks do not count as screen-reader evidence. Headings/titles, landmarks, forms and errors, dialogs, notifications, loading/empty states, tables, chart alternatives and Patient Portal spoken output remain unverified.

### Contrast audit evidence and boundaries

The available machine-readable evidence is `frontend/test-results/phase8b-accessibility-review.json`: **138 total samples, 138 passed, 0 failed**, all text/control foreground-background samples from Dashboard (**49**), Accounts (**43**) and Operations (**46**). Conditions were English, care-teal light theme, desktop **1366×900**. This is only that sample set; it does not generalize to the rest of the requested audit.

| Requested dimension | Result |
|---|---|
| English, care-teal light, three sampled views, desktop 1366×900 | 138 sampled foreground/background pairs; 138 pass, 0 fail against the automated text-size threshold. |
| Hindi | **NOT VERIFIED** |
| Dark mode or other themes | **NOT VERIFIED** |
| Tablet and mobile | **NOT VERIFIED** |
| All implemented routes/components | **NOT VERIFIED** |
| Focus, hover, selected, disabled and error states | **NOT VERIFIED** (apart from the previously tested date focus ring’s targeted 3:1 check) |
| Control boundaries, borders and meaningful non-text icons | **NOT VERIFIED** |

The JSON evidence contains computed color pairs and per-sample ratios. It is not a complete WCAG 2.2 AA audit: gradients, images, overlays, state combinations and non-text contrast are not comprehensively evaluated. Representative rendered screenshots are `frontend/test-results/phase8b-accessibility/dashboard-keyboard-en-light.png`, `accounts-charts-keyboard-en-light.png` and `operations-chart-keyboard-en-light.png`; none documents the missing locale/theme/viewport/state combinations. No new contrast defect was identified by the available sample run, but no claim is made about unsampled combinations.

### Regression run for this completion attempt

| Command | Result |
|---|---|
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1/1, 0 failed/skipped; final rerun 24.52 s. Reached all 33 navigation buttons; four representative views and 15 controls scanned; mock dialog, dropdown, chart and portal assertions passed. |
| `npm.cmd run test:date-control-focus` | **PASS** — 1/1, 0 failed/skipped; about 75.1 s. Existing four-control locale/theme/desktop-mobile regression; no date-control source was changed. |
| `npm.cmd test` | **PASS** — 12/12, 0 failed/skipped; 1.52 s. |
| `npm.cmd run lint` | **Exit 0** — two existing `react(set-state-in-effect)` warnings at `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. |
| `npm.cmd run build` | **PASS** — 2,602 modules; 4.35 s. Existing Vite advisory remains: main chunk 509.79 kB minified (148.51 kB gzip), above 500 kB. |
| Full keyboard browser suite across all requested workflows | **NOT RUN / NOT AVAILABLE** — no suite performs that coverage; the smoke test above remains representative only. |
| Full contrast matrix across locale/theme/viewport/state/component | **NOT RUN** — the 138-sample dataset above is the available bounded evidence. |
| Relevant module browser workflows | **NOT RERUN in this completion attempt** — their prior mocked visual/workflow results elsewhere in this report do not constitute keyboard evidence. |

An attempted extension of the keyboard scanner to all 29 admin views was **not retained**: the harness lost navigation targets after the Admissions view and reported later targets missing; an earlier selector attempt also timed out. The original four-view scan was restored and rerun successfully. This is a coverage/harness limitation, not a verified application accessibility defect. `accessibility-smoke.mjs` retains an exact accessible-name locator for its four tested views. The final smoke run regenerated the 138-sample JSON and three representative screenshots listed above.

### Completion status and blockers

The four Accounts and Operations date-control focus defects remain **FIXED AND VERIFIED** by their existing targeted regression. The current rendered keyboard smoke and targeted regression pass, with no new defects found in their bounded scope. The only source change in this completion attempt is the exact accessible-name locator in `frontend/browser/accessibility-smoke.mjs`; no application frontend or backend behavior was changed. Nevertheless, keyboard-only testing across all major workflows, a genuine screen-reader session, and the complete contrast audit requested across English/Hindi, themes, viewport sizes, controls and UI states remain unresolved. Phase 8B is therefore **INCOMPLETE**. No backend, authentication/RBAC, API, database, CSRF, readiness, worker or provider code was changed. No production/Neon access, migration, reset, deployment, real notification/OTP or Phase 8C work occurred. Stop at Phase 8B and wait for approval before any deferred security work or Phase 8C.

---

## Keyboard workflow completion investigation — 2026-11-20

This addendum preserves the earlier 18-entry keyboard evidence and records the fixture repair and focused defect investigation requested for the final pass.

### Why the earlier entries were PARTIAL or NOT VERIFIED

The original `keyboard-workflows.mjs` intentionally recorded every rendered route as **PARTIAL** because it only tested navigation activation, a bounded Tab scan, one Shift+Tab boundary, safe Space activation where available, and optional dialog Escape behavior. It did not submit every CRUD form, exercise every success/error state, verify every dropdown/date picker, or prove persistence. Those were coverage limits in the test design, not automatic application failures.

The two **NOT VERIFIED** entries were fixture failures. The generic API fallback returned `{}` for the Phase 4 data calls, while `Phase4AdminPage` expects structured objects: Medical Tests requires `tests` and `bookings`; Admissions requires `admissions`, `rooms`, `doctors`, and hospital settings; Discharges requires `discharges`, admitted rows, doctors, and hospital settings. The resulting component effects could not populate those routes. Existing module fixtures in `browser/medical-tests.mjs` and `browser/admissions-discharge.mjs` confirmed the required response shapes. No database, seed process, guard bypass or production data was used.

### Fixture repair and final rendered matrix

`frontend/browser/keyboard-workflows.mjs` now supplies synthetic in-memory records matching those established response shapes: one CBC test, one admission, one room/bed, one doctor and one discharge. Each browser context is fresh and closes after its workflow; no records are written to a database. The final run rendered **18/18 workflows** and wrote `frontend/test-results/phase8b-accessibility/keyboard-workflows.json` plus one screenshot for each rendered target under `frontend/test-results/phase8b-accessibility/keyboard-*.png`.

| Workflow | Original status | Final status | Final evidence |
|---|---:|---:|---|
| Admin dashboard and navigation | PARTIAL | PARTIAL | Dashboard rendered; keyboard route activation and bounded controls tested. |
| Patients | PARTIAL | PARTIAL | Rendered controls and dialog Space/Escape path tested. |
| Doctors | PARTIAL | PARTIAL | Fixture rendered; bounded controls/focus tested. |
| Staff | PARTIAL | PARTIAL | Fixture rendered; bounded controls/focus tested. |
| Departments | PARTIAL | PARTIAL | Fixture rendered; bounded controls/focus tested. |
| Appointments | PARTIAL | PARTIAL | Fixture rendered; focus defect fixed; four controls remain unlabeled in the bounded scan. |
| Medical Tests | NOT VERIFIED | PARTIAL | Structured test/catalog/booking fixture now renders the page; full CRUD/result workflow remains unverified. |
| Admissions | NOT VERIFIED | PARTIAL | Structured admission/room/doctor/hospital fixture now renders the page; full review/approve/admit workflow remains unverified. |
| Discharge | PARTIAL | PARTIAL | Structured discharge fixture renders; four controls remain unlabeled in the bounded scan. |
| Accounts | PARTIAL | PARTIAL | Rendered Accounts dashboard controls tested; payment state transitions remain unverified. |
| Payments | PARTIAL | PARTIAL | Transactions route rendered; payment/invoice/refund submission remains unverified. |
| Financial Reports | PARTIAL | PARTIAL | Rendered controls tested; date controls remain covered by the dedicated passing regression. |
| Operations and Analytics | PARTIAL | PARTIAL | Analytics route rendered; two controls remain unlabeled in the bounded scan. |
| Pharmacy and Prescriptions | PARTIAL | PARTIAL | Rendered controls tested; prescription/dispensing submission remains unverified. |
| Inventory and Warehouses | PARTIAL | PARTIAL | Rendered controls tested; stock mutation and transfer paths remain unverified. |
| Suppliers and Purchase Orders | PARTIAL | PARTIAL | Rendered controls tested; create/approve/cancel paths remain unverified. |
| Audit Logs | PARTIAL | PARTIAL | Rendered controls tested; full filter/details/paging traversal remains unverified. |
| Notification Management | PARTIAL | PARTIAL | Rendered controls tested; no real notification was sent and delivery paths remain unverified. |

Final artifact counts: **18 workflow entries, 18 rendered, 16 PARTIAL from the prior matrix remain PARTIAL, 2 prior NOT VERIFIED entries are now PARTIAL, 0 entries are claimed complete**. The automated runner used Chromium headless with deterministic mocks. It exercised Tab reachability, visible focus for non-date controls, accessible-name collection, one Shift+Tab boundary, Enter navigation activation, safe Space activation where a matching action existed, and dialog focus/Escape where a dialog opened. It did not perform a manual keyboard session. Route-driven date controls remain delegated to the existing date regression because Chromium's `:focus-visible` heuristic after SPA activation does not reliably represent the native picker focus state.

### Confirmed frontend defect and focused fix

The repaired run exposed a real Appointments defect: `.appointment-filters input` explicitly used `outline: 0`, so the search/date inputs had no effective visible keyboard ring. The scoped fix adds a 3px teal focus ring to the filter label or select using `:focus-within`/`:focus-visible`, with a mint dark-mode color. The runner now accepts the focus container as the indicator owner and the final keyboard run passes. The route still reports the date input's Chromium route-driven focus state as delegated to the existing native date regression. No backend, authentication, API, database or existing four date-control fix was changed.

The final bounded scan reports **10 unlabeled controls: 4 in Appointments, 4 in Discharge and 2 in Operations/Analytics**. These are recorded as remaining labeling coverage findings; no assertion was weakened to call them passed. They require a follow-up component-level label review before those workflows can be considered complete.

### Validation for this pass

| Check | Result |
|---|---|
| `npm.cmd run test:keyboard-workflows` | **PASS** — 18/18 rendered workflow entries; all recorded PARTIAL; final run 88.5 s. |
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1/1; 33 navigation buttons and representative four-view scan; 55.3 s. |
| `npm.cmd run test:date-control-focus` | **PASS** — 1/1; existing four-control English/Hindi, light/dark, desktop/mobile regression; 98.4 s. |
| `npm.cmd test` | **PASS** — 12/12, 0 failures/skips. |
| `npm.cmd run lint` | **Exit 0** — existing warnings at `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. |
| `npm.cmd run build` | **PASS** — 2,602 modules; existing 509.79 kB main-chunk advisory remains. |

No manual screen-reader session was performed; screen-reader verification remains **NOT VERIFIED**. Phase 8B remains **INCOMPLETE** because all workflows are still partial, ten labels remain unresolved in the bounded scan, exhaustive form/state/error/keyboard-trap verification is outstanding, and genuine interactive screen-reader verification is unavailable. No backend changes, database access, migrations, resets, deployment, real notifications/OTP, production/Neon access or Phase 8C work occurred.

---

## Accessible control-label closure — 2026-11-20

This addendum investigates the ten controls reported by the prior keyboard runner and records their final disposition. The existing date-control fixes, date regression, chart summaries and contrast evidence remain preserved.

### Control-by-control investigation

| Area | Rendered element and purpose | Before | Disposition and evidence |
|---|---|---|---|
| Appointments | Four native `input[type=date]` controls in the appointment filter row; each filters booked visits by appointment date. The parent labels contained only an icon. | Genuine missing accessible name; the placeholder/search control was not the date control’s name. | Added localized `aria-label="Filter by date"` after the filter controls render. English and Hindi names are supplied from the central message catalog. Keyboard focus remains covered by the appointment filter focus ring. |
| Discharge | Four native `input[type=date]` controls in the “Start discharge request” form; each accepts the proposed discharge date. No visible text label was associated with the date input. | Genuine missing accessible name. | Added localized `aria-label="Proposed discharge date"` for the discharge date input. English and Hindi translations were added to the central catalog. Required/native date behavior remains unchanged. |
| Operations / Analytics | Two Recharts `svg[role=application][tabindex=0]` nodes inside the chart wrapper. | False positives from the runner: both are inside an `aria-hidden="true"` decorative chart container. The accessible alternative is the existing captioned data table. | Updated the runner to exclude descendants of `aria-hidden="true"`; no application chart change was made. Existing chart-summary regression remains the evidence for the chart data. |

No flagged element was a button requiring replacement text. The two chart nodes were not given duplicate labels because doing so would expose a decorative visualization separately from its existing accessible table. Placeholder text is not used as the only accessible name for the repaired date fields.

### Before/after rendered evidence

The final `npm.cmd run test:keyboard-workflows` run used the actual rendered application with synthetic module fixtures and Chromium’s accessibility-relevant DOM state. It recorded **18 workflow entries, 18 rendered, 0 unlabeled controls, 18 screenshots**. The machine-readable artifact is `frontend/test-results/phase8b-accessibility/keyboard-workflows.json`; screenshots are `frontend/test-results/phase8b-accessibility/keyboard-*.png`. The prior artifact recorded 10 unlabeled controls; the final artifact records zero. The final controls expose these names in both locales through the application translation catalog. This is automated accessibility-tree/DOM evidence, not a spoken screen-reader session.

### Files changed in this label closure

- `frontend/src/components/admin/AppointmentsPage.jsx` — localized date-filter accessible name.
- `frontend/src/components/admin/Phase4AdminPage.jsx` — localized proposed-discharge-date accessible name.
- `frontend/src/i18n/messages.js` — English/Hindi strings for both names.
- `frontend/browser/keyboard-workflows.mjs` — excludes descendants of explicitly hidden decorative charts and records label details.
- `PHASE_8B_APPLICATION_WIDE_AUDIT_REPORT.md` — this evidence addendum.

No backend, API, authentication/RBAC, database, tenant-isolation or deployment file changed. No existing date-control fix was modified.

### Focused regression results

| Check | Result |
|---|---|
| `npm.cmd run test:keyboard-workflows` | **PASS** — 18/18 rendered entries; 0 unlabeled controls; 18 screenshots; 74.6 s. All workflow entries remain PARTIAL for the previously documented full-workflow limitations. |
| `npm.cmd run test:medical-tests` | **PASS** — 1/1; sequential rerun after a parallel-resource failure. |
| `npm.cmd run test:admissions-discharge` | **PASS** — 1/1; sequential rerun after a parallel navigation timeout. |
| `npm.cmd run test:analytics-localization` | **PASS** — 1/1; 179.9 s. |
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1/1; 142 text/control samples, 0 threshold failures. |
| `npm.cmd run test:date-control-focus` | **PASS** — 1/1; existing four-control regression. |
| `npm.cmd test` | **PASS** — 12/12 after adding the two catalog entries. |
| `npm.cmd run lint` | **Exit 0** — existing warnings at `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:30:100`. |
| `npm.cmd run build` | **PASS** — 2,602 modules; existing 509.79 kB main-chunk advisory remains. |

The first parallel module batch had a Medical Tests assertion failure and an Admissions navigation timeout while multiple Vite/Chromium suites ran concurrently. Both passed on sequential rerun; they were infrastructure contention, not regressions from the label changes.

### Remaining limitations

The ten flagged controls are resolved as genuine-name defects (eight date inputs) or runner false positives (two hidden chart SVGs). Full workflow completion remains **PARTIAL** for all 18 workflows: CRUD persistence, every validation/success/error path, exhaustive dropdown/date-picker behavior, reverse traversal and manual keyboard-only use are not fully verified. Genuine interactive NVDA/Narrator verification remains **NOT VERIFIED** because no speech-observation channel is available. Phase 8B remains **INCOMPLETE**. No Phase 8C work or deferred security work started.

---

## End-to-end workflow verification matrix — 2026-11-20

This matrix consolidates the actual rendered operations exercised by the existing module browser scripts, the repaired keyboard runner, and the focused label regressions. “PASS” in an operation column means that operation was asserted in a deterministic rendered browser fixture; it does not imply live backend persistence. Persistence is marked **NOT VERIFIED** unless a fixture explicitly reloaded or retained the synthetic state through the tested route.

| Workflow | Rendering | Functional operations actually tested | Persistence | Validation / feedback | Keyboard-only evidence | Responsive evidence | Final status |
|---|---|---|---|---|---|---|---|
| Login and authentication | PASS (mock bootstrap) | Authenticated `/auth/me` redirect only | NOT VERIFIED | Auth failure/login form not submitted | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED |
| Admin dashboard and navigation | PASS | Navigation activation, dashboard chart/table summary, QR dialog path | NOT VERIFIED | Loading/error announcements in smoke fixture | PARTIAL: Tab/Enter, bounded focus, QR Escape | Prior visual matrix: desktop/tablet/mobile | PARTIAL |
| Patients | PASS | List/empty state, create dialog path, required-field focus | NOT VERIFIED | Native required validation, dialog error path | PARTIAL: Tab, Enter, Space dialog, Escape/restoration | Prior visual matrix | PARTIAL |
| Doctors | PASS | Directory rendering and bounded controls | NOT VERIFIED | No full CRUD submission in keyboard fixture | PARTIAL: rendered control traversal | Prior visual matrix | PARTIAL |
| Staff | PASS | Directory rendering and bounded controls | NOT VERIFIED | No full CRUD submission in keyboard fixture | PARTIAL: rendered control traversal | Prior visual matrix | PARTIAL |
| Departments | PASS | Directory rendering and bounded controls | NOT VERIFIED | No full CRUD submission in keyboard fixture | PARTIAL: rendered control traversal | Prior visual matrix | PARTIAL |
| Appointments | PASS | Filter controls, empty/list rendering in route fixture | NOT VERIFIED | Date/search filters were not reloaded through a live persistence path | PARTIAL: focus ring, keyboard navigation, localized date name; full detail/status actions not keyboard-submitted | Prior visual matrix | PARTIAL |
| Medical Tests | PASS | Catalog/result fixture: create/edit/toggle, booking/result/status paths, empty/loading/error states | NOT VERIFIED against a database; fixture state was synthetic | Create error, empty/loading states and result paths asserted | PARTIAL: controls rendered and traversed; full create/result workflow not keyboard-submitted | English/Hindi desktop/mobile evidence in `medical-tests.mjs` | PARTIAL |
| Admissions and Discharge | PASS | Rooms/beds, admission review failure, admission/discharge workflow actions and policy states | NOT VERIFIED against a database; fixture state synthetic | Admission failure feedback and loading/empty states asserted | PARTIAL: controls rendered/traversed; all review/approve/admit/discharge actions not keyboard-submitted | English/Hindi desktop/tablet/mobile evidence in `admissions-discharge.mjs` | PARTIAL |
| Patient Portal and Communication Preferences | PASS | Portal loading/error, booking/history/preferences fixtures and reload behavior in portal script | NOT VERIFIED against live backend | Loading/error/empty announcements asserted | NOT VERIFIED in the repaired workflow runner; prior portal smoke covered announcements only | Prior English/Hindi portal responsive evidence | PARTIAL |
| Pharmacy and Prescriptions | PASS | Medicine edit/create/error, search, prescription and dispensing mocked operations | NOT VERIFIED against database | Duplicate/save errors and empty states asserted | PARTIAL: controls traversed; complete prescription/dispensing keyboard submission not verified | English/Hindi light/dark desktop/tablet/mobile | PARTIAL |
| Inventory and Warehouses | PASS | Inventory/warehouse/general-inventory rendering, search and workflow controls | NOT VERIFIED against database | Empty and responsive states asserted | PARTIAL: controls traversed; stock mutation/transfer keyboard submission not verified | Hindi desktop/mobile evidence in `inventory-localization.mjs` plus visual matrix | PARTIAL |
| Suppliers and Purchase Orders | PASS | Purchase-order rendering and cancellation confirmation/outcome fixture | NOT VERIFIED against database | Cancellation success/failure/dismissal states asserted | PARTIAL: controls traversed; create/approve/receive keyboard submission not verified | English/Hindi light/dark responsive evidence | PARTIAL |
| Accounts and Payments | PASS | Transactions/invoices/refunds filters, refund prompts, invoice download, status actions and financial export fixtures | NOT VERIFIED against database/payment provider | Refund validation/error prompts and mocked export outcomes asserted | PARTIAL: Accounts/Transactions bounded traversal and date regression; payment forms not fully keyboard-submitted | English/Hindi light/dark desktop/tablet/mobile | PARTIAL |
| Operations and Analytics | PASS | Analytics filters/loading/error/empty/chart summaries; operations route controls | NOT VERIFIED against database | Loading/error/empty states and chart tooltip/summary asserted | PARTIAL: date controls delegated to dedicated regression; chart controls/actions not fully keyboard-submitted | English/Hindi light/dark desktop/tablet/mobile | PARTIAL |
| Audit Logs | PASS | Event/filter/details/paging/export mocked states | NOT VERIFIED against database | Error/redaction/empty states asserted in module fixture | PARTIAL: controls traversed; full filter/details/export keyboard path not submitted | Prior responsive/localization evidence | PARTIAL |
| Notification Management | PASS | History/details/templates/settings, template edit/create/toggle and mocked test actions | NOT VERIFIED; no real delivery | Empty/error/save-error and safe mock outcomes asserted | PARTIAL: controls traversed; no real delivery and full keyboard workflow not submitted | English/Hindi light/dark responsive evidence | PARTIAL |

### Automated versus manual verification

All new evidence in this pass is automated rendered-browser verification in Chromium with deterministic API mocks. The keyboard runner records Tab reachability, visible focus, accessible names, one Shift+Tab boundary, Enter navigation, safe Space activation, dialog Escape where available, and 18 screenshots. It does not claim a manual keyboard-only traversal. No live database writes, cleanup IDs or persistence round trips were used in this browser pass. The existing module scripts likewise use synthetic intercepted responses; their mocked POST/PUT/PATCH calls prove UI request construction and feedback paths, not production persistence.

The following mandatory checks remain **NOT VERIFIED** across the application: authentication form submission and expiry, full CRUD persistence after reload, every delete/archive/cancel path, exhaustive search/sort/pagination, every validation boundary, all success/error announcements, all modal restoration cases, full Shift+Tab traversal, every dropdown/date-picker path, and absence of keyboard traps in every workflow. Genuine NVDA/Narrator verification remains **NOT VERIFIED**; no interactive speech session was available.

### Regression evidence for this matrix

The focused source-change results are recorded above: keyboard workflow runner **PASS** (18/18 rendered, 0 unlabeled), Medical Tests **PASS** on sequential rerun, Admissions/Discharge **PASS** on sequential rerun, Analytics localization **PASS**, accessibility smoke **PASS** (142 samples, 0 failures), date-control regression **PASS**, frontend unit suite **12/12 PASS**, lint exit 0 with the two existing warnings, and production build **PASS** with the existing 509.79 kB main-chunk advisory. The first parallel Medical Tests and Admissions run failed from resource contention; both passed sequentially and are not treated as application failures.

Phase 8B remains **INCOMPLETE** because the matrix contains no workflow-level PASS statuses: each workflow still has at least one required functional, persistence, manual keyboard or screen-reader gap. No backend, API, authentication/RBAC, database, tenant-isolation, deployment, notification/OTP or Phase 8C work occurred.

---

## Final accessibility closure pass — 2026-11-20

This addendum records the final bounded implementation and verification attempt. The previously verified date-control focus fixes, date regression, dialog behavior and chart summaries were preserved. Phase 8B remains **INCOMPLETE** because a full manual keyboard workflow pass and genuine screen-reader session are not available in this environment.

### Workflow keyboard audit

New `frontend/browser/keyboard-workflows.mjs` runs each workflow in a fresh rendered Chromium session with deterministic API mocks. It uses Tab to reach the navigation target, Enter to activate it, inspects the resulting rendered controls for accessible names and visible focus, exercises a safe Space activation where a create/add control is present, and checks dialog focus plus Escape close when a dialog path is available. It records machine-readable results in `frontend/test-results/phase8b-accessibility/keyboard-workflows.json`.

| Workflow | Result | Evidence boundary |
|---|---|---|
| Login and authentication | **NOT VERIFIED** | The runner uses mocked `/auth/me`; login, logout, password, expiry and authentication errors were not submitted. |
| Admin dashboard and navigation | **PARTIAL** | Rendered dashboard and keyboard navigation target were tested; dashboard controls had no complete form workflow. |
| Patients | **PARTIAL** | Rendered page, controls, focus checks and dialog Space/Escape path were exercised; persistence/edit/deactivate/error paths were not. |
| Doctors | **PARTIAL** | Rendered page and available control/focus checks were exercised; CRUD and validation were not. |
| Staff | **PARTIAL** | Rendered page and available control/focus checks were exercised; CRUD and validation were not. |
| Departments | **PARTIAL** | Rendered page and available control/focus checks were exercised; doctor assignment and validation were not. |
| Appointments | **PARTIAL** | Rendered route was activated; full date/dropdown, create/cancel and validation workflow was not completed. |
| Medical Tests | **NOT VERIFIED** | Generic deterministic fixture produced no rendered page content for this route. |
| Admissions and Discharge | **NOT VERIFIED** | Admissions did not render content in the generic fixture; Discharge rendered but its complete workflow was not submitted. |
| Patient Portal and Communication Preferences | **NOT VERIFIED in this runner** | Existing smoke covers mocked loading/error announcements; booking and preference keyboard workflows were not added to this runner. |
| Pharmacy and Prescriptions | **PARTIAL** | Rendered route and available controls were inspected; prescription/dispensing submission and errors were not. |
| Inventory and Warehouses | **PARTIAL** | Rendered route and available controls were inspected; stock mutation, transfers and validation were not. |
| Suppliers and Purchase Orders | **PARTIAL** | Rendered route and available controls were inspected; create/approve/cancel and error paths were not. |
| Accounts and Payments | **PARTIAL** | Accounts and Transactions rendered controls were inspected; payment, invoice, refund and form submission were not. |
| Financial Reports | **PARTIAL** | Rendered route and controls were inspected; date-control regression separately passes; export/filter workflows were not complete. |
| Operations and Analytics | **PARTIAL** | Analytics route and controls were inspected; chart filters/actions were not fully submitted. |
| Audit Logs | **PARTIAL** | Rendered route and controls were inspected; filtering, details and paging were not fully traversed. |
| Notification Management | **PARTIAL** | Rendered route and controls were inspected; no real notification was sent and delivery/error paths were not submitted. |

The runner records **18 workflow entries**. This is stronger rendered evidence than navigation-only coverage, but it does not establish complete workflow success. Shift+Tab was checked at the end of each rendered control scan; exhaustive reverse traversal, every Space/Enter action, every date-picker/dropdown, all validation and success/error announcements, and keyboard-trap absence across every workflow remain **NOT VERIFIED**. Medical Tests and Admissions require route-specific fixtures before their keyboard workflows can be tested honestly.

### Screen-reader review

**NOT VERIFIED.** Environment inspection found Chrome and Edge, and Windows Narrator at `C:\Windows\System32\Narrator.exe`; `nvda`/`nvda.exe` were not on PATH and `C:\Program Files\NVDA\nvda.exe` was absent. This execution environment has no interactive desktop/audio observation channel, so Narrator could not be driven and spoken output could not be observed. No browser/screen-reader workflow is recorded as tested. Automated DOM/ARIA assertions remain separate evidence and do not substitute for a genuine screen-reader session. Headings, landmarks, forms/errors, dialogs, announcements, loading/empty states, tables, chart summaries and Patient Portal speech remain unverified.

### Expanded contrast audit

New `frontend/browser/contrast-matrix.mjs` and `frontend/test-results/phase8b-accessibility/contrast-matrix.json` cover **108 rendered configurations**: 9 themes × 2 locales (English/Hindi) × 2 modes (light/dark) × 3 viewport classes (1366 desktop, 768 tablet, 390 mobile). The matrix sampled **5,576 visible text/control elements: 5,576 passed and 0 failed** against WCAG 2.2 AA text thresholds (4.5:1 normal text, 3:1 large text). The test includes headings, paragraphs, labels, buttons, links, inputs, selects, textareas, table cells and status/alert text across the rendered dashboard surface. The targeted date-control regression separately verifies its focus ring contrast at least 3:1 in its eight locale/theme/viewport configurations.

The matrix is a computed text/control audit. It does not establish WCAG non-text contrast for every border/icon, focus/hover/selected/disabled/error combination, gradients, images, overlays, OS-native date-picker chrome or every module’s populated data states. Theme and locale attributes were applied to the rendered document for the matrix; the full settings-persistence workflow was not repeated in this run. No contrast failure remained in the sampled shared dashboard components after the safe dark-mode overrides below, but unsampled states remain **NOT VERIFIED**.

### Safe fix and affected files

The contrast rerun initially found dark-mode failures in shared secondary text and action controls. Added narrowly scoped dark-theme rules in `frontend/src/customization/customization.css` for dashboard breadcrumbs, icon/top-user/profile controls, navigation captions, secondary panel text, chart/empty text, muted/stat text, links, separators, hover navigation, panel-header descriptions and the “More options” control. The rerun reduced the sampled failures from 506 to 0. No backend, authentication/RBAC, API, database, date-control or chart-summary code changed.

Added regression artifacts:

- `frontend/browser/keyboard-workflows.mjs`
- `frontend/browser/contrast-matrix.mjs`
- `frontend/test-results/phase8b-accessibility/keyboard-workflows.json`
- `frontend/test-results/phase8b-accessibility/contrast-matrix.json`
- `frontend/package.json` scripts `test:keyboard-workflows` and `test:contrast-matrix`

### Final regression results

| Check | Result |
|---|---|
| `npm.cmd run test:keyboard-workflows` | **PASS** — 18 workflow entries recorded; 123.5 s. Entries remain PARTIAL or NOT VERIFIED according to the matrix above. |
| `npm.cmd run test:contrast-matrix` | **PASS** — 108 configurations; 5,576 samples; 5,576 pass; 0 fail; 15.9 s. |
| `npm.cmd run test:accessibility-smoke` | **PASS** — 1/1; representative four-view scan, 33 navigation buttons and 15 page controls; 43.2 s. |
| `npm.cmd run test:date-control-focus` | **PASS** — 1/1; existing four-control regression across English/Hindi, light/dark, desktop/mobile; 74.0 s. |
| `npm.cmd test` | **PASS** — 12/12; 0 failures/skips. |
| `npm.cmd run lint` | **Exit 0** — two existing `react(set-state-in-effect)` warnings at `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. |
| `npm.cmd run build` | **PASS** — 2,602 modules; existing Vite advisory remains: 509.79 kB main chunk (148.51 kB gzip). |

### Final determination

The expanded rendered contrast evidence passes its stated text/control scope, and the safe dark-mode fixes are covered by regression. The four date-control focus fixes remain fixed and verified. Phase 8B still cannot be closed: complete keyboard-only workflow verification, route-specific Medical Tests/Admissions keyboard fixtures, exhaustive non-text/state contrast checks, and a genuine screen-reader session remain unresolved. No production or Neon access, migration, reset, deployment, real notification/OTP, live Razorpay operation, backend change or Phase 8C work occurred. Stop at Phase 8B and await approval before deferred security findings or Phase 8C.
## Persistence and CRUD verification — 2026-11-20

This pass ran the existing guarded backend integration suite against the explicitly isolated local MongoDB replica set. Command context: `backend`, `MONGODB_URI=mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7`, `NOTIFICATION_DELIVERY_MODE=mock`, and `RAZORPAY_MODE=test`. The guard confirmed the expected host, database and replica set. Result: **71 tests passed, 0 failed, 0 skipped** (Node test duration 24.46 s). Fixtures used synthetic records and ID-scoped cleanup; no reset, collection drop, migration, production/Neon access or provider delivery occurred.

This is live API/database evidence, not a browser page-reload test. A successful API create/read/update transition demonstrates database-backed persistence for the exercised route; it does not prove that every frontend list/detail view reloads correctly. “Persistence after reload” therefore remains **NOT VERIFIED** for every workflow below unless a real browser reload was part of the test. Existing mocked browser scripts are not counted as persistence evidence.

No persistence screenshots were generated: this verification used the guarded API suite rather than a browser session. Existing rendered-browser screenshots remain under `frontend/test-results/phase8b-accessibility/` and are referenced by the earlier accessibility matrices; they are not persistence evidence.

### Persistence/CRUD matrix

Legend: `PASS` means the operation was exercised by the guarded live suite; `NOT VERIFIED` means it was not exercised end-to-end in this run; `NOT APPLICABLE` means the workflow is read-only or the operation is not implemented. Delete includes supported cancel/deactivate/archive transitions.

| Workflow | Supported operations found | Create | Read/list/detail | Update/status | Delete/cancel/archive | Persistence after reload | Validation / relationships | Cleanup | Limitations |
|---|---|---:|---:|---:|---:|---:|---|---|---|
| Login and authentication | Session login/logout, protected reads | N/A | PASS | N/A | N/A | NOT APPLICABLE | Unauthenticated 401 and account/role checks (`http.test.js`, `phase2.test.js`) | Confirmed | Successful browser login, expiry and logout reload not tested |
| Admin dashboard and navigation | Dashboard aggregate read | N/A | PASS | N/A | N/A | NOT VERIFIED | Tenant-scoped counts (`phase2.test.js`) | Confirmed | No browser reload assertion |
| Patients | Create, list/search/page, detail, edit, active toggle | PASS | PASS | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED | Unique IDs, search by ID/name/mobile, pagination, cross-hospital 404 (`phase2.test.js`) | Confirmed | Live update/toggle and frontend reload not covered |
| Doctors | Create, list/filter, detail; edit/status routes | PASS | PASS | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED | Same-hospital department constraint (`phase2.test.js`) | Confirmed | Edit/deactivate and UI reload not covered |
| Staff | Create/list/detail; role/status management | PASS | PASS | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED | Invalid role and cross-hospital denial (`phase2.test.js`) | Confirmed | Edit/deactivate and frontend persistence not covered |
| Departments | Create/list/detail, edit, status toggle | PASS | PASS | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED | Hospital defaults/custom department and doctor-count audit (`phase2.test.js`) | Confirmed | Update/toggle UI and reload not covered |
| Appointments | Public create, list/detail, reschedule, status/cancel | PASS | PASS | PASS | PASS (portal cancel/status) | NOT VERIFIED | Atomic conflict, tenant/doctor scope and cancellation (`phase3.test.js`, `phase5.test.js`) | Confirmed | No frontend CRUD/reload round trip |
| Medical Tests | Catalog create/list; booking status/results/verify/report | PASS | PASS | PASS | NOT APPLICABLE | NOT VERIFIED | Booking state machine, tenant access and verified report (`phase4.test.js`) | Confirmed | Browser reload and catalog edit/delete not verified |
| Admissions and Discharge | Room/admission/discharge create; approve/doctor-approve/admit/complete | PASS | PASS | PASS | PASS (completion releases bed) | NOT VERIFIED | Bed conflict, approval policy, billing/documentation (`phase4.test.js`) | Confirmed | No destructive delete route; no browser reload |
| Patient Portal and Communication Preferences | Portal access, booking/cancel, revisit; preference read | PASS | PASS | NOT VERIFIED | PASS (appointment cancel) | NOT VERIFIED | OTP/access ownership, overlap and tenant scope (`phase3.test.js`, `phase6.test.js`) | Confirmed | Preference update and full portal browser persistence not covered |
| Pharmacy and Prescriptions | Medicine/prescription create/edit; dispensing, receipt, return | PASS | PASS | PASS | PASS (return/quarantine; no hard delete) | NOT VERIFIED | Duplicate code, FEFO, expiry, idempotency (`phase7.test.js`) | Confirmed | Frontend reload and all validation states not covered |
| Inventory and Warehouses | Items/opening stock/adjustment; warehouse edit; transfers/movements | PASS | PASS | PASS | PASS (transfer cancel; append-only movements) | NOT VERIFIED | Tenant scope, idempotency, stock bounds (`phase7.test.js`) | Confirmed | Browser reload and every filter/sort/page state not covered |
| Suppliers and Purchase Orders | Supplier/warehouse create/edit; PO create/submit/receive/cancel | PASS | PASS | PASS | PASS (purchase cancellation) | NOT VERIFIED | Invalid references, partial receipt, cancel-before-stock (`phase7.test.js`) | Confirmed | No browser reload assertion |
| Accounts and Payments | Orders/verify, invoices/ledger/refunds, settings/reconciliation | PASS | PASS | PASS | PASS (refund approve/reject; no hard delete) | NOT VERIFIED | Test gateway, signature/idempotency, refund validation, tenant scope (`phase5.test.js`) | Confirmed | No live provider; frontend reload not covered |
| Operations and Analytics | Analytics, audit and financial report reads; inventory/pharmacy writes above | N/A | PASS | N/A | N/A | NOT VERIFIED | Date/department/tenant filters, empty ranges, report separation (`phase7.test.js`) | Confirmed | Export browser persistence and all chart filters not covered |
| Financial Reports | Read-only report endpoint and CSV permission gate | N/A | PASS | N/A | N/A | NOT VERIFIED | Monthly report and forbidden CSV access (`phase7.test.js`) | Confirmed | No browser reload/export download verification |
| Audit Logs | Read/filter/export (permissioned) | N/A | PASS | N/A | N/A | NOT VERIFIED | Redaction and permission denial (`phase7.test.js`) | Confirmed | Full UI detail/paging reload not covered |
| Notification Management | History/detail; template/settings routes; mocked delivery | NOT VERIFIED | PASS | NOT VERIFIED | NOT APPLICABLE | NOT VERIFIED | Consent, idempotency, template validation, settings and provider safety (`phase6.test.js`) | Confirmed | Template API CRUD not fully exercised; no real delivery |

### Evidence boundaries and regression

The suite dynamically created synthetic records, read them back, and exercised covered state transitions in the isolated database. It covered representative invalid inputs, duplicate/idempotency conflicts, permission failures, tenant boundaries and fixture-owned cleanup. It did **not** establish a browser create → reload → edit → reload → delete/cancel sequence for every workflow, exhaustive sort/filter/pagination, every validation boundary, every role/tenant combination, or frontend persistence after reload. Those remain **NOT VERIFIED**.

| Test | Result |
|---|---|
| Guarded backend `npm.cmd test` | **PASS — 71/71, 0 failures, 0 skipped**; replica guard passed; mock notification and test payment modes |
| Existing frontend accessibility/keyboard/contrast evidence | Preserved; no frontend source changed in this pass |
| Lint/build/frontend unit tests | Not rerun; no source changes warranted them |

No backend source, API contract, model, authentication/RBAC behavior, database configuration, migration, deployment, notification provider or payment provider was changed. Phase 8B remains **INCOMPLETE** because mandatory workflow-level browser reload/CRUD evidence, manual keyboard traversal and genuine screen-reader verification remain outstanding. Stop at Phase 8B and await approval.

## Focused keyboard accessibility rerun — 2026-11-20

Reran the existing rendered keyboard workflow suite on desktop and extended it to a 390×844 mobile viewport. The mobile path opens the responsive navigation using Tab and Enter before activating each module. Both runs use deterministic intercepted API responses; they create no database records and make no persistence claims. Keyboard events are sent through Playwright. This remains automated browser verification, not a manual human keyboard session.

| Workflow | Desktop controls / focus observations | Mobile controls / focus observations | Result |
|---|---:|---:|---|
| Admin dashboard and navigation | 2 / 2 | 2 / 4 | PARTIAL |
| Patients | 6 / 7 | 6 / 9 | PARTIAL |
| Doctors | 8 / 16 | 8 / 16 | PARTIAL |
| Staff | 5 / 10 | 5 / 10 | PARTIAL |
| Departments | 5 / 10 | 5 / 10 | PARTIAL |
| Appointments | 5 / 8 | 5 / 9 | PARTIAL |
| Medical Tests | 14 / 17 | 14 / 19 | PARTIAL |
| Admissions | 18 / 22 | 18 / 24 | PARTIAL |
| Discharge | 12 / 18 | 12 / 20 | PARTIAL |
| Accounts | 0 / 0 | 0 / 0 | PARTIAL — no rendered page-content controls in this fixture |
| Payments | 5 / 13 | 5 / 15 | PARTIAL |
| Financial Reports | 4 / 15 | 4 / 17 | PARTIAL |
| Operations and Analytics | 2 / 16 | 2 / 16 | PARTIAL |
| Pharmacy and Prescriptions | 16 / 28 | 16 / 30 | PARTIAL |
| Inventory and Warehouses | 4 / 8 | 4 / 10 | PARTIAL |
| Suppliers and Purchase Orders | 6 / 12 | 6 / 14 | PARTIAL |
| Audit Logs | 7 / 26 | 7 / 28 | PARTIAL |
| Notification Management | 1 / 2 | 1 / 4 | PARTIAL |

Control counts and focus observations are per run; focus observations can revisit a control and are not unique-control totals. All 18 desktop and all 18 mobile entries report **0 unlabeled controls** in the scanned rendered content. The keyboard runner asserts visible focus for scanned non-date controls, Tab reachability of the configured navigation target and controls, Enter navigation activation, Shift+Tab movement where the active element is neither `BODY` nor a native date input, and safe Space activation/dialog behavior when available. The mobile run opens the menu with the keyboard before the same route checks. No app defect was reproduced; no application source fix was made.

The existing accessibility smoke passed **1/1** (27.67 s): Tab reached all **33** navigation buttons; Enter activated Patients, Accounts Dashboard, Hospital Analytics and Financial Reports; the Patients form exercised keyboard activation, required-field validation focus, dialog focus entry, Tab wrapping, Escape dismissal and focus restoration; the QR dialog dismissed with Escape; and the Accounts service dropdown changed selection with ArrowDown/Enter. It also checked mocked Patient Portal loading and error announcements and chart summaries. This is route-specific evidence, not proof for every dialog or every form.

| Run | Result |
|---|---|
| `npm.cmd run test:keyboard-workflows` — Chromium headless, 1366×900 | PASS — 1/1 test, 18 workflow entries; all entries PARTIAL; 0 unlabeled controls |
| `KEYBOARD_AUDIT_VIEWPORT=mobile npm.cmd run test:keyboard-workflows` — Chromium headless, 390×844 | PASS — 1/1 test, 18 workflow entries; all entries PARTIAL; 0 unlabeled controls |
| `npm.cmd run test:accessibility-smoke` — Chromium headless, 1366×900 | PASS — 1/1 test, 0 failures |
| Syntax `node --check browser/keyboard-workflows.mjs` | PASS |

Evidence artifacts:

- Desktop matrix: `frontend/test-results/phase8b-accessibility/keyboard-workflows.json` and 18 `keyboard-*.png` screenshots.
- Mobile matrix: `frontend/test-results/phase8b-accessibility/keyboard-workflows-mobile.json` and 18 `keyboard-*-mobile.png` screenshots.
- Smoke evidence: `frontend/test-results/phase8b-accessibility-review.json`; screenshots include `dashboard-keyboard-en-light.png`, `accounts-charts-keyboard-en-light.png`, and `operations-chart-keyboard-en-light.png`.

Three intermediate desktop reruns failed in the newly added reverse-focus assertion: serialized element markup was not a unique identity, and BODY/native date-control boundaries are not suitable targets for the generic one-step assertion. The runner now compares element identity and excludes BODY/date inputs from that generic assertion; native date focus remains covered by the existing dedicated date-control regression. The final desktop and mobile suites passed. These were test assertion corrections; no application defect or application fix resulted.

**NOT VERIFIED / remaining:** exhaustive reverse traversal order on every route; all menus, dropdowns and native date picker UI; all modal focus traps and restoration cases; every validation, error and success announcement; trap absence across every interaction; tablet keyboard traversal; and manual keyboard-only traversal by a person. Genuine screen-reader coverage remains **NOT VERIFIED**; no interactive NVDA/Narrator session was performed. All 18 workflow statuses remain **PARTIAL**, and no workflow-level keyboard PASS is claimed.

Phase 8B remains **INCOMPLETE**. No screen-reader verification was claimed, no backend or application business logic changed, and Phase 8C remains **NOT STARTED**.

## Final manual keyboard and screen-reader availability check — 2026-11-20

The prior automated desktop/mobile keyboard suites and accessibility smoke evidence were preserved and not rerun. This environment has no interactive desktop/browser-control tool, so it cannot perform human-operated keyboard traversal or record a genuine screen-reader session. Automated Playwright keyboard events are not counted as manual traversal.

| Required verification | Result | Evidence / limitation |
|---|---|---|
| Manual Tab/Shift+Tab traversal across the ten HMS modules | **NOT VERIFIED** | No human-operated browser session was available. Existing automated desktop/mobile evidence remains separate. |
| Manual Enter/Space activation of module controls | **NOT VERIFIED** | No manual interaction performed. |
| Manual Escape, focus trapping/restoration, dropdowns/overlays and keyboard traps | **NOT VERIFIED** | No manual interaction performed. Automated representative checks are recorded in the preceding section only. |
| Manual desktop and mobile keyboard layouts | **NOT VERIFIED** | Automated Chromium viewports exist, but do not satisfy this manual requirement. |
| NVDA installed | **NOT VERIFIED / not found** | Checked `C:\Program Files\NVDA\nvda.exe`, `C:\Program Files (x86)\NVDA\nvda.exe`, the current user's Local Programs NVDA path, command lookup, and uninstall registry entries; none identified NVDA. |
| Genuine screen-reader session and actual speech output | **NOT VERIFIED** | `C:\Windows\System32\Narrator.exe` exists, but there is no interactive desktop control or speech-output capture in this environment. Narrator was not launched and no speech output was claimed. |
| New screenshots or failure artifacts from manual testing | **NOT GENERATED** | No manual session was performed. Existing automated screenshots remain under `frontend/test-results/phase8b-accessibility/`. |

To complete these requirements, use an interactive Windows desktop session with NVDA installed and a supported browser, with a person able to operate the keyboard and hear/capture NVDA speech while testing the listed workflows. Record the actual screens and spoken output then. No source changes or services were started for this availability check. Phase 8B remains **INCOMPLETE**; Phase 8C remains **NOT STARTED**.

## Consolidated non-accessibility remaining-gaps review — 2026-11-20

This is a read-only reconciliation of the Phase 8B reports and existing artifacts. No workflow, service, database, or test was run for this review. The latest Patient Directory continuation evidence supersedes older table entries below that still say its persistence is unverified. The retained patient record was not changed.

### Frontend CRUD and reload persistence

| Module/workflow | Status | Existing evidence | Exact work to close | Access / change needed |
|---|---|---|---|---|
| Patient Directory | **PASS** for create/list/detail/reload/edit/reload/deactivate/reload of patient `HMS-2026-000201` | `PHASE_8B_PATIENT_DIRECTORY_BROWSER_TEST_IMPLEMENTATION_REPORT.md`; run JSON and seven screenshots under `frontend/test-results/phase8b-patient-persistence/patient-1795186408171-1e5e84*` | No repeat required for this review. Preserve the inactive patient. | Already verified against the approved isolated local DB. |
| Doctors | **NOT VERIFIED** | Rendered/localization and bounded keyboard evidence; backend phase 2 test covers create/read constraints, not full browser reload persistence. | Use one synthetic doctor; verify supported create/read/edit/status change through UI with reloads and exact-ID cleanup. | Isolated runtime authorization; no app code change unless a reproducible defect appears. |
| Staff | **NOT VERIFIED** | Mocked browser rendering; phase 2 tests cover role validation and cross-hospital denial. | Exercise supported create/edit/activate/deactivate through UI and verify after reload; preserve role policy. | Isolated runtime authorization; no app code change unless a defect is reproduced. |
| Departments | **NOT VERIFIED** | Mocked browser rendering; phase 2 tests cover scoped create/read and doctor counts. | Exercise create/edit/status operation and relationship views through UI with reloads. | Isolated runtime authorization; no app code change unless a defect is reproduced. |
| Appointments | **NOT VERIFIED** | Mocked workflow/localization tests and backend phase 3/5 state/tenant tests; no real browser reload round trip. | Verify supported booking/list/detail/reschedule/status/cancel UI paths and reload resulting state with synthetic relationships. | Isolated runtime authorization; notification/payment side effects must remain mocked. |
| Medical Tests | **NOT VERIFIED** | Rendered English/Hindi fixture tests and backend phase 4 state-machine tests; persistence is not proved by intercepted responses. | Verify catalog and booking/results operations actually supported by the UI/API, validation, and reload persistence. | Isolated runtime authorization; no code change unless a defect is reproduced. |
| Admissions and Discharge | **NOT VERIFIED** | Rendered admission/discharge fixtures and backend phase 4 bed/approval/billing tests; no frontend persistence reload. | Verify supported admission approval/admit/discharge transitions and bed relationship state after UI reload. | Isolated runtime authorization; payments/notifications stay in their existing safe modes. |
| Patient Portal and Communication Preferences | **NOT VERIFIED** | Portal browser localization/loading/error evidence and phase 3/6 API tests; no live browser persistence round trip for preferences/bookings. | Verify supported preference updates and portal booking/cancel/revisit state after reload using synthetic identity. | Isolated runtime authorization; OTP and delivery must remain mocked. |
| Pharmacy and Prescriptions | **NOT VERIFIED** | Mocked localization workflow and phase 7 business-rule tests; browser responses do not prove persistence. | Verify supported medicine/prescription edits, dispense/return/receipt state and reload behavior with owned synthetic records. | Isolated runtime authorization; no real communications/payment. |
| Inventory and Warehouses | **NOT VERIFIED** | Mocked responsive workflow and phase 7 tenant/idempotency/stock tests. | Verify supported item/warehouse/adjustment/transfer operations and final stock after reload; track IDs and clean only owned fixtures. | Isolated runtime authorization; append-only movements must be respected. |
| Suppliers and Purchase Orders | **NOT VERIFIED** | Mocked PO confirmation states and phase 7 service tests; no browser reload persistence. | Verify supplier/PO supported create/edit/submit/receive/cancel paths and persisted state after reload. | Isolated runtime authorization; synthetic records only. |
| Accounts and Payments | **NOT VERIFIED** | Mocked transaction/refund/export browser evidence and phase 5 tests using the test gateway. | Verify UI order/payment/refund and ledger outcomes after reload using test mode only; no live gateway. | Isolated runtime authorization; `RAZORPAY_MODE=test` must remain set. |
| Notification Management | **NOT VERIFIED** for template/settings persistence; real delivery is **NOT APPLICABLE** to this safe test scope | Mocked template/settings UI and phase 6 consent/idempotency tests. | Verify supported template/settings CRUD and reload state with delivery mocked; do not send messages. | Isolated runtime authorization; `NOTIFICATION_DELIVERY_MODE=mock`. |
| Admin dashboard, Operations/Analytics, Financial Reports, Audit Logs | **NOT APPLICABLE** to CRUD persistence for their read-only views; **NOT VERIFIED** for exhaustive filter/export/detail reload behavior | Mocked rendered route evidence and backend aggregate/report/permission tests. | Verify any implemented filters, detail/export actions and page state after reload; do not invent writes for read-only screens. | Isolated runtime authorization for browser checks; no code change unless a defect is reproduced. |

### Backend authorization, RBAC, and tenant isolation

| Gap | Status | Existing evidence | Exact work to close | Access / change needed |
|---|---|---|---|---|
| Existing guarded RBAC/tenant assertions | **PASS**, bounded to covered tests | `backend/test/phase2.test.js` through `phase7.test.js`; documented guarded suite **71/71 passed** on the approved local replica. Evidence includes unauthenticated denial, permission denial, cross-hospital patient 404, staff mutation 403, tenant-scoped dashboard counts, and phase-specific tenant/idempotency checks. | Preserve this evidence; no need to rerun for this review. | No production access. |
| Exhaustive route × role × tenant authorization matrix | **NOT VERIFIED** | Existing suite covers selected routes, roles and tenant pairs only; report explicitly disclaims exhaustive combinations. | Enumerate protected routes and roles; add isolated tests for allowed/denied operations, direct API access, wrong-tenant IDs and object relationships, including super-admin scope. | Test additions; isolated DB authorization required before execution. Separate approval for any backend/security behavior changes. |
| Adversarial security assurance | **NOT VERIFIED** | No comprehensive DAST/penetration run, upload fuzzing, dependency advisory review, secret-rotation review or production-config audit is evidenced. | Approve and perform bounded test-environment security review; document findings and disposition. | Separate security-test authorization. Production/Neon access is not part of this closure review. |

### Deferred security/readiness findings

| Finding | Status | Existing evidence | Exact work to close | Access / change needed |
|---|---|---|---|---|
| Cookie-authenticated mutation CSRF / deployment assumptions | **DEFERRED** | Static review: HttpOnly cookie, SameSite defaults to Lax, no CSRF-token middleware or Origin/Referer mutation validation. Cross-site deployment topology was not dynamically tested. | Decide and document a verified same-site deployment policy or approve a CSRF design; then test valid/missing/invalid token and Origin cases across unsafe routes and signed callback exemptions. | Requires separate security/backend authorization and backend code/test changes if CSRF is selected. |
| Health endpoint DB/worker readiness | **DEFERRED** | `/api/v1/health` is a static liveness response; no later DB disconnect/worker failure or stale heartbeat readiness injection was tested. | Approve a separate readiness contract and bounded DB/worker failure/shutdown tests. | Requires separate backend authorization and code changes; excluded from current Phase 8B non-accessibility review. |
| Branding image operational hardening | **NOT VERIFIED / DEFERRED** | The earlier alleged structural-only JPEG defect was **NOT REPRODUCED**; current decode/re-encode validation and guarded tests are recorded. Production volume persistence, malware scanning and deployment storage topology remain unverified. | Decide whether volume persistence/scanning/topology are required, then verify in an approved non-production deployment design. | Separate operational/security authorization; no production access here. |

### Performance, build size, and lint

| Item | Status | Existing evidence | Exact work to close | Access / change needed |
|---|---|---|---|---|
| Mocked frontend workflow performance | **PASS**, limited scope | `frontend/test-results/phase8b-performance.json`; local production preview, Chromium 156, five contexts/workflow, deterministic API mocks. Latest recorded dashboard readiness median/p95 440/747 ms, Analytics 663/1,580 ms, Notifications 501/502 ms, Portal 414/536 ms; mock-handler p95 4–11 ms. These are not backend/API latency. | Preserve results with their test conditions and avoid representing them as real-service metrics. | No additional access. |
| Backend/API/database/network/field performance | **NOT VERIFIED** | No real backend/database performance run, query profiling, network variability or field telemetry exists. | Benchmark an isolated seeded backend and database; profile representative queries; separately plan privacy-safe field metrics if needed. | Requires separate runtime authorization and synthetic isolated data; no production/Neon access for this review. |
| Main JavaScript bundle advisory | **FAIL / advisory remains** | Latest recorded build: main chunk **509.79 kB minified / 148.51 kB gzip**, above Vite's 500 kB advisory. `CartesianChart` chunk is 351.09 kB / 102.06 kB gzip; QR dialog lazy chunk 25.02 kB / 9.63 kB gzip. | Profile import graph and split/lazy-load justified large features; rebuild and compare transfer size and behavior. | Frontend code change and focused regression/build checks; no backend access. |
| Existing lint warnings | **FAIL / warning-only** | Latest recorded `npm.cmd run lint` exits 0 with two `react(set-state-in-effect)` warnings: `NotificationManagement.jsx:25:45` and `Phase4AdminPage.jsx:29:100`. | Inspect each effect and fix safely, or record an explicit accepted disposition; rerun lint and affected tests after code changes. | Frontend code changes if fixed. |

### Remaining workflow status and priorities

The existing 18-entry rendered workflow matrix remains mostly **PARTIAL** because it mixes mocked operations with unverified persistence, role, error, and complete-flow checks. Patient Directory's persistence portion is now **PASS** per its separate latest evidence; this does not make its keyboard workflow or application-wide workflow status PASS. Browser CRUD/reload persistence remains **NOT VERIFIED** for the mutable workflows listed above. Read-only analytics/report/log screens have no CRUD requirement, but comprehensive reload/filter/export paths remain incomplete where identified.

Prioritized closure list:

1. **Frontend persistence:** cover the remaining mutable module workflows with real isolated-backend UI create/read/update/supported-final-state reload tests, synthetic IDs and exact-ID cleanup. Do not repeat Patient Directory.
2. **Authorization confidence:** retain the 71/71 evidence, then complete a route/role/tenant matrix and adversarial tests in the isolated test environment.
3. **Deferred backend findings:** obtain separate approval to choose and implement CSRF/deployment policy and DB/worker readiness; keep both **DEFERRED** until resolved.
4. **Real-service performance:** benchmark an isolated backend/database; current mocked timing is only a frontend baseline.
5. **Frontend quality:** decide whether to reduce the 509.79 kB main chunk and resolve or explicitly accept the two lint warnings.
6. **Remaining partial UI workflows:** finish module-specific validation, relationship navigation, filters/pagination, error/success feedback, and reload paths as applicable; do not claim unsupported operations.

This review changed documentation only. No service was started, no database operation or test was executed, and the retained Patient Directory record was left untouched. Phase 8B remains **INCOMPLETE**. Phase 8C remains **NOT STARTED**.
