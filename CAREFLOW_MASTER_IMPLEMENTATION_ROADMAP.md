# Careflow HMS — Master Implementation Roadmap

This roadmap sequences the verified fixes from **Phase 41A** into concrete, testable phases.

---

## Phase 41B — Critical Security & Data Integrity Hardening (P0) — **COMPLETED**
1. [x] Fix Doctor lab-booking search `$or` overwrite IDOR (`backend/src/routes/tests.js:37-40, 109`).
2. [x] Disable legacy `POST /api/v1/public/hospitals/:slug/patients` (`publicPortal.js:406-419`).
3. [x] Harden CSRF check in `app.js:122-135` to reject cookie-authenticated mutations missing valid `Origin`/`Referer`.
4. [x] Validate `(hospital, patient, active status)` ownership on `POST /dispensings` `admissionId` (`prescriptions.js`).
5. [x] Add `issuer: 'careflow-hms'` & `algorithms: ['HS256']` verification to `middleware/auth.js:25` and `authVersion` revocation to `Patient` + `middleware/patientPortal.js`.
6. [x] Add global recursive `$`/prototype-key sanitizer in `app.js` + explicit `.create()` allowlists in `accounts.js`, `patients.js`, `tests.js`, `operations.js`, `generalInventory.js`.

## Phase 41C — Broken Essential Workflow & Crash Repairs (P1) — **COMPLETED**
1. **Frontend Runtime Crash Fixes:**
   - [x] `DirectoryPage.jsx`: Fix `row.id || row._id` across all staff CRUD actions.
   - [x] `AccountsPage.jsx`: Add `setTo` in `useState`, date-range validation, and `Reset filters`.
   - [x] `PatientPortal.jsx`: Replace `selectService('appointment')` with `openService('doctors')` and add `'payments'` branch in `openService()`.
   - [x] `InpatientCareWorkspace.jsx`: Read `care?.marTasks || []`, add Super Admin hospital selector, and route Doctor inpatient rounds to `Admission & Discharge` (preserving intentional `Nursing` restriction).
   - [x] `PreviousHistoryPanel.jsx`: Fix `onNavigate(item.targetNav, item.targetTab || '', { search: item.recordId })`.
   - [x] `HrOperationsPage.jsx` & `RoleDashboards.jsx`: Align `'leaves'` and `'roster'` tab IDs and add Super Admin hospital selector.
2. **Backend Financial, Inventory & Discharge Fixes:**
   - [x] `LedgerEntry.js`: Scope `{ referenceId: 1, entryType: 1 }` partial unique index to non-adjustment entries so multiple `'adjustment'` entries per payment succeed.
   - [x] `accounts.js`: Fix `/summary` `ledgerFilter`.
   - [x] `operations.js`: Upsert/increment `StockBatch` on transfer/PO receive to prevent `E11000`.
   - [x] `dashboard.js`: Fix `StockBatch.availableQuantity` and `DispensingEvent` queries.
   - [x] `discharges.js`: Enforce `Hospital.settings.requireBillingClearance` and `allowBillingOverride` on `PATCH /:id/complete`.

## Phase 41D — Reliability, Timezone, Indexes & UI Polish (P2) — **COMPLETED**
1. [x] Sync `Bed.isActive` when deactivating a `Room` (`admissions.js`, `Bed.js`, `dashboard.js`); scope `TestBooking` slot reservation by `assignedLab` + configurable `labSlotCapacity`.
2. [x] Fix UTC hardcoded timezone in `hr.js` `shiftWindow` via centralized `backend/src/utils/timezone.js`.
3. [x] Pass `invoiceNumber` in `payments.js` WhatsApp events (`payment_success`, `refund_completed`).
4. [x] Lock `jobTitle` from `/hr/me/profile`, block post-finalization vitals overwrites, snapshot `previousItems` in `Prescription.amendments`, add `AttendanceRecord` partial unique index, fix `operationsReports` `effectivePermissions`, and remove 4 shadowed `/inventory-items*` routes.
5. [x] Wrap `POST /refunds` in transaction locking parent `Payment`; exclude `OFFLINE-*` from Razorpay gateway reconciliation.
6. [x] Hide hospital-only Save/Publish on `CustomizationPage` for Super Admin, wire real pagination in `HospitalsPage`, and add `scripts/test-backend.mjs` runner for `hmsP7`.

