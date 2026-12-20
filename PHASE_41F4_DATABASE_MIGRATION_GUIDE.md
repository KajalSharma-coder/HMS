# Phase 41F.4 — Blood Bank Database Migration Guide

**Target Database:** `careflow_hms_staging`  
**Cloud Auto-Index:** Disabled (`autoIndex: false`).  
**Deployment Guard:** All Blood Bank write endpoints return `HTTP 503 BLOODBANK_INDEXES_NOT_READY` until the 10 required unique indexes exist and are verified.

## 1. Required Collections (`staging-module-indexes.ps1 -Module bloodbank`)
- `bloodbankconfigs` (`BloodBankConfig`)
- `blooddonors` (`BloodDonor`) — unique `hospital_1_donorNumber_1`, `hospital_1_mobile_1`
- `blooddonations` (`BloodDonation`) — unique `hospital_1_donationNumber_1`, `hospital_1_containerId_1`
- `bloodunits` (`BloodUnit`) — unique `hospital_1_unitNumber_1`, `hospital_1_donation_1_componentType_1`, plus status/group/component/expiry index
- `bloodbankrequests` (`BloodBankRequest`) — unique `hospital_1_requestNumber_1`, partial unique `hospital_1_requestKey_1`
- `bloodtransfusions` (`BloodTransfusion`) — unique `hospital_1_unit_1`
- `bloodrecalls` (`BloodRecall`) — unique `hospital_1_recallNumber_1`

## 2. Operator Execution Commands
```powershell
.\staging-module-indexes.ps1 -Module bloodbank -Mode DryRun
.\staging-module-indexes.ps1 -Module bloodbank -Mode Apply
```
Never use `--sync` on staging. Zero existing indexes are dropped or modified.

