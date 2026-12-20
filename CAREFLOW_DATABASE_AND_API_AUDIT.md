# Careflow HMS — Database and API Audit

## 1. Inventory Summary
- **Mongoose Model Files:** `39` files in `backend/src/models/*.js` exporting `56` models (`Role.js` and `Dispensing` in `Operations.js` are legacy/partially superseded).
- **API Route Modules:** `23` mounted modules in `backend/src/app.js:205-227` + `6` direct routes in `app.js`.

---

## 2. Database Integrity & Index Findings
1. **`LedgerEntry` Unique Index Collision (`LedgerEntry.js:10`, `accounts.js:351`) — RESOLVED IN 41C:** Scoped `{ referenceId: 1, entryType: 1 }` partial unique index to non-adjustment entries; adjustments keyed by `{ hospital: 1, adjustmentReference: 1 }`.
2. **`TestBooking` Slot Bottleneck (`TestBooking.js:36`):** `{ hospital: 1, preferredDate: 1, slotStart: 1 }` (`slotReserved: true`) restricts an entire hospital to 1 lab booking per 30-minute slot regardless of `laboratorySection`.
3. **Missing Compound Indexes:**
   - `AuditLog.js`: Missing `{ hospital: 1, createdAt: -1 }` and `{ hospital: 1, actor: 1, createdAt: -1 }`.
   - `Payment.js`: Missing `{ hospital: 1, status: 1, capturedAt: -1 }`.
   - `Expense.js`: Missing `{ hospital: 1, status: 1, createdAt: -1 }`.
   - `Notification.js`: Missing `{ providerReference: 1, provider: 1 }` for webhook lookups (`notifications.js:736`).
   - `Patient.js`: Missing `{ hospital: 1, email: 1 }`.
   - `Operations.js`: `Prescription`, `PurchaseOrder`, `StockTransfer`, `GeneralInventoryTransfer`, `StockRequest` lack `{ hospital: 1, status: 1, createdAt: -1 }`.
   - `HrOperations.js` (`AttendanceRecord`): Missing partial unique index on `{ hospital: 1, employee: 1 }` where `checkOutAt: null`.
4. **Orphaned `BrandingAsset` Buffers (`BrandingAsset.js`):** Replacing or removing hospital logos or doctor photos leaves orphaned binary documents in MongoDB.

---

## 3. API & Backend Route Findings
1. **Shadowed Routes (`app.js:225-226`, `operations.js:28-31`):** `generalInventory.js` shadows 4 `/inventory-items*` routes in `operations.js`.
2. **Broken Dashboard Queries (`dashboard.js:111-118, 162-165`) — RESOLVED IN 41C:** Switched to `StockBatch.availableQuantity` and `DispensingEvent`.
3. **Accounts API Bugs (`accounts.js:271, 315-319, 364-378`):** `/summary` passes `capturedAt` filter to `LedgerEntry` (`createdAt`) returning `0`; `POST /refunds` lacks transaction around balance check; `/reconciliation?mode=gateway` queries `OFFLINE-*` payments against Razorpay.
4. **Discharge Clearance & Portal Divergence (`discharges.js:31`, `phase4Public.js:162-172`):** `PATCH /:id/complete` ignores `requireBillingClearance`; portal discharge skips `bedHistory`, `pharmacyCharges`, and paid-test exclusion.
5. **Unbounded `.find()` Queries:** Found in `operationsReports.js:87-98,158-167`, `accounts.js:281`, `operations.js:32`, `admissions.js:20`, `inpatient.js:110-115,578`, `announcements.js:16`, `notifications.js:661-677`, `publicPortal.js:120,136,514`.
6. **Validation Gaps:** `operations.js`, `generalInventory.js`, `prescriptions.js`, `operationsReports.js`, and several `inpatient.js` / `hr.js` / `hospitals.js` routes lack `express-validator` rules and `isValidObjectId` checks; `admissions.js:33` omits `validationResult(req)`.
7. **Outbox & Timezone Gaps (`notifications.js:560,684,718`, `hr.js:35-40`, `inpatient.js:358`):** Single-row 3s outbox polling (`server.js:52`), hardcoded `+05:30` / UTC date parsing instead of `hospital.settings.timezone`, and `payments.js:145,170` missing `invoiceNumber` for default WhatsApp templates.