## Phase 41E & 41F.0 — Audit Closure, Optimization & Staging Migration — **COMPLETED**
- [x] Resolved `CF-AUDIT-031`–`038` (`CF-AUDIT-037` dev-only `nodemon`/`minimatch` partially resolved; 0 prod vulnerabilities).
- [x] Complete 40-file backend suite green (**173/173**, exit code `0`); frontend **13/13** pass.
- [x] Staging `careflow_hms_staging` backup/restore verified; `migrateLabSlotIndex41d`, `migrateLedgerIndex41c`, and `db:ensure-indexes` applied.
- [x] Upgraded `/operations/reports/financial` to unbounded MongoDB `$group` aggregations.

## Phase 41F.1 — Emergency & Casualty Management — **COMPLETED**
- [x] Implemented `EmergencyCase` model, `/api/v1/emergency` router, 9 `emergency:*` permissions, lazy-loaded `EmergencyPage` workspace, and `phase41f1.emergency.test.js`.
- [x] Added read-only `GET /api/v1/emergency/cases/:id/billing-summary` aggregating canonical `Payment`/`TestBooking` totals without a duplicate ledger.
- [x] Operator created & verified `emergencycases` indexes on `careflow_hms_staging` (12 total including `_id_`, 0 missing/mismatched).

## Phase 41F.2 — Radiology & Imaging — **IMPLEMENTED & CLOSED (PENDING STAGING INDEXES + S3 BUCKET)**
- [x] Implemented `RadiologyService`, `RadiologyEquipment`, `RadiologyRequest`, `RadiologyImageAsset` (`backend/src/models/Radiology.js`), `/api/v1/radiology` router, 11 `radiology:*` permissions, lazy-loaded `RadiologyPage`, and `phase41f2.radiology.test.js`.
- [x] Connected to & replaced `EmergencyCase.radiologyIntegrationStub` + added Emergency-to-IPD `link-admission` continuity.
- [x] Integrated canonical `Payment`/`Invoice`/`Refund`/`LedgerEntry` billing (all 9 offline payment modes, duplicate prevention, partial refund recalculation bug fixed) and atomic `InventoryStock`/`StockMovement` consumable deductions.
- [x] Implemented zero-dependency private S3-compatible object storage adapter (`radiologyStorage.js`) with cloud fail-safe (`503 STORAGE_NOT_CONFIGURED`), SigV4 pre-signed URLs, quota enforcement, upload-failure cleanup, and deletion audit.
- [x] Added deployment-safety index write-guard (`requireRadiologyIndexes`) and reusable `staging-module-indexes.ps1` utility.
- [x] Verified **176/176** backend tests (42 files), **13/13** frontend tests, `0` lint errors, and authenticated Playwright + `@axe-core/playwright` (`0` critical/serious violations across all 5 staff roles, `0` mobile overflow).
- [x] Operator: all 20 `radiology*` indexes created and verified on `careflow_hms_staging`.
- [ ] External (deferred by operator): configure private S3/R2 bucket for persistent cloud imaging storage & optional live PACS / DICOMweb interoperability.

## Phase 41F.3 — Operation Theatre & Surgical Management — **IMPLEMENTED (PENDING STAGING INDEXES)**
- [x] Implemented `OperationTheatre`, `SurgicalProcedure`, `SurgeryCase` (`backend/src/models/OperationTheatre.js`), `/api/v1/ot` router, 14 `ot:*` permissions, lazy-loaded `OperationTheatrePage`, and `phase41f3.ot.test.js`.
- [x] Transaction-safe concurrent scheduling (theatre + staff overlap checks with prep/clean buffers), pre-op assessment, versioned consent, 3-stage safety checklist, anaesthesia workspace, append-only operative records & amendments, atomic consumables/instrument counts, atomic recovery bed allocation, canonical 9-mode billing & partial refunds, and Patient Portal released-only summaries.
- [x] Fixed `.pub-kicker` contrast on public website; Playwright + `@axe-core/playwright` passed **0 critical/serious violations across all 7 roles + public homepage**.
- [x] Verified **177/177** backend tests (43 files), **13/13** frontend tests, `0` lint errors, and production build.
- [x] Operator: all 17 `ot*` indexes created and verified on `careflow_hms_staging`; cross-theatre concurrency fix live (`a27186a`).

