# Phase 41F.3 — Operation Theatre Database Migration Guide

**Target Database:** `careflow_hms_staging`  
**Cloud Auto-Index:** Disabled (`autoIndex: false`).  
**Deployment Guard:** All OT write endpoints return `HTTP 503 OT_INDEXES_NOT_READY` until the required unique and scheduling indexes are created and verified on staging.

---

## 1. Required Collections & Indexes (`staging-module-indexes.ps1 -Module ot`)

| Collection | Model | Key Indexes (excluding `_id_`) |
| --- | --- | --- |
| `operationtheatres` | `OperationTheatre` | `hospital_1`, `status_1`, `hospital_1_theatreCode_1` (unique), `hospital_1_status_1_isActive_1` |
| `surgicalprocedures` | `SurgicalProcedure` | `hospital_1`, `hospital_1_code_1` (unique), `hospital_1_category_1_isActive_1` |
| `surgerycases` | `SurgeryCase` | `hospital_1`, `patient_1`, `urgency_1`, `status_1`, `paymentStatus_1`, `hospital_1_caseNumber_1` (unique), `hospital_1_requestKey_1` (unique partial `requestKey: { $type: 'string', $gt: '' }`), `hospital_1_theatre_1_scheduledStart_1_scheduledEnd_1`, `hospital_1_status_1_urgency_1_scheduledStart_1`, `hospital_1_patient_1_createdAt_-1` |

No existing Emergency, Radiology, Laboratory, Attendance, or Ledger indexes are touched or dropped.

---

## 2. Operator Execution Commands

In your PowerShell session where `$stagingUri` is set:

**Dry run (read-only):**
```powershell
.\staging-module-indexes.ps1 -Module ot -Mode DryRun
```

**Apply (prompts to type `APPLY`):**
```powershell
.\staging-module-indexes.ps1 -Module ot -Mode Apply
```

Never use `--sync` on staging.

