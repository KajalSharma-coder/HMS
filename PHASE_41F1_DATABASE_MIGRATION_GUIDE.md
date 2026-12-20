# Phase 41F.1 — Database Migration Guide

## New Additive Collection & Indexes

New collection: `emergencycases` (model: [EmergencyCase.js](file:///c:/Users/amitk/Downloads/hms/backend/src/models/EmergencyCase.js)).

Indexes defined:
1. `{ hospital: 1, caseNumber: 1 }` — `unique: true`
2. `{ hospital: 1, requestKey: 1 }` — `unique: true`, `partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } }`
3. `{ hospital: 1, status: 1, arrivedAt: -1 }`
4. `{ hospital: 1, triagePriority: 1, status: 1 }`
5. `{ hospital: 1, patient: 1, arrivedAt: -1 }`

No existing collections (`ledgerentries`, `testbookings`, `attendancerecords`, `admissions`, `rooms`, `beds`) require schema migration or destructive changes.

## Staging Operator Command (Additive Only — Never Use `--sync`)

```powershell
npm run db:ensure-indexes
```

`db:ensure-indexes` runs `model.createIndexes()` only, creating the new `emergencycases` indexes cleanly without dropping or modifying any existing staging indexes.