## Phase 41F.4 — Blood Bank & Transfusion Management — **IMPLEMENTED (PENDING STAGING INDEXES)**
- [x] Implemented `BloodBankConfig`, `BloodDonor`, `BloodDonation`, `BloodUnit`, `BloodBankRequest`, `BloodTransfusion`, `BloodRecall` (`backend/src/models/BloodBank.js`), `/api/v1/blood-bank` router, 16 `bloodbank:*` permissions, lazy-loaded `BloodBankPage`, and `phase41f4.bloodbank.test.js`.
- [x] Replaced `SurgeryCase.bloodBankStub` (`active_phase_41f4`); implemented screening/quarantine gates, atomic unit-level reserve/issue (`[200, 409]`), controlled emergency release, donation-level recalls, duplicate-transfusion prevention, adverse reactions, and canonical 9-mode billing + partial refunds.
- [x] Verified **183/183** backend tests (45 files), **13/13** frontend tests, `0` lint errors, production build, and authenticated Playwright + `@axe-core/playwright` (`0` critical/serious violations across all 7 roles).
- [x] Operator: all 32 `bloodbank*` indexes created and verified on `careflow_hms_staging`; safety hardening live (`4d8c410`, clinical activation gate disabled by default).

## Phase 41F.5 — Insurance, TPA, Cashless & Claims — **IMPLEMENTED (PENDING STAGING INDEXES)**
- [x] Implemented `InsuranceProvider`, `TpaProvider`, `InsuranceTariff`, `InsurancePolicy`, `InsuranceCase`, `InsuranceClaim`, `InsuranceSettlement` (`backend/src/models/Insurance.js`), `/api/v1/insurance` router, 13 `insurance:*` permissions, lazy-loaded `InsurancePage`, and `phase41f5.insurance.test.js`.
- [x] Integer-paise co-pay/deductible/limit calc, pre-auth & enhancement idempotency, concurrent duplicate claim protection (`[201, 409]`), multi-payer support, settlement bulk allocation locking (`[200, 409]`), canonical `LedgerEntry` posting, Patient Portal privacy summary, and unbounded reports.
- [x] Verified **189/189** backend tests (47 files), **13/13** frontend tests, `0` lint errors, production build, and sequential Playwright + `@axe-core/playwright` (`0` critical/serious violations across all 7 roles).
- [ ] Operator: run `.\staging-module-indexes.ps1 -Module insurance -Mode DryRun` then `-Mode Apply` on `careflow_hms_staging`.

## Phase 41F.6 — Backup, Restore, Disaster Recovery & Data Export — **IMPLEMENTED (EXTERNAL STORAGE DEFERRED)**
- [x] Implemented `BackupJob`, `BackupSchedule` (`enabled: false`), `RestoreVerification`, `RestoreRequest`, `ExportJob` (`backend/src/models/Backup.js`), `backupCrypto.js` (AES-256-GCM `CFBK1`), `/api/v1/backup` router with fail-closed `requireBackupIndexes`, 14 `backup:*`/`restore:*`/`export:*` permissions, lazy-loaded `BackupExportPage` (`SUPER_ADMIN_NAV` + `HOSPITAL_NAV`), `staging-backup-drill.ps1`, and `staging-module-indexes.ps1 -Module backup`.
- [x] Verified **200/200** backend tests across **50** files (`hmsP7`), including a real `mongodump` -> AES-256-GCM encrypt -> tamper check -> decrypt -> isolated `mongorestore` drill (`phase41f6.backup.test.js`), **13/13** frontend tests, `0` lint errors, production build, and Playwright + `@axe-core/playwright` (`0` critical/serious violations).
- [ ] Operator: run `.\staging-module-indexes.ps1 -Module backup -Mode DryRun` then `-Mode Apply` on `careflow_hms_staging`. External S3/R2 storage & unattended cloud scheduler remain deferred until bucket provisioning.

## Phase 44A — System Integration, Security Hardening & Pre-Commercial Acceptance — **COMPLETE**
- [x] Verified **206/206** backend tests across **51** files (`hmsP7`), **13/13** frontend tests, `0` lint errors, production build, `0` prod `npm audit` vulnerabilities, and **10/10** Playwright + `@axe-core/playwright` scenarios (`0` critical/serious violations across desktop, tablet, and mobile).
- [x] Fixed untrusted CORS `403` status, added `X-Request-Id` correlation, implemented backup stale-worker lease fencing, bundled SIL OFL-1.1 Noto Sans + Noto Sans Devanagari Unicode PDF export (`pdfkit` + `pdf-parse` verified), and fixed Emergency/Public accessibility violations.
- [x] Published pre-commercial readiness matrix, launch blockers, security report, and acceptance checklist (`PHASE_44A_*.md`, `CAREFLOW_FINAL_PRECOMMERCIAL_ACCEPTANCE_CHECKLIST.md`).

