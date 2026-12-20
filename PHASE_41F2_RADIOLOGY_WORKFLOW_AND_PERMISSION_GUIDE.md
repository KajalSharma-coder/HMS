# Phase 41F.2 — Radiology Workflow & Permission Guide

## 1. End-to-End Status State Machine

```
requested -> scheduled -> checked_in -> preparation_pending -> ready_for_imaging
          -> in_progress -> images_acquired -> reporting_pending -> draft_report
          -> verified -> released
```
- Shortcuts supported for urgent/emergency cases (e.g. `requested -> in_progress`).
- `cancelled` is permitted prior to `images_acquired` / `released`.
- `released` and `cancelled` are terminal states.

## 2. Versioned Report Lifecycle
1. **Draft (`POST /requests/:id/report`)**: Saves a draft version (requires `radiology:report`). Never visible on the Patient Portal.
2. **Verify & Release (`POST /requests/:id/verify`)**: Verifies and optionally releases the report (requires `radiology:verify`). Overwriting a released version directly is rejected with `409 Conflict`.
3. **Amend (`POST /requests/:id/amend`)**: Requires `radiology:amend` and a mandatory `amendmentReason`. Creates version `N+1` while preserving version `N` immutably in `reportVersions`.
4. **Critical Findings (`POST /requests/:id/critical`, `POST /requests/:id/critical/ack`)**: Marks a study critical and tracks clinician acknowledgement history.

## 3. Permissions Matrix

| Permission | Purpose | Default Predefined Roles |
| --- | --- | --- |
| `radiology:view` | View worklist, requests, catalog, equipment | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff`, `receptionist`, `lab_staff` |
| `radiology:create` | Create imaging requests (OPD/Emergency/IPD/standalone) | `super_admin`, `hospital_admin`, `doctor`, `receptionist` |
| `radiology:schedule` | Reserve non-overlapping equipment slots | `super_admin`, `hospital_admin`, `receptionist`, `lab_staff` |
| `radiology:equipment` | Manage equipment catalog & maintenance status | `super_admin`, `hospital_admin` |
| `radiology:acquire` | Safety checklist, acquire status, upload images/DICOM | `super_admin`, `hospital_admin`, `lab_staff` |
| `radiology:report` | Author draft radiology reports | `super_admin`, `hospital_admin`, `doctor` |
| `radiology:verify` | Verify & release reports to clinicians & Patient Portal | `super_admin`, `hospital_admin`, `doctor` |
| `radiology:amend` | Create amended report versions with reason | `super_admin`, `hospital_admin`, `doctor` |
| `radiology:billing` | Access imaging charge summaries | `super_admin`, `hospital_admin`, `receptionist` |
| `radiology:reports` | Run operational utilization/TAT aggregations | `super_admin`, `hospital_admin` |
| `radiology:manage` | Full module administration & catalog CRUD | `super_admin`, `hospital_admin` |

> **Note:** Hospital admins can assign custom combinations of `radiology:*` permissions to dedicated Radiologist or Radiology Technician custom roles via **Settings → Roles & Permissions**.

## 4. Patient Portal Isolation
- Endpoint: `GET /api/v1/radiology/portal/:slug/reports`
- Auth: `requirePatientPortal` (validates `hms-patient-portal` JWT, `authVersion`, active patient, and active hospital slug).
- Filter: Strictly `{ hospital, patient, status: 'released', currentReportStatus: 'released' }`.

