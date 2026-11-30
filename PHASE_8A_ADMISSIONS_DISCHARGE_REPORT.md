# Phase 8A — Admissions & Discharge Localization Report

## Status: COMPLETE WITH DOCUMENTED LIMITATIONS

Admissions and Discharge interfaces have rendered English/Hindi coverage and the in-scope fixes below. The previously tracked shared patient portal labels were localized in the later Shared Patient Portal work and are verified by its rendered browser test. That stale cross-module blocker is resolved; this report remains limited to the existing admission/discharge UI scope.

## Components inspected

- `Phase4AdminPage` admission, room/bed, admission policy, discharge request, discharge workflow, billing, documentation, and summary actions.
- Reusable `LifecycleAdmissions` and `LifecycleDischarges` row/detail components.
- Patient portal admission form, OTP-gated request flow, patient admission/discharge history, and outstanding payment action.
- Admission and discharge API routes, including status and error messages; no backend behavior or contract was changed.
- Centralized admin and portal translation dictionaries, locale date/currency helpers, module responsive styles, and the existing Playwright/Vite pattern.

## Files changed

- `frontend/src/components/admin/Phase4AdminPage.jsx`
- `frontend/src/components/PatientPortal.jsx`
- `frontend/src/i18n/messages.js`
- `frontend/src/i18n/portal.js`
- `frontend/src/App.css`
- `frontend/browser/admissions-discharge.mjs`
- `frontend/package.json`
- `PHASE_8A_ADMISSIONS_DISCHARGE_REPORT.md`

No backend files, schemas, permissions, payment configuration, notification configuration, or database state were changed.

## Localization verification

English and Hindi were rendered for admission listing, room/bed labels, dynamic admission and bed statuses, assignment controls, discharge request and workflow labels, billing status/summary, and patient portal admission/discharge history. API error text and success toasts are translated, including interpolated admission assignment IDs. Patient-provided fields, patient/doctor names, identifiers, and clinical notes remain unchanged.

The render pass exposed and fixed two helper-scope runtime failures (`language is not defined` and `displayLabel is not defined`), untranslated lowercase status codes and billing summary headings, unlocalized portal room categories and statuses, and unreadable light surfaces in dark mode. The children now receive their locale/format settings, status/category values use centralized labels, billing uses locale-aware currency formatting, and dark detail surfaces and narrow filter headers are styled for their owning modules.

Admission dates render with the selected locale and hospital timezone. Room and discharge amounts render with the configured currency and selected locale. Portal outstanding balances now use the configured currency formatter.

## Rendered browser coverage

The targeted Playwright test uses the existing `node:test`, Playwright, and Vite setup (`npm run test:admissions-discharge`). It covers:

- English and Hindi admission listing, category/status rendering, assignment form validation, and bed reservation.
- Held admission API response and Hindi loading text, empty state, API failure text, and success toast.
- Discharge request submission, approval, billing update, documentation completion, minimum override-reason validation, and discharge completion.
- Hindi patient portal admission request, then admission/discharge status and outstanding balance history.
- Responsive checks at desktop, tablet, and mobile widths; Hindi dark mode and English light mode; table/filter layout and dark detail surface checks.

Final rendered browser result: **1 test passed, 0 failed**. The first browser attempt timed out waiting for a bed because the screen was blank after the helper-scope runtime errors; fixing those scope references resolved the actual failure. The Playwright/Vite infrastructure itself launched and operated successfully.

## Screenshots captured and inspected

Screenshots are in `frontend/test-results/phase8a/`:

- `admissions-en-workflow.png`
- `admissions-hi-workflow.png`
- `admissions-hi-mobile-390.png`
- `discharges-en-workflow.png`
- `discharges-hi-workflow.png`
- `discharges-hi-768.png`
- `discharges-hi-390.png`
- `patient-admission-discharge-hi.png`
- `patient-admission-discharge-hi-390.png`

Inspected screenshots showed no Hindi text clipping or overlap after the responsive header fix. Mobile tables stay inside their scrollable table containers, and the page itself does not horizontally overflow. Dark detail cards and form controls remain readable.

## Resolved shared-portal labels

The earlier report version identified these shared history labels as backlog. They are now translated in the shared portal dictionary and the Patient Portal rendered test verifies the Hindi heading and empty-state labels. This is resolved by the evidence in `PHASE_8A_SHARED_PORTAL_LOCALIZATION_REPORT.md` and `frontend/browser/patient-portal-localization.mjs`; it does not require an Admissions/Discharge source change.

## Regression results

- Targeted Admissions/Discharge browser test: **passed** (1/1).
- Frontend tests: **passed** (12/12).
- Backend regression suite: **passed** (71/71); the guard verified `mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7`. No database reset was performed.
- Frontend lint: **exit 0**, with one React warning for the module loading-state update inside the fetch effect in `Phase4AdminPage.jsx`.
- Production build: **passed**.

## Known limitations

- The patient history uses deterministic browser API mocks; live patient records and backend integration were not part of the rendered verification.
- Lint reports the loading-state effect warning noted above; it does not fail the lint command.
- No pagination control exists in these admission/discharge listings; search and status filters are present.

No deployment or migration was run. Payment and notification test modes were left unchanged. Phase 8B and Phase 8C were not started.
