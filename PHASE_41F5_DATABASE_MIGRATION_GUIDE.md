# Phase 41F.5 — Insurance Database Migration Guide

**Target Database:** `careflow_hms_staging`  
**Cloud Auto-Index:** Disabled (`autoIndex: false`).  
**Deployment Guard:** All Insurance write endpoints return `HTTP 503 INSURANCE_INDEXES_NOT_READY` until the 9 required unique indexes exist and are verified.

## Collections (`staging-module-indexes.ps1 -Module insurance`)
- `insuranceproviders` (`hospital_1_code_1` unique)
- `tpaproviders` (`hospital_1_code_1` unique)
- `insurancetariffs` (`hospital_1_code_1` unique)
- `insurancepolicies` (`hospital_1_patient_1_policyNumber_1` unique)
- `insurancecases` (`hospital_1_caseNumber_1` unique, partial unique `hospital_1_requestKey_1`)
- `insuranceclaims` (`hospital_1_claimNumber_1` unique, partial unique `hospital_1_requestKey_1`, partial unique `hospital_1_invoice_1_payerRole_1`)
- `insurancesettlements` (`hospital_1_settlementReference_1` unique)

## Operator Commands
```powershell
.\staging-module-indexes.ps1 -Module insurance -Mode DryRun
.\staging-module-indexes.ps1 -Module insurance -Mode Apply
```
Never use `--sync` on staging. Zero existing indexes are dropped or modified.

