# Phase 41F.2 — Radiology & Imaging Management Module Implementation Report

**Status:** `IMPLEMENTED BUT NOT FULLY VERIFIED` (pending staging index creation, authenticated browser/a11y walkthrough, and live external PACS/DICOM interoperability acceptance)

**Base Commit:** `0d5b035bdde11b3178b6eee628eed441308c15c8`  
**Target Environment:** Render Staging (`careflow_hms_staging`) — **no cloud database mutations performed**

---

## 1. What Was Built

A complete, tenant-isolated Radiology & Imaging Management module integrated into Careflow HMS without rebuilding existing clinical, financial, or authentication infrastructure.

### Backend
- **Models (`backend/src/models/Radiology.js`):**
  - `RadiologyService`: Hospital-scoped imaging catalog (`code`, `name`, `modality`, `bodyRegion`, `chargePaise`, `estimatedMinutes`, `preparationInstructions`, `contrastRequired`, `isActive`).
  - `RadiologyEquipment`: Modality room/machine inventory (`equipmentId`, `name`, `modality`, `manufacturer`, `model`, `roomLocation`, `status`, `maintenanceNotes`, downtime window).
  - `RadiologyRequest`: Full lifecycle request (`requestNumber` via `nextIdentifier('RAD')`, idempotency `requestKey`, source `opd|emergency|ipd|standalone`, priority `routine|urgent|stat`, `statusHistory`, `equipment`, `technician`, `scheduledStart`/`scheduledEnd`, `safetyChecklist`, `acquisitionNotes`, immutable versioned `reportVersions`, `isCritical`/`criticalAcknowledgements`, `imageAssets` refs).
  - `RadiologyImageAsset`: Metadata-only imaging record (`storageKey`, `originalName`, `mimeType`, `sizeBytes`, `sha256`, `dicomMeta`). **No imaging binaries are stored inside MongoDB documents.**
- **API Router (`backend/src/routes/radiology.js`, mounted at `/api/v1/radiology` in `backend/src/app.js`):**
  - Public Patient Portal endpoint (`GET /portal/:slug/reports`) gated by `requirePatientPortal` returning **released** reports only (draft/unverified reports never exposed).
  - Catalog & Equipment CRUD (`/services`, `/equipment`) with hospital scoping and RBAC.
  - Request creation (`/requests`) with idempotent `requestKey`, cross-tenant checks, and automatic `EmergencyCase.radiologyIntegrationStub` replacement when `emergencyCaseId` is supplied.
  - Transaction-safe equipment scheduling (`/requests/:id/schedule`) that atomically touches the `RadiologyEquipment` document inside a MongoDB transaction before overlap checking to prevent snapshot-isolation write skew (`[200, 409]` verified under concurrency). Blocks scheduling on `under_maintenance` / `out_of_service` equipment.
  - Workflow transitions (`/status`), safety checklist (`/checklist`), image acquisition (`/acquire`).
  - Secure private binary upload (`/images`) with magic-byte validation (`application/dicom` `DICM` preamble, `image/jpeg`, `image/png`, `application/pdf`), SHA-256 checksum, 25 MB limit, private disk storage under `RADIOLOGY_STORAGE_DIR` (or `.private_radiology_assets`), and authenticated tenant-scoped streaming (`/images/:assetId/stream`) with `X-Content-Type-Options: nosniff`.
  - Versioned reporting: draft (`/report`), verify & release (`/verify`), immutable amendment creating v2+ while preserving v1 (`/amend`), overwrite protection (`409`).
  - Critical finding marking (`/critical`) and clinician acknowledgement (`/critical/ack`).
  - Unbounded MongoDB `$group` operational reports (`/reports`) and dashboard summary (`/summary`).
- **RBAC (`backend/src/config/constants.js`):**
  - Added 11 granular permissions: `radiology:view`, `radiology:create`, `radiology:schedule`, `radiology:equipment`, `radiology:acquire`, `radiology:report`, `radiology:verify`, `radiology:amend`, `radiology:billing`, `radiology:reports`, `radiology:manage`.
  - Assigned role-appropriate subsets to `doctor`, `nursing_staff`, `receptionist`, and `lab_staff`.

### Frontend
- **Workspace (`frontend/src/components/admin/RadiologyPage.jsx`):**
  - Lazy-loaded chunk (`RadiologyPage-*.js`, ~20.00 kB raw / ~4.44 kB gzip).
  - Reuses shared `EmergencyPage.css` design tokens.
  - Covers Summary KPIs, Request Worklist, Create Request, Equipment & Scheduling, Acquisition & Image Upload, Reporting/Verification/Amendments, Critical Findings, and Operational Reports.
- **Navigation & i18n:**
  - Added `Radiology & Imaging` to `HOSPITAL_NAV` in `frontend/src/App.jsx`, gated by `radiology:view`.
  - Added all 11 permissions & labels to `frontend/src/config/permissionMatrix.js`.
  - Added English & Hindi translations in `frontend/src/i18n/messages.js`.

---

## 2. Verification Fix Applied During Closure
1. **`backend/src/routes/radiology.js`**: Fixed Patient Portal middleware import from `protectPatientPortal` to `requirePatientPortal` and switched `req.portal` to `req.patientPortal`.
2. **`backend/src/routes/radiology.js`**: Fixed concurrent scheduling write-skew by performing an atomic `RadiologyEquipment.findOneAndUpdate(..., { $inc: { __v: 1 }, $set: { lastScheduledAt: new Date() } }, { session })` inside `session.withTransaction(...)` prior to checking overlapping `RadiologyRequest` windows.

---

## 3. Scope Boundaries & Honest Limitations
- **Not implemented (per instructions):** Operation Theatre, Blood Bank, Insurance, and Backup modules.
- **External PACS/DICOM:** Magic-byte DICOM file storage and metadata hashing are implemented; live DICOMweb (QIDO-RS / WADO-RS / STOW-RS) and HL7/DIMSE modality interoperability remain future external integration work (see `PHASE_41F2_DICOM_PACS_INTEGRATION_GUIDE.md`).
- **Staging DB Indexes:** The 4 new `radiology*` collections require targeted `createIndexes()` on `careflow_hms_staging` by the operator (see `PHASE_41F2_DATABASE_MIGRATION_GUIDE.md`).
- **Automated Accessibility & Browser E2E:** `@axe-core/playwright` is not installed in the repository; full authenticated Playwright walkthrough of the Radiology UI was not executed in this phase.

