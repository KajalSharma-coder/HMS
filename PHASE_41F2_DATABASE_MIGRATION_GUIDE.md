# Phase 41F.2 — Radiology Database Migration Guide

**Target Database:** `careflow_hms_staging`  
**Cloud Auto-Index:** Disabled (`autoIndex: false`).  
**Safety Policy:** **Do NOT use `--sync` on staging.** Create only the 4 new `radiology*` collection indexes via Mongoose `createIndexes()`.

---

## 1. Required Schema Indexes

| Collection | Model | Indexes (excluding `_id_`) |
| --- | --- | --- |
| `radiologyservices` | `RadiologyService` | `hospital_1`, `hospital_1_code_1` (unique), `hospital_1_modality_1_isActive_1` |
| `radiologyequipments` | `RadiologyEquipment` | `hospital_1`, `status_1`, `hospital_1_equipmentId_1` (unique), `hospital_1_modality_1_status_1` |
| `radiologyrequests` | `RadiologyRequest` | `hospital_1`, `patient_1`, `priority_1`, `status_1`, `hospital_1_requestNumber_1` (unique), `hospital_1_requestKey_1` (unique partial `requestKey: { $type: 'string', $gt: '' }`), `hospital_1_equipment_1_scheduledStart_1_scheduledEnd_1`, `hospital_1_status_1_priority_1_requestedAt_-1`, `hospital_1_patient_1_requestedAt_-1` |
| `radiologyimageassets` | `RadiologyImageAsset` | `hospital_1`, `request_1`, `storageKey_1` (unique) |

No existing collections are altered, dropped, or backfilled. `EmergencyCase.radiologyIntegrationStub` is updated dynamically on new emergency radiology requests.

---

## 2. Operator PowerShell Command (Targeted `createIndexes()` Only)

Run in your existing PowerShell session where `$stagingUri` is set (never commits or prints credentials):

```powershell
$env:HMS_DEPLOY_ENV = "staging"
$env:MONGODB_URI = $stagingUri
node -e @"
const mongoose = require('mongoose');
const { RadiologyService, RadiologyEquipment, RadiologyRequest, RadiologyImageAsset } = require('./backend/src/models/Radiology');
(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  if (mongoose.connection.name !== 'careflow_hms_staging') {
    throw new Error('Refusing to run against unexpected database: ' + mongoose.connection.name);
  }
  const models = [RadiologyService, RadiologyEquipment, RadiologyRequest, RadiologyImageAsset];
  for (const m of models) {
    await m.createIndexes();
    const idx = await m.collection.indexes();
    console.log(m.collection.collectionName, 'indexes:', idx.length, idx.map(i => i.name).join(', '));
  }
  await mongoose.disconnect();
})().catch(e => { console.error(e.message); process.exit(1); });
"@
Remove-Item Env:MONGODB_URI -ErrorAction SilentlyContinue
```

## 3. Rollback Considerations
Because these 4 collections are brand new and additive, rollback does not require restoring earlier collections. Existing clinical, billing, laboratory, and emergency records are unaffected.

