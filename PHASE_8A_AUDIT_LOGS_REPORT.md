# Phase 8A — Audit Logs Localization Report

**Module status: COMPLETE WITH DOCUMENTED LIMITATIONS**

Scope was limited to the existing Audit Logs view in `OperationsPage`. No backend, database, API contract, permission, unrelated module, migration, or deployment changes were made. Backend regression tests were not run because the backend was unchanged and the browser suite used deterministic API mocks.

## 1. Audited scope

The implemented view is available through the Operations Audit Logs route and reads the paginated audit endpoint. The UI contains:

- Audit Logs title and redaction description.
- CSV export action.
- Actor ID, action, resource/module, and date-range filters.
- A newest-first table with timestamp, actor, action, module, and reference columns.
- Expandable resource reference and allow-listed JSON metadata.
- Loading, empty, API-error, export-error, and pagination states.

There is no print workflow, sorting control, or in-page permission-denied view. Users without `audit:view` do not see the navigation entry, and the backend route enforces permission. CSV export has a separate `audit:export` permission.

The backend implementation was inspected read-only. It scopes data to the hospital, filters and paginates the request, and limits metadata to the existing safe scalar allow-list. No backend behavior was changed.

## 2. Changes made

- `frontend/src/components/admin/OperationsPage.jsx`
  - Known audit action codes and resource types now use the centralized `tr()` translation path; unknown values safely fall back to their original code/name.
  - Audit load, export, permission, and known filter errors use localized messages. Unknown server details are replaced with a localized fallback so internal API text is not shown untranslated.
  - Loading has status semantics, and Audit Logs pagination uses the localized, number-formatted shared string.
  - Hospital-selector effect dependencies include the derived audit-view flag.
  - Stored actor names, reference IDs, metadata values, and other business data remain unchanged.
- `frontend/src/i18n/messages.js`
  - Added English/Hindi entries for implemented audit descriptions, known action/resource labels, audit errors, and pagination.
- `frontend/browser/audit-logs-localization.mjs`
  - Added a rendered Playwright test with deterministic mocked API responses and screenshots.
- `frontend/package.json`
  - Added `test:audit-logs-localization`.

## 3. Rendered verification

The targeted test passed **1/1 test, 0 failures, 0 skipped**. It exercised 12 configurations: English/Hindi × light/dark × desktop (1440px), tablet (768px), and mobile (390px).

Verified rendered behavior:

- Localized title, description, known audit actions, known resource labels, column headings, filters, pagination, loading/empty/error feedback, and export permission errors.
- Known action labels translate; unknown action codes safely remain unchanged.
- Date and time display uses the selected locale and the hospital `Asia/Kolkata` timezone. Pagination numbers use the shared locale formatter.
- Reference IDs and allow-listed audit metadata remain unchanged. Actor email/role, hospital ID, IP, and deliberately injected private fields are not rendered.
- Search filters, date range, and pagination parameters reach the mocked endpoint unchanged.
- CSV export downloads with the expected filename. Export denial is localized.
- Without `audit:view`, the navigation item is hidden and no audit request is made.
- At mobile width, the page does not gain document-level horizontal overflow; the table remains horizontally scrollable and its Reference column is reachable.

No currency or percentage is displayed by this module.

## 4. Screenshots

The browser suite generated **53 screenshots** under `frontend/test-results/phase8a/audit-logs/`: list, loading, empty, and error states across all 12 configurations, four mobile table-scroll views, and one export-denied view. Nine unique representative screenshots were opened and visually inspected, including Hindi desktop/mobile list views, Hindi mobile light/dark table-scroll views, Hindi loading/empty/error states, Hindi dark mobile export denial, and English desktop.

The scrolled mobile captures confirm that the final Reference column can be brought into view. The table is intentionally wider than a phone viewport, so users must horizontally scroll to inspect all columns.

## 5. Regression results

- Targeted Audit Logs browser test: **PASS**, exit code 0; 1/1, 0 failed, 0 skipped.
- Full frontend suite (`npm.cmd test`): **PASS**, exit code 0; 12/12, 0 failed, 0 skipped.
- Frontend lint (`npm.cmd run lint`): **PASS**, exit code 0. The Audit Logs warning was resolved. One unrelated existing warning remains in `src/components/admin/Phase4AdminPage.jsx:29` (`react(set-state-in-effect)`).
- Production build (`npm.cmd run build`): **PASS**, exit code 0. Vite emitted its existing advisory that the main minified bundle exceeds 500 kB.
- Backend regression: **NOT RUN / NOT VERIFIED**; no backend source changed and no database was accessed.

## 6. Remaining untranslated strings and limitations

- Known action/resource values from the implemented backend set are translated. Unknown future or externally generated action/resource codes intentionally fall back to their stored value; these may appear in English/technical form until a translation is added.
- CSV file headers/content are generated by the backend and remain outside the frontend localization change. The export control, download behavior, and export-denial feedback are verified.
- The browser test uses deterministic API mocks; live backend integration and database-backed regression were not exercised.
- Native date-input controls retain browser/OS-specific presentation.
- The table requires horizontal scrolling on narrow screens, which was verified and captured.
