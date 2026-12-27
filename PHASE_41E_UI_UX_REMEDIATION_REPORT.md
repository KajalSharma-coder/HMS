# Phase 41E — UI/UX Remediation Report

## Original P3 UI/UX Findings Resolved

### `CF-AUDIT-031` — Patient Portal UX (`frontend/src/components/PatientPortal.jsx`)
- Changed notification bell badge from `notificationHistory.length` to unread count (`notificationHistory.filter((n) => !n.read).length`).
- Included `'home'` in the notification history `useEffect` dependency step list so unread badge counts are accurate immediately on the Patient Portal home view.
- Updated Patient ID recovery sign-in action to populate `identifier: id, patientId: id, mobile: recoveryForm.mobile`.
- Replaced stale OTP-only logout copy with accurate password-based sign-in messaging (EN & HI).

### `CF-AUDIT-032` — Appointments Drawer UX (`frontend/src/components/admin/AppointmentsPage.jsx`)
- Added `Remove` button on digital prescription medicine rows (`rxItems.length > 1`).
- Removed duplicate `Cancel`, `No show`, and `Complete` buttons from the `Appointment Management Actions` drawer body while retaining `Reschedule` (guarded by `canEditAppointments`).
- Guarded sticky footer `Cancel`, `No show`, and `Complete` buttons with `canEditAppointments`.
- Replaced hardcoded ward `<option>` list in preferred ward selector with dynamic categories fetched from `/admissions/categories` (with safe fallback to the 4 default categories).

### `CF-AUDIT-033` — Notification Management UI (`frontend/src/components/admin/NotificationManagement.jsx`)
- Added `canManageNotifications` permission guard on `Retry` and `Resend` controls.
- Added `variablesInput` string state so users can type commas freely and parse variables cleanly on submit.

### `CF-AUDIT-036` — Currency Formatting Consistency
- `frontend/src/components/admin/AdmissionDischargePage.jsx`: Added `currency = user?.hospital?.settings?.currency || 'INR'`, replaced all 16 hardcoded `lang, 'INR'` calls with `lang, currency`, and parameterized `(INR)` field labels using `${currency}`.
- `frontend/src/components/admin/AccountsPage.jsx`: Replaced hardcoded `tr("INR")` pill and `tr('Amount (INR)')` labels with dynamic `currency`.
- `frontend/src/components/admin/Phase4AdminPage.jsx`: Replaced hardcoded `` `₹${r.applicableFee}` `` with `formatCurrency(r.applicableFee, language, currency)` and `tr('Free')`.
- `frontend/src/i18n/messages.js`: Added EN/HI translations for `Daily charges` and `Free`.

### Design System & Polish (`frontend/src/index.css`)
- Added semantic CSS custom properties (`--cf-*`), standardized `:focus-visible` outlines, `@media (prefers-reduced-motion: reduce)`, and `@media print` rules.
- Preserved the public website (`PublicWebsite.jsx`) and its luxury dark navbar/footer unchanged.

## Verification

- `npm.cmd run build`: Passed (0 errors, 4.78s).
- `npm.cmd run lint`: Passed (0 errors, 52 warnings).
- `npm.cmd test --workspace=frontend`: **13/13 passed**.

