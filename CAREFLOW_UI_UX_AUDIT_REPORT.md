# Careflow HMS — UI/UX Audit Report

## 1. 6-Viewport Public & Login Responsive Matrix (Playwright Verified)
Tested `48` combinations (`1920×1080`, `1366×768`, `1280×800`, `768×1024`, `390×844`, `360×800` × `/`, `/services`, `/about`, `/contact`, `/privacy-policy`, `/terms-of-service`, `/refund-policy`, `/login`):
- **Horizontal Overflow Failures:** `0 / 48` (`scrollWidth === innerWidth`)
- **Console / Page Errors:** `0`
- **Public Website Luxury UI:** Dark `#0B1525` navbar & footer, `ScrollToTop` reset on fresh navigation, and balanced 2-column `/services` layout verified.

---

## 2. Internal Workspace UI/UX & Functional Findings

| Area | Severity | File & Line | Confirmed Issue |
|---|---|---|---|
| **Staff Directory** | **P1** | `DirectoryPage.jsx:317,344,354,371,386` | Uses `_id` instead of `id` (`auth.js:44`), breaking edit, toggle, password reset, and activity modal (`/users/undefined/...`). |
| **Accounts** | **P1** | `AccountsPage.jsx:38, 188` | Missing `setTo` in `useState` throws `ReferenceError` on "To" date change; dead `'Failed payments'` KPI check; `INR` hardcoded. |
| **Patient Portal** | **P1/P3** | `PatientPortal.jsx:1051-1086,1110,1279,1865,2308` | Empty revisit CTA throws `ReferenceError` (`selectService`); `'payments'` history routes to `'revisit'`; bell badge `0` on home; ID recovery fills `patientId` instead of `identifier`; stale OTP logout message; double-submit window while Razorpay modal open. |
| **Global History Drawer** | **P1** | `PreviousHistoryPanel.jsx:208` | Passes `{ tab, search }` object as 2nd arg (`tabId`) instead of 3rd arg (`intent`) to `navigateTo()`. `HrOperationsPage.jsx:541` omits `onNavigate`. |
| **Nursing & IPD** | **P1** | `InpatientCareWorkspace.jsx:11,293,350`, `App.jsx:422` | Reads `care.mar` instead of `care.marTasks` (KPI=0); uses missing `activeHospitalId`; Doctor blocked from Nursing nav; missing Allergies CRUD UI; missing permission guards on vitals/MAR/handover forms. |
| **HR & Duty Roster** | **P1** | `HrOperationsPage.jsx:13,18,145,369,647,756`, `RoleDashboards.jsx:780-803` | Uses missing `activeHospitalId`; `'leave'` vs `'leaves'` & `'roster'` tab mismatches; duplicate check-in/out UI in `my` mode; hardcoded leave review reason; unbounded 200-row roster fetch. |
| **Appointments Drawer** | **P3** | `AppointmentsPage.jsx:88,755,788,816,870` | Duplicate `Cancel`/`No show`/`Complete` buttons; missing `appointments:edit` UI guard; hardcoded ward categories; no remove-medicine button; missing free-text test input. |
| **Pharmacy & Inventory** | **P2/P3** | `OperationsPage.jsx:57,190,194,207,349,434,437` | `StockRequestsPanel` returns `null` when empty; Goods Receipt shows PO draft form; duplicate heading; weak PO/transfer validation; ignores `prescriptionId` / `requestNumber` intents. |
| **Notifications UI** | **P3** | `NotificationManagement.jsx:35-43`, `SystemStatusPanel.jsx:214` | Comma-separated variables input strips trailing comma; missing filter UI & `notifications:manage` guard on Retry/Resend; `SystemStatusPanel` hardcodes WhatsApp/SMS disabled. |
| **Super Admin** | **P2** | `HospitalsPage.jsx:82,132`, `AdministratorsPage.jsx:184`, `CustomizationPage.jsx:25` | `HospitalsPage` pager permanently disabled & module modal doesn't refresh list; `CustomizationPage` Save/Publish no-op for `super_admin`; `AdministratorsPage` hides suspended hospital in edit dropdown. |
| **Bundle Performance** | **P3** | `frontend/dist/assets/` | `index-*.js` (`428.99 kB` / `92.54 kB` gzip) and `vendor-charts-*.js` (`449.10 kB` / `127.19 kB` gzip) are large; 51 lint warnings (`react/set-state-in-effect`, `exhaustive-deps`). |

