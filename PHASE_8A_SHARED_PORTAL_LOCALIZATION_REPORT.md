# Phase 8A — Shared Patient Portal Localization Report

**Status: COMPLETE WITH DOCUMENTED LIMITATIONS.** This report covers the shared Patient Portal payment and history labels. The targeted rendered test verifies English and Hindi labels and mock payment history; it does not exercise live backend or payment gateway behavior.

## Changes made

- `frontend/src/i18n/portal.js`: added centralized English and Hindi entries for payment history, notification history, notification empty state, receipt, and retry payment. Updated the Hindi translation for the shared `noResults` text to “अभी दिखाने के लिए कोई रिकॉर्ड नहीं है।” English remains “No records to show yet.”
- `frontend/src/components/PatientPortal.jsx`: localized the payment and notification history headings and notification empty state. Payment rows now render localized status labels and locale-formatted amounts while retaining stored descriptions and transaction identifiers as business data. Receipt and retry actions use centralized translations.
- `frontend/src/components/PatientPortal.css`: portal language and back controls use the theme text color. This fixes poor contrast observed in the dark portal theme.
- `frontend/browser/patient-portal-localization.mjs`: added a rendered Playwright workflow test using mocked portal APIs and the existing Vite/Playwright setup.
- `frontend/package.json`: added `test:portal-localization` to run the rendered test.

The shared owner is `PatientPortal.jsx`, used at the public hospital portal route. Dictionary strings are supplied through the existing `getPortalMessages` translation system in `portal.js`. Patient-provided data, stored payment descriptions, transaction IDs, and identifiers remain untranslated.

## Rendered coverage

The browser workflow authenticated a mock patient, opened Patient Services and the history view, verified the payment heading and empty-history copy in English and Hindi, and checked multiple history categories. It then rendered populated payments and verified that transaction IDs and stored descriptions stayed intact while the status and Receipt/Retry actions followed the selected language. It exercised both `care-teal` (light) and `midnight` (dark) themes.

The test checked desktop (1440px), tablet (768px), and mobile (390px) layouts for horizontal overflow and history-card clipping. The browser test also checked for page errors. It does not exercise live payment processing or real patient records.

## Screenshot review

The rendered test captured screenshots for the payment/history screen in English and Hindi, in both themes, at desktop, tablet, and mobile sizes:

- `frontend/test-results/phase8a/patient-portal-care-teal-en-1440.png`
- `frontend/test-results/phase8a/patient-portal-care-teal-hi-1440.png`
- `frontend/test-results/phase8a/patient-portal-care-teal-hi-768.png`
- `frontend/test-results/phase8a/patient-portal-care-teal-hi-390.png`
- `frontend/test-results/phase8a/patient-portal-midnight-en-1440.png`
- `frontend/test-results/phase8a/patient-portal-midnight-hi-1440.png`
- `frontend/test-results/phase8a/patient-portal-midnight-hi-768.png`
- `frontend/test-results/phase8a/patient-portal-midnight-hi-390.png`

Visual inspection sampled the light desktop English screen and dark desktop and mobile Hindi screens. Review found low-contrast back/language controls in dark mode; these were corrected and the browser test and screenshots were rerun. The inspected post-fix screens showed readable Hindi, no visible clipping or overlap, and no horizontal overflow at the tested sizes.

## Verification results

- Rendered Patient Portal browser test: **PASS**, 1 test, 0 failures (`npm.cmd run test:portal-localization`).
- Existing frontend tests: **PASS**, 12 tests, 0 failures (`npm.cmd test`).
- Frontend lint: **completed with one existing warning** (`npm.cmd run lint`): `src/components/admin/Phase4AdminPage.jsx:29:100`, `react(set-state-in-effect)`. This is in the separate admin Phase 4 page and is not directly related to the Patient Portal change, so it was not modified.
- Production build: **PASS** (`npm.cmd run build`).
- Backend regression: **not run**; this task changed no backend code, contracts, or database behavior and did not access a database.

## Remaining defects and limitations

- No remaining untranslated strings were found in the payment/history headings and empty states covered by this change. English and Hindi switching was verified on the rendered portal.
- The rendered test uses mocked API data; it does not verify live backend responses, real payment gateway behavior, or patient-specific data.
- The pre-existing lint warning above remains open outside the scope of this portal-only change.
- The earlier Medical Tests and Admissions & Discharge reports retained these shared labels as unresolved. The present browser assertions and screenshots resolve those stale references; their reports were reconciled to cite this evidence.
