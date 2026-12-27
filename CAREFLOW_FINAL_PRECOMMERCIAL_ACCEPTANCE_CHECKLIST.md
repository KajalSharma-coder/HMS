# Careflow HMS — Final Pre-Commercial Acceptance Checklist

- [x] **Software Modules Complete:** OPD, IPD, Nursing, Emergency, Lab, Radiology, OT, Blood Bank (gated), Insurance/TPA (manual), Pharmacy/Inventory, HR/Roster, Accounts/Billing, Patient Portal, Resend Email, Backup/DR & Exports.
- [x] **Backend Regression:** **206/206** tests passed across **51** files on isolated `hmsP7`.
- [x] **Frontend & Accessibility:** **13/13** unit tests, `0` lint errors, production build succeeded, and **10/10** Playwright + `@axe-core/playwright` scenarios passed with `0` critical/serious violations and `0` mobile/tablet overflow.
- [x] **Unicode PDF & XLSX Verified:** SIL OFL-1.1 Noto Sans + Noto Sans Devanagari PDFs verified via `pdf-parse`; XLSX verified via OpenXML ZIP inflation.
- [x] **Production Dependency Audit:** **0** vulnerabilities (`npm audit --omit=dev`).
- [x] **Staging Module Indexes:** **126/126** new-module indexes verified across Emergency, Radiology, OT, Blood Bank, Insurance, and Backup.
- [ ] **External Go-Live Prerequisites (Operator/Business):**
  - [ ] Provision `careflow_hms_prod` Atlas cluster & always-on Render compute.
  - [ ] Provision private S3/R2 bucket, configure `BACKUP_ENCRYPTION_KEY`, and verify cloud restore drill before enabling `BackupSchedule`.
  - [ ] Complete Razorpay Live KYC & live webhook verification.
  - [ ] Complete Meta Business verification for WhatsApp live delivery.
  - [ ] Obtain Blood Centre regulatory license & clinical SOP sign-off before enabling Blood Bank `clinicalActivationEnabled`.

