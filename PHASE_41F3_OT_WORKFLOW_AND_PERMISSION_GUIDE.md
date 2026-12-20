# Phase 41F.3 — Operation Theatre Workflow & Permission Guide

## 1. Validated Surgical Case Lifecycle

```
requested -> scheduled -> pre_op_pending -> preparation_in_progress
          -> ready_for_surgery -> patient_in_theatre -> surgery_in_progress
          -> surgery_completed -> recovery -> transferred_to_ward_icu
          -> discharged_closed
```
- Emergency pathways allow clinically necessary shortcuts (e.g., `requested -> patient_in_theatre`).
- `postponed` can return to `scheduled`, `pre_op_pending`, or `cancelled`.
- `discharged_closed` and `cancelled` are terminal states.
- Operative transitions (`surgery_in_progress`, `surgery_completed`) strictly require `ot:clinical`.
- Recovery/transfer transitions require `ot:recovery` or `ot:clinical`.

## 2. OT Permissions Matrix

| Permission | Purpose | Default Predefined Roles |
| --- | --- | --- |
| `ot:view` | View theatres, procedures, cases, schedules | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff`, `receptionist`, `ward_manager`, `accountant` |
| `ot:create` | Register surgical cases (OPD/IPD/Emergency) | `super_admin`, `hospital_admin`, `doctor`, `receptionist` |
| `ot:schedule` | Reserve non-overlapping OT slots | `super_admin`, `hospital_admin`, `receptionist` |
| `ot:equipment` | Update theatre operational/cleaning/maintenance status | `super_admin`, `hospital_admin` |
| `ot:team` | Assign surgical team & handover history | `super_admin`, `hospital_admin` |
| `ot:assessment` | Pre-operative assessment & clinical clearance | `super_admin`, `hospital_admin`, `doctor` |
| `ot:consent` | Record surgical/anaesthesia/emergency consent versions | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff` |
| `ot:anaesthesia` | Anaesthesia workspace & observations | `super_admin`, `hospital_admin` *(assign to Anaesthetist custom role)* |
| `ot:clinical` | 3-stage safety checklist, operative records, amendments, portal release | `super_admin`, `hospital_admin`, `doctor` |
| `ot:inventory` | Consumable deductions & instrument count confirmations | `super_admin`, `hospital_admin`, `nursing_staff` |
| `ot:recovery` | Recovery bed allocation, vitals, transfer clearance | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff`, `ward_manager` |
| `ot:billing` | View OT billing summary & record offline payments | `super_admin`, `hospital_admin`, `accountant` |
| `ot:reports` | Run unbounded OT utilization/revenue aggregations | `super_admin`, `hospital_admin`, `doctor`, `accountant` |
| `ot:manage` | Manage OT rooms & surgical procedure catalog | `super_admin`, `hospital_admin` |

> Dedicated **Anaesthetist** and **OT Technician** roles are configured via **Settings → Roles & Permissions** using granular `ot:*` permissions (never via editable job titles).

