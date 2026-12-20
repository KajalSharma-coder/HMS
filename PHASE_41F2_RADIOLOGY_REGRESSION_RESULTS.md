# Phase 41F.2 — Radiology Regression Results

**Date:** December 20, 2026  
**Environment:** Isolated local MongoDB replica set `hmsP7` (`127.0.0.1:27018`, `careflow_hms_phase7_test`)

---

## 1. Automated Test Summary

| Suite / Check | Result | Details |
| --- | --- | --- |
| Targeted Radiology (`backend/test/phase41f2.radiology.test.js`) | **PASS (1/1)** | Catalog, equipment, emergency stub replacement, idempotency, maintenance block, concurrent scheduling (`[200, 409]`), malformed upload rejection, valid PNG & DICOM (`DICM`) magic-byte upload, cross-hospital stream block (`404`), technician vs radiologist RBAC, draft hidden on Patient Portal, verify/release visible on Patient Portal, overwrite block (`409`), amendment v2 preserving v1, critical finding mark/ack, `/reports` aggregation (`985.824ms`) |
| Complete Backend Regression (41 files, `--test-concurrency=1`) | **PASS (174/174)** | `suites: 19`, `pass: 174`, `fail: 0`, `cancelled: 0`, `skipped: 0`, `duration: 176.99s` (exit code `0`) |
| Frontend Unit Tests (`npm.cmd test --workspace=frontend`) | **PASS (13/13)** | `2.05s` |
| Lint (`npm.cmd run lint`) | **PASS (0 errors)** | `55 warnings` across 92 files (`4.4s`) |
| Production Build (`npm.cmd run build`) | **PASS (0 errors)** | 2950 modules; lazy chunk `RadiologyPage-CQj8Jci-.js` (`20.00 kB` raw / `4.44 kB` gzip) (`4.72s`) |

---

## 2. Not Executed / External Scope
- **Authenticated Playwright walkthrough** of the Radiology UI was not executed in this phase.
- **`@axe-core/playwright`** automated accessibility audit is not installed in the repository.
- **Live external PACS/DICOMweb interoperability** (STOW-RS / QIDO-RS / WADO-RS / HL7) was not tested.
- **Staging index creation** on `careflow_hms_staging` is left for operator execution via `PHASE_41F2_DATABASE_MIGRATION_GUIDE.md` (no automatic cloud DB mutations).
