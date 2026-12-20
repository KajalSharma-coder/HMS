# Careflow HMS — Phase 41D Reliability Remediation Report

**Date:** 2026-12-20  
**Baseline Commit:** `43124fb` (`origin/main`)  
**Scope:** Remediation of all 13 original P2 findings (`CF-AUDIT-018` through `CF-AUDIT-030`) and Phase 41C closure.

---

## Summary of P2 Remediations (`CF-AUDIT-018` – `CF-AUDIT-030`)

| Issue ID | Module | Root Cause | Files Modified | Implemented Solution | Final Status |
|---|---|---|---|---|---|
| `CF-AUDIT-018` | Accounts / Refunds | `POST /refunds` checked refundable balance outside a transaction, permitting concurrent over-refunding | `backend/src/routes/accounts.js` | Wrapped `POST /refunds` in `session.withTransaction(...)`, atomically touching the parent `Payment` document via `findOneAndUpdate` to serialize concurrent refund reservations | **Resolved & DB-Verified** |
| `CF-AUDIT-019` | Accounts / Reconciliation | `GET /reconciliation?mode=gateway` queried `OFFLINE-*` payments against Razorpay APIs | `backend/src/routes/accounts.js` | Excluded `gatewayPaymentId: { $not: /^OFFLINE-/i }` from `localPayments` and skipped refunds tied to `OFFLINE-*` payments in gateway reconciliation | **Resolved** |
| `CF-AUDIT-020` | Admissions / Beds | `PATCH /rooms/:id/toggle-status` deactivated rooms without marking their `Bed` records inactive | `backend/src/models/Bed.js`, `backend/src/routes/admissions.js`, `backend/src/routes/dashboard.js` | Added `Bed.isActive`, synced `Bed.updateMany({ room }, { $set: { isActive: room.isActive } })`, and filtered `isActive: { $ne: false }` in `dashboard.js` & `admissions.js` | **Resolved & DB-Verified** |
| `CF-AUDIT-021` | Lab / HR | `tests.js:36` scoped `lab_staff` using self-editable `User.jobTitle` (`hr.js:84-98`) | `backend/src/routes/hr.js`, `backend/src/routes/tests.js` | Locked `jobTitle` from `PATCH /hr/me/profile` and removed `jobTitle` dependency from `bookingFilter(req)` | **Resolved & DB-Verified** |
| `CF-AUDIT-022` | Laboratory | `TestBooking` unique index `{ hospital, preferredDate, slotStart }` capped entire hospital at 1 lab booking/slot | `backend/src/models/TestBooking.js`, `backend/src/models/Hospital.js`, `backend/src/routes/tests.js`, `backend/src/routes/phase4Public.js` | Scoped unique index to `{ hospital, assignedLab, preferredDate, slotStart, slotNumber }` with configurable `Hospital.settings.labSlotCapacity` (default `5`) | **Resolved & DB-Verified** |
| `CF-AUDIT-023` | Clinical History | `PATCH /appointments/:id/vitals` allowed post-finalization edits; `Prescription.amendments` omitted `previousItems` | `backend/src/routes/appointments.js`, `backend/src/routes/prescriptions.js`, `backend/src/models/Operations.js` | Blocked vitals updates (`409`) when `clinicalStatus === 'finalized'`; snapshotted `previousItems` into `Prescription.amendments` | **Resolved & DB-Verified** |
| `CF-AUDIT-024` | Notifications / WA | `payment_success` & `refund_completed` in `services/payments.js` omitted `invoiceNumber` for default WhatsApp templates | `backend/src/services/payments.js` | Added `invoiceNumber` (with safe reference fallback) to both `payment_success` and `refund_completed` `notifyEvent` payloads | **Resolved** |
| `CF-AUDIT-025` | Timezone | `hr.js` `shiftWindow` parsed shift times in `.000Z` UTC instead of `hospital.settings.timezone` | `backend/src/utils/timezone.js`, `backend/src/routes/hr.js` | Created centralized `localInstant` / `localDateKey` / `timezoneOffsetMs` utility and updated `shiftWindow` | **Resolved & Verified** |
| `CF-AUDIT-026` | HR Attendance | `AttendanceRecord` lacked a DB-level partial unique index preventing concurrent open check-ins | `backend/src/models/HrOperations.js` | Added partial unique index `{ hospital: 1, employee: 1 }` where `checkOutAt: null` and `checkInAt: { $type: 'date' }` | **Resolved & DB-Verified** |
| `CF-AUDIT-027` | Reports / RBAC | `operationsReports.js:29` checked `customPermissions` instead of `effectivePermissions` | `backend/src/routes/operationsReports.js` | Updated `hasPermission()` to use `user.effectivePermissions \|\| resolveEffectivePermissions(user)` | **Resolved** |
| `CF-AUDIT-028` | Routes / Dead Code | `operations.js` contained 4 `/inventory-items*` routes shadowed by `generalInventory.js` | `backend/src/routes/operations.js` | Removed the 4 shadowed legacy routes from `operations.js` | **Resolved** |
| `CF-AUDIT-029` | Super Admin UI | `CustomizationPage` showed no-op `Save draft`/`Publish` for Super Admin; `HospitalsPage` pager was permanently disabled | `frontend/src/components/admin/CustomizationPage.jsx`, `frontend/src/components/admin/HospitalsPage.jsx` | Hid hospital-only `Save draft`/`Publish` for Super Admin platform governance and wired real pagination (`pageSize=10`, page reset on search/filter) in `HospitalsPage` | **Resolved & Build-Verified** |
| `CF-AUDIT-030` | Test Infra | No reusable script to run full DB-backed backend suite against `hmsP7` cleanly | `scripts/test-backend.mjs`, `CAREFLOW_TEST_DATABASE_CONFIGURATION_GUIDE.md` | Added `scripts/test-backend.mjs` that verifies port `27018`, runs `guard.js`, sets isolated test env, and executes `node --test --test-concurrency=1` | **Resolved & Verified** |

