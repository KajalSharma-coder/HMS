# Careflow HMS — Phase 41C Database Migration Guide

## Overview

Phase 41C modifies one MongoDB index on `LedgerEntry` (`CF-AUDIT-012`). Because `autoIndex` is disabled in staging and production (`careflow_hms_staging`, `careflow_hms_prod`), this index migration must be applied safely via an administrative script or `mongosh` before or immediately after deploying Phase 41C.

---

## 1. `LedgerEntry` Partial Unique Index Migration (`CF-AUDIT-012`)

### Change Summary
- **Old Index:** `{ referenceId: 1, entryType: 1 }` (`unique: true`) — blocked multiple `'adjustment'` entries for the same `Payment`.
- **New Index:** `{ referenceId: 1, entryType: 1 }` (`unique: true`, `partialFilterExpression: { entryType: { $in: ['payment_received', 'refund_issued', 'expense_recorded', 'pharmacy_sale'] } }`).
- **Companion Index (Already Exists):** `{ hospital: 1, adjustmentReference: 1 }` (`unique: true`, `partialFilterExpression: { adjustmentReference: { $type: 'string', $gt: '' } }`).

### Pre-Migration Verification (Read-Only)
```javascript
db.ledgerentries.getIndexes()
```

### Safe Migration Steps (`mongosh` / Migration Runner)
1. Drop the legacy non-partial unique index:
   ```javascript
   db.ledgerentries.dropIndex("referenceId_1_entryType_1")
   ```
2. Create the new partial unique index in the background:
   ```javascript
   db.ledgerentries.createIndex(
     { referenceId: 1, entryType: 1 },
     {
       unique: true,
       partialFilterExpression: {
         entryType: { $in: ["payment_received", "refund_issued", "expense_recorded", "pharmacy_sale"] }
       }
     }
   )
   ```
3. Verify indexes:
   ```javascript
   db.ledgerentries.getIndexes()
   ```

### Rollback Plan
If rollback is required (only safe when no duplicate `(referenceId, entryType: 'adjustment')` rows exist):
```javascript
db.ledgerentries.dropIndex("referenceId_1_entryType_1")
db.ledgerentries.createIndex({ referenceId: 1, entryType: 1 }, { unique: true })
```

---

## 2. `StockBatch` Index Verification (`CF-AUDIT-014`)
No schema/index change is required on `StockBatch`. The existing unique index `{ hospital: 1, medicine: 1, warehouse: 1, batchNumber: 1 }` is preserved, and `operations.js` now atomically increments existing batches inside transactions instead of triggering `E11000`.

