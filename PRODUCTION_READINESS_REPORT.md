# Phase 8A verification report

## Implemented

- Central catalog remains at 10 themes and 5 layouts in `shared/appearance-presets.json`.
- Super Admin can persist platform defaults and enabled presets. Hospital Admin can persist hospital theme/layout/default language. API validation accepts approved IDs only; invalid/disabled stored values fall back safely.
- Theme/platform/hospital branding changes write audit events. Hospital-admin access is constrained to the authenticated hospital.
- Hospital Branding page supports display name, contact data, address, brand colors, welcome message, logo and banner.
- Upload endpoint accepts PNG/JPEG only, checks byte content and structure, enforces 2 MB and 4 megapixel limits, and stores generated UUID filenames outside the static root. JPEG validation checks frame/scan markers but does not decode/re-encode pixels.
- Patient portal consumes hospital theme/branding and default language. Newly generated invoice records keep immutable hospital branding snapshots; uploaded image files are retained to preserve those references.
- English/Hindi infrastructure now covers the patient portal dictionaries, login, navigation/workspace home, appearance settings, and branding page. Hindi locale formatters and Devanagari font fallbacks are in place.

## Verification results

- Frontend lint: passed without warnings (`npm.cmd run lint`).
- Frontend unit tests: 7 passed (`npm.cmd test`), covering locale key parity, preference persistence/fallback, preset counts, and contrast choices.
- Frontend build: passed, 2,597 modules. Vite reports the main minified chunk at 506.20 kB, slightly above its 500 kB warning threshold.
- Selected backend tests: 13 passed using `node --test test/http.test.js test/phase8a.unit.test.js`; these cover unauthenticated endpoint rejection, approved configuration/fallback, tenant helper, image validation, limits, path safety, and storage naming.
- Backend JavaScript syntax checks: passed.

## Remaining gaps

- This report is an earlier foundation verification snapshot. Phase 8A's subsequent module-specific localization coverage and limitations are recorded in `PHASE_8A_FINAL_COMPLETION_REPORT.md` and the ten module reports. This does not upgrade the historical checks below or establish complete product-wide localization outside those documented module scopes.
- No MongoDB-backed integration suite, signed-in cross-hospital HTTP test, authenticated wrong-role test, browser visual/theme/layout/device test, or end-to-end upload-to-invoice test was run. The full backend suite still requires its isolated local replica set.
- JPEG content is structurally validated but not pixel-decoded or re-encoded. Consider a maintained decoder/re-encoder before production.
- Uploads require a private persistent `UPLOAD_DIR` volume. Configure backups for that volume with the database.
- No complete application accessibility/performance/security audit or dependency vulnerability scan was run. No restore rehearsal was performed.

## Safety confirmation

No production or Neon database was accessed. No production migration, deployment, payment, or live notification was performed. Environment examples remain `RAZORPAY_MODE=test` and `NOTIFICATION_DELIVERY_MODE=mock`. This report is not a production approval and does not confirm full Phase 1–7 regression; only the checks listed above were run.

## Commands run

```powershell
cd frontend
npm.cmd run lint
npm.cmd test
npm.cmd run build

cd ..\backend
node --test test/http.test.js test/phase8a.unit.test.js
Get-ChildItem -Path src -Recurse -Filter *.js -File | ForEach-Object { node --check $_.FullName }
```

This document records the earlier foundation checkpoint, not the final Phase 8A closure status. See `PHASE_8A_FINAL_COMPLETION_REPORT.md` for the reconciled module statuses, subsequent verification, and current Phase 8A status. This foundation report is not production approval. Wait for explicit approval before beginning Phase 8B.
