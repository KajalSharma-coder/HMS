# Phase 41F.5 — Insurance, TPA, Cashless & Claims Implementation Report

**Status:** `IMPLEMENTED — PENDING STAGING INDEXES & FINANCIAL ACCEPTANCE`  
**Base Commit:** `4d8c410e00bd414d5d9c26232b950cda6dbfe9ee`  
**Target Environment:** Render Staging (`careflow_hms_staging`) — **zero cloud DB mutations performed**

---

## 1. Architecture & Components Implemented

### Backend
- **Models (`backend/src/models/Insurance.js`):** `InsuranceProvider`, `TpaProvider`, `InsuranceTariff`, `InsurancePolicy`, `InsuranceCase`, `InsuranceClaim`, and `InsuranceSettlement`.
  - Unique `{ hospital, code }` on insurers, TPAs, and tariffs.
  - Unique `{ hospital, patient, policyNumber }` on policies.
  - Partial unique `{ hospital, requestKey }` on cases & claims.
  - **Partial unique `{ hospital, invoice, payerRole }`** on `InsuranceClaim` preventing duplicate active claims against the same canonical `Invoice` and payer slot while permitting `primary` + `secondary` multi-payer claims.
  - Unique `{ hospital, settlementReference }` on `InsuranceSettlement`.
- **Router (`backend/src/routes/insurance.js`, mounted at `/api/v1/insurance` in `backend/src/app.js`):**
  - Fail-closed write-guard (`requireInsuranceIndexes`) returning `503 INSURANCE_INDEXES_NOT_READY` until the 9 required unique indexes exist.
  - Pure integer-paise co-payment & deductible calculator (`calculatePatientResponsibilityPaise`): explicit precedence (non-covered -> deductible -> fixed/percent co-pay -> available coverage cap).
  - Pre-auth versioning (`/cases/:id/preauth`) and idempotent enhancement requests (`/cases/:id/enhancements` locking `InsuranceCase` inside transaction).
  - Validated claim state machine (`/claims/:id/status`), append-only query/response/appeal log (`/claims/:id/queries`), adjudication separating approval from actual fund receipt (`/claims/:id/adjudicate`).
  - Bulk settlement recording (`/settlements`) and **transaction-safe allocation** (`/settlements/:id/allocate`) locking BOTH `InsuranceSettlement` AND `InsuranceClaim` to prevent over-allocation races and writing canonical `LedgerEntry` records.
  - Privacy-safe Patient Portal endpoint (`GET /portal/:slug/summary`) hiding internal queries/notes.
  - Unbounded MongoDB `$group` financial reports (`/reports`).
- **RBAC (`backend/src/config/constants.js`):** Added 13 `insurance:*` permissions (`view`, `providers`, `policies`, `verify`, `create`, `preauth`, `claims`, `adjudicate`, `settle`, `reconcile`, `documents`, `reports`, `manage`).

### Frontend
- **Workspace (`frontend/src/components/admin/InsurancePage.jsx`):** Lazy-loaded chunk (`InsurancePage-*.js`, `11.44 kB` raw / `2.63 kB` gzip) covering Claims, Pre-Auth & Cases, Policies, Insurers & TPAs, and Reports with WCAG 2.1 AA `role="tab"`, `aria-selected`, and `aria-label`.
- **Navigation, Matrix & i18n:** Updated `App.jsx`, `permissionMatrix.js`, and `i18n/messages.js` (EN/HI).

## 2. Preserved Deferred Dependencies
Blood Bank clinical activation & emergency release remain disabled; Cloudflare R2, PACS/DICOMweb, Meta WhatsApp, Razorpay live activation, and Phase 41F.6 Backup & Restore remain untouched/deferred.