## Phase 44B.0 — Final Zero-Cost Acceptance & Launch Preparation — **COMPLETE**
- [x] Verified **209/209** backend tests across **52** files (`hmsP7`), **13/13** frontend tests, `0` lint errors, production build (`5.26s`), `0` prod `npm audit` vulnerabilities, and **10/10** Playwright + `@axe-core/playwright` scenarios (**0** critical/serious violations, **9/10** zero total violations, **0** tablet/mobile overflow) + visual Devanagari PDF rendering.
- [x] Hardened `.cfbk` backup archive filenames with per-lease fence IDs (`${backupId}.${fenceId}.archive.gz.cfbk`), fixed heading-order/h1/table-header accessibility across public & admin modules, created `scripts/check-prod-config.mjs` (`npm run config:check`), and closed OPD+Emergency+Pharmacy+Portal E2E & CSRF-vs-CORS separation tests (`phase44b0.integration.test.js`).
- [x] Published `PHASE_44B0_ZERO_COST_ACCEPTANCE_REPORT.md`, `CAREFLOW_PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `CAREFLOW_ENVIRONMENT_CONFIGURATION_CHECKLIST.md`, `CAREFLOW_INFRASTRUCTURE_REQUIREMENTS.md`, `CAREFLOW_COMMERCIAL_LAUNCH_GO_NO_GO_MATRIX.md`, `CAREFLOW_SYNTHETIC_DEMONSTRATION_GUIDE.md`, and `CAREFLOW_OPERATOR_FINAL_ACTION_CHECKLIST.md`.

## Phase 43 — Razorpay Live Payment Integration & Production Readiness — **READY FOR PRODUCTION ACTIVATION (STAGING IN TEST MODE)**
- [x] Implemented environment-isolated `resolveGatewayConfig` / `isLiveEnvironmentAllowed` (`backend/src/services/payments.js`), separate test/live credentials & webhook secrets, `rzp_test_`/`rzp_live_` prefix validation, and `RAZORPAY_LIVE_ENABLED=true` gate.
- [x] Added multi-tenant merchant & settlement tracking (`Hospital.settings.payment`: `liveApproved`, `merchantAccountId`, `merchantName`, `settlementMode`, `platformFeePercent`; `Payment`: `gatewayMode`, `gatewayFeePaise`, `gatewayTaxPaise`, `netSettlementPaise`, `settlementStatus`, `settlementId`, `settledAt`; `PaymentWebhookEvent`: `gatewayMode`, `hospital`, `merchantAccountId`, `paymentId`).
- [x] Updated `accounts.js` (`GET/PUT /settings`, `/orders`, `/verify`, `submitRefundToGateway`, `POST /webhook` handling all 7 Razorpay events), `PaymentSettingsPage.jsx`, `PatientPortal.jsx` (Test Mode indicator), and `scripts/check-prod-config.mjs`.
- [x] Verified **28/28** targeted & affected backend tests (`payments.unit.test.js`, `phase43.razorpayLive.test.js`, `phase5.test.js`, `clinicalWorkflow.test.js`, `phase21.pharmacy.test.js`, `phase41d.reliability.test.js`), **13/13** frontend tests, `0` lint errors, production build (`4.61s`), and **0** `npm audit --omit=dev` vulnerabilities.
- [ ] External (operator-gated for `careflow_hms_prod`): set `RAZORPAY_LIVE_ENABLED=true`, `RAZORPAY_LIVE_KEY_ID`, `RAZORPAY_LIVE_KEY_SECRET`, `RAZORPAY_LIVE_WEBHOOK_SECRET`, and configure per-hospital `liveApproved` + `merchantAccountId` via Super Admin.

## Phase 42 — External Go-Live Readiness (Externally Gated)
1. Complete Meta Business verification & Utility template approval, then test live WhatsApp delivery.
2. Complete Razorpay live merchant onboarding & live webhook verification when ready to exit Test Mode.
3. Upgrade Render to an always-on instance for uninterrupted background outbox & reminder workers.

