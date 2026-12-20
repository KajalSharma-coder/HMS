# Careflow HMS — Phase 41D Migration & Deployment Report

**Date:** 2026-12-20  
**Migration Script:** `backend/src/scripts/migrateLedgerIndex41c.js`

---

## 1. Ledger Index Migration (`CF-AUDIT-012`) Verification

Executed against isolated local replica set `hmsP7` (`careflow_hms_phase7_test`):
1. `--dry-run`: Inspected existing `referenceId_1_entryType_1` index, verified `0` non-adjustment duplicates.
2. `--apply`: Idempotently dropped legacy full unique index and created partial unique index for `['payment_received', 'refund_issued', 'expense_recorded', 'pharmacy_sale']`.
3. `--rollback`: Verified rollback restores original full unique index when no multi-adjustment records exist.
4. `--apply`: Re-applied and verified partial unique index in place.

**Cloud Safety Guard:** `migrateLedgerIndex41c.js` refuses `--apply` or `--rollback` when `HMS_DEPLOY_ENV` is `staging` or `production` unless `--allow-cloud` is explicitly supplied by an authorized operator.

---

## 2. Additional Indexes Added in Phase 41D (Safe Non-Breaking)
- `Bed`: `isActive: { type: Boolean, default: true, index: true }`
- `TestBooking`: `{ hospital: 1, assignedLab: 1, preferredDate: 1, slotStart: 1, slotNumber: 1 }` (`unique: true`, `partialFilterExpression: { slotReserved: true }`)
- `AttendanceRecord`: `{ hospital: 1, employee: 1 }` (`unique: true`, `partialFilterExpression: { checkOutAt: null, checkInAt: { $type: 'date' } }`)

