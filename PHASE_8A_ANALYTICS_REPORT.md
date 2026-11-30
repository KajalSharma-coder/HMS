# Phase 8A — Analytics Localization Report

**Analytics module status: COMPLETE WITH DOCUMENTED LIMITATIONS for the Analytics UI currently implemented.**

## Audited scope

The current Analytics screen is the `Hospital Analytics` view in `OperationsPage`, routed to `GET /operations/analytics`. The rendered interface contains:

- A date range filter and a hospital selector for Super Admin users.
- KPI cards for registered/new patients, appointments, completion rate, admissions, discharges, lab bookings, pharmacy sales, captured collections, refunds, outstanding payment count, and occupied beds.
- A captured collections bar chart with date axis, currency axis, and hover tooltip.
- Low stock and near-expiry medicine alerts.
- Localized loading, empty chart, and API error states.

The backend response also includes doctor workload, department performance, bed occupancy percentage, outstanding amount, refund trends, and general inventory alerts. These fields are not rendered in the current Analytics UI. The route accepts an optional department parameter, but the UI has no department filter. No analytics export, print, or drill-down workflow is implemented. No patient or doctor business data is translated.

## Defects found and fixes

- Medicine availability, low stock, and near-expiry labels were hardcoded in English. They now use the centralized `tr()` translations; quantities use the shared number formatter. Stored medicine names remain unchanged.
- The captured collections chart had no visible title or translated series name in its tooltip. Added a localized chart title and tooltip series label; date, currency axis, and tooltip values continue to use shared formatters.
- Analytics API failures bypassed the localized error helper. Analytics errors now use the existing `pharmacyError()` translation/fallback behavior, with a translated Hindi fallback.
- The Super Admin hospital selector used raw English option expressions. It now uses existing centralized translations.
- Loading was not exposed as a status to assistive technology. Analytics loading now uses `role="status"`.
- In dark mode, KPI values, chart axes, and API error text had insufficient contrast. Added Analytics-scoped theme styles and verified computed colors in the browser.
- At tablet width, the four-column KPI grid clipped longer currency values. Analytics KPIs switch to two columns below 900px; rendered tests assert that cards do not overflow.
- The `refundsPaise` API value was formatted as whole rupees. It is now converted from paise for display only and formatted through the shared currency formatter; the API value and financial calculations are unchanged.

## Files changed

- `frontend/src/components/admin/OperationsPage.jsx` — Analytics-only rendering, error, labels, and paise display changes.
- `frontend/src/components/admin/AnalyticsLocalization.css` — scoped Analytics responsive and dark-theme styles.
- `frontend/src/i18n/messages.js` — English and Hindi Analytics labels and error fallback.
- `frontend/browser/analytics-localization.mjs` — deterministic rendered browser matrix and assertions.
- `frontend/package.json` — `test:analytics-localization` script.

No backend, API contract, permissions, calculations, database guard, database, migration, or unrelated module was changed.

## Rendered verification

`npm.cmd run test:analytics-localization` passed: **1 matrix test, 0 failed, 0 skipped**. It exercised English/Hindi, light/dark, and desktop (1440px), tablet (768px), and mobile (390px) configurations. In each configuration it checked:

- Rendered KPI labels, localized number/currency/percentage/date formatting, and unchanged stored medicine names.
- Date filter query values.
- Chart dates in the hospital timezone, hover interaction, localized tooltip label/value, and tooltip theme contrast.
- Stock alert availability and status wording.
- Loading, empty chart, and API error states.
- No document-level or KPI-card horizontal overflow; dark-mode KPI and chart text contrast.

The run captured **49 screenshots** under `frontend/test-results/phase8a/analytics/`. Inspected screenshots include:

- `analytics-en-light-1440.png` — English desktop dashboard and chart.
- `analytics-hi-light-1440.png` — Hindi desktop labels, date ticks, and localized numbers.
- `analytics-hi-light-768.png` — tablet KPI grid and currency fit after the responsive fix.
- `analytics-hi-dark-390.png` — Hindi mobile dashboard and dark-mode contrast.
- `analytics-tooltip-hi-dark-390.png` — localized chart tooltip in dark mode.
- `analytics-loading-hi-light-390.png` — rendered loading state.
- `analytics-empty-hi-light-390.png` — empty chart state.
- `analytics-error-hi-dark-390.png` — translated API failure and dark error styling.

No remaining untranslated Analytics interface strings were found in the rendered screen. Stored hospital, medicine, doctor, and department names remain business data and are intentionally not translated.

## Regression results

- `npm.cmd run test:analytics-localization` — **PASS**, 1 test passed, 0 failed, 0 skipped; final run duration about 44 seconds.
- `npm.cmd test` — **PASS**, 12 passed, 0 failed, 0 skipped.
- `npm.cmd run lint` — **exit code 0**. One existing warning remains in `src/components/admin/Phase4AdminPage.jsx:29:100` (`react(set-state-in-effect`); no Analytics lint warning was reported.
- `npm.cmd run build` — **PASS**, 2,599 modules transformed. Vite retains its bundle-size warning for the main JavaScript chunk (501.96 kB minified).
- Backend regression — **NOT RUN**. No backend code changed; browser tests used deterministic API mocks. No database or database guard was accessed.

## Known limitations

- Doctor workload, department performance, general inventory alerts, bed occupancy percentage, outstanding amount, and refund trends are present in the API response but are not shown in the current Analytics UI. Implementing these views was outside the existing rendered feature scope.
- Native date input presentation remains browser-controlled; displayed chart dates use the selected locale and hospital timezone.
- A failed refresh displays a localized error while retaining the last successfully loaded Analytics values. This existing refresh behavior was not changed.
- No analytics export, print, or drill-down action is currently exposed.
