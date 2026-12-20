# Careflow HMS — Phase 41C Workflow Remediation Report

**Date:** 2026-12-20  
**Baseline Commit:** `e683aee` (`origin/main`)  
**Scope:** Remediation of all 11 P1 audit findings (`CF-AUDIT-007` through `CF-AUDIT-017`) and resolution of the `HMS_TEST_MONGODB_URI` full backend regression testing blocker.

---

## 1. Summary of P1 Remediations

| Issue ID | Module | Root Cause | Files Modified | Implemented Fix | Status |
|---|---|---|---|---|---|
| `CF-AUDIT-007` | Staff Directory | `DirectoryPage.jsx` used `._id` on records where `publicUser()` returns `id`, causing `/users/undefined/...` calls | `frontend/src/components/admin/DirectoryPage.jsx` | Normalized record ID lookup (`row?.id \|\| row?._id`) across update, status toggle, profile view, password reset, activity logs, department drill-down, and doctor photo upload/delete; added empty-ID guard | **Resolved** |
| `CF-AUDIT-008` | Accounts | `AccountsPage.jsx` omitted `setTo` from `useState('')`, throwing `ReferenceError: setTo is not defined` | `frontend/src/components/admin/AccountsPage.jsx`, `frontend/src/i18n/messages.js` | Destructured `[to, setTo] = useState('')`, added `from > to` date-range validation, and added a localized `Reset filters` button | **Resolved** |
| `CF-AUDIT-009` | Patient Portal | Empty revisit CTA called undefined `selectService('appointment')`; `openService` lacked `'payments'` | `frontend/src/components/PatientPortal.jsx` | Replaced `selectService('appointment')` with `openService('doctors')` and added `'payments'` handling in `openService` | **Resolved** |
| `CF-AUDIT-010` | Inpatient Care / Nursing | `InpatientCareWorkspace.jsx` read `care?.mar` / `care.mar` instead of `care.marTasks` | `frontend/src/components/admin/InpatientCareWorkspace.jsx` | Updated MAR KPI and overdue alert calculations to read `care?.marTasks`; replaced non-existent `activeHospitalId` with Super Admin hospital selector | **Resolved** |
| `CF-AUDIT-011` | Global History | `PreviousHistoryPanel.jsx` passed `{ tab, search }` as 2nd argument (`tabId`) instead of 3rd (`intent`) | `frontend/src/components/ui/PreviousHistoryPanel.jsx` | Updated `onNavigate(item.targetNav, item.targetTab \|\| '', { search: item.recordId })` | **Resolved** |
| `CF-AUDIT-012` | Accounts / Ledger | `LedgerEntry` unique index `{ referenceId: 1, entryType: 1 }` blocked >1 `'adjustment'` per payment (`E11000`) | `backend/src/models/LedgerEntry.js`, `backend/src/routes/accounts.js` | Scoped `{ referenceId: 1, entryType: 1 }` with `partialFilterExpression` to non-adjustment entries (`payment_received`, `refund_issued`, `expense_recorded`, `pharmacy_sale`); kept `{ hospital: 1, adjustmentReference: 1 }` unique partial index for adjustments + idempotency key support | **Resolved** |
| `CF-AUDIT-013` | Accounts / Summary | `GET /api/v1/accounts/summary` passed `filter` (`capturedAt`) to `LedgerEntry.aggregate` instead of `ledgerFilter` (`createdAt`) | `backend/src/routes/accounts.js` | Passed `ledgerFilter` (with `createdAt` and `serviceType`) to `LedgerEntry.aggregate` | **Resolved** |
| `CF-AUDIT-014` | Pharmacy & Inventory | `POST /purchase-orders/:id/receive` and `POST /transfers/:id/receive` called `StockBatch.create()`, throwing `E11000` on existing `(hospital, medicine, warehouse, batchNumber)` | `backend/src/routes/operations.js` | Updated both transactional handlers to look up existing `StockBatch` in session and increment `purchaseQuantity` + `availableQuantity` when present, or create when new | **Resolved** |
| `CF-AUDIT-015` | Dashboard | `dashboard.js` queried non-existent `StockBatch.quantity`, `items.dispensedQuantity`, and legacy `Dispensing` | `backend/src/routes/dashboard.js` | Switched stock queries to `StockBatch.availableQuantity` (excluding expired/recalled) and pharmacy queries to `DispensingEvent` | **Resolved** |
| `CF-AUDIT-016` | Discharge | `PATCH /api/v1/discharges/:id/complete` ignored `Hospital.settings.requireBillingClearance` and `allowBillingOverride` | `backend/src/routes/discharges.js` | Enforced `requireBillingClearance` when `pendingAmount > 0`, supporting authorized `allowBillingOverride` with audited `billingOverrideReason` (>= 5 chars) | **Resolved** |
| `CF-AUDIT-017` | HR & Role Navigation | `HrOperationsPage.jsx` read `activeHospitalId`, mapped `'roster'` to `'overview'`; `RoleDashboards.jsx` passed `tab: 'leave'` and routed doctor inpatient rounds to hidden `'Nursing'` | `frontend/src/components/admin/HrOperationsPage.jsx`, `frontend/src/components/admin/RoleDashboards.jsx` | Normalized `'leave'` -> `'leaves'` and preserved `'roster'` in `HrOperationsPage`; replaced `activeHospitalId` with Super Admin hospital selector; routed doctor inpatient rounds to authorized `'Admission & Discharge'` (`Admissions`) | **Resolved** |

---

## 2. Intentional Product Decisions Documented

- **Doctor Nursing Navigation (`App.jsx:422`):** `Nursing` remains intentionally hidden from the `doctor` sidebar navigation. Doctor inpatient rounds on the Doctor dashboard (`RoleDashboards.jsx`) now route to `Admission & Discharge` (`Admissions`), keeping clinical admission visibility in an authorized clinician workspace without exposing Nursing-only MAR/care-task workflows.

