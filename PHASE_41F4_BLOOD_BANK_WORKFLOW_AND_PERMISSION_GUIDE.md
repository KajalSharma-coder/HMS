# Phase 41F.4 — Blood Bank Workflow & Permission Guide

## 1. Unit-Level Lifecycle State Machine
- New derived component units always enter `quarantined` (`releaseStatus: 'quarantined'`).
- Mandatory screening must pass (`screened_pass`) before authorized release (`quarantined -> available`).
- Expired units cannot be released, reserved, or issued (`409`).
- `available -> reserved` is atomic and patient-specific.
- `reserved/available -> issued` enforces verified compatible crossmatch documentation (or explicit controlled emergency release with reason), patient match, expiry check, and non-recalled status.
- `issued -> returned` always returns to `returned` / `quarantined` (never automatically `available`).
- `issued -> transfused` enforces unique `{ hospital, unit }` index.
- Donation- or unit-level recalls transition all non-transfused/non-discarded affected units to `recalled` (`releaseStatus: 'rejected'`) and clear reservations.

## 2. Permissions Matrix

| Permission | Purpose | Default Predefined Roles |
| --- | --- | --- |
| `bloodbank:view` | View unit inventory, requests, summary | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff`, `lab_staff`, `accountant` |
| `bloodbank:donors` | Register & view donors | `super_admin`, `hospital_admin` *(assign to BB Medical Officer / BB Tech custom roles)* |
| `bloodbank:assess` | Qualified eligibility/deferral decision | `super_admin`, `hospital_admin` *(assign to BB Medical Officer)* |
| `bloodbank:collect` | Record blood collections | `super_admin`, `hospital_admin` *(assign to BB Tech)* |
| `bloodbank:screen` | Document & verify screening tests | `super_admin`, `hospital_admin`, `lab_staff` |
| `bloodbank:release` | Authorize quarantine-to-available release | `super_admin`, `hospital_admin` *(assign to BB Medical Officer)* |
| `bloodbank:inventory` | Component separation, excursions, disposal | `super_admin`, `hospital_admin` *(assign to BB Tech)* |
| `bloodbank:request` | Create Emergency/OT/IPD blood requests | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff` |
| `bloodbank:compatibility` | Record & verify crossmatch results | `super_admin`, `hospital_admin`, `lab_staff` |
| `bloodbank:reserve` | Atomically reserve units for requests | `super_admin`, `hospital_admin` *(assign to BB Tech)* |
| `bloodbank:issue` | Issue & process unit returns | `super_admin`, `hospital_admin` *(assign to BB Tech)* |
| `bloodbank:transfusion` | Document transfusions & adverse reactions | `super_admin`, `hospital_admin`, `doctor`, `nursing_staff` |
| `bloodbank:recall` | Initiate unit/donation-level recalls | `super_admin`, `hospital_admin` *(assign to BB Medical Officer)* |
| `bloodbank:billing` | View billing & record 9-mode offline payments | `super_admin`, `hospital_admin`, `accountant` |
| `bloodbank:reports` | Run unbounded Blood Bank aggregations | `super_admin`, `hospital_admin`, `doctor`, `accountant` |
| `bloodbank:manage` | Manage Blood Bank config & catalog | `super_admin`, `hospital_admin` |

