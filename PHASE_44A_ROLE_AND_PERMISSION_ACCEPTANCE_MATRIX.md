# PHASE 44A — Role & Permission Acceptance Matrix

| Role / Actor | Repository Identifier | Verified Authorized Scope | Verified Restricted / Blocked Scope | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Super Admin** | `super_admin` | Platform overview, hospitals, admins, `Backup & DR`, `dr-status`, `/jobs`, `/restore-requests` | Blocked from tenant patient clinical records (`GET /api/v1/patients` → `403`) | VERIFIED |
| **Hospital Admin** | `hospital_admin` | Full tenant clinical/ops/accounts/exports (`Data Exports`), scoped to own `hospital` | Blocked from platform backup/DR (`403`) and cross-hospital records (`404`) | VERIFIED |
| **Doctor** | `doctor` | OPD/IPD/Emergency clinical notes, diagnosis, Rx, Lab/Rad/OT/Blood Bank requests | Blocked from `roles:create` (`403`), accounts/refunds/backup (`403`) | VERIFIED |
| **Nurse** | `nursing_staff` | Vitals, MAR, observations, nursing tasks, Emergency triage/beds | Blocked from `roles:create` (`403`), diagnosis/Rx finalization, backup (`403`) | VERIFIED |
| **Receptionist** | `receptionist` | Patient registration, appointments, check-in, emergency quick reg | Blocked from `roles:create` (`403`), clinical diagnosis, accounts, `Data Exports` hidden | VERIFIED |
| **Lab Staff** | `lab_staff` | Lab test workflow, sample tracking, radiology acquisition, BB screening | Blocked from `roles:create` (`403`), financial approvals, backup (`403`) | VERIFIED |
| **Accountant** | `accountant` | Accounts dashboard, invoices, ledger, refunds, insurance reconciliation | Blocked from `roles:create` (`403`), clinical diagnosis, platform backup (`403`) | VERIFIED |
| **Custom Roles** | `CustomRole` | Explicit `PERMISSIONS` subset; `canGrant()` prevents privilege escalation | Scoped `export:*` + `patients:view` blocked from `ledger_entries` (`403`) | VERIFIED |
| **Patient Portal** | `PatientPortal` | QR entry, registration OTP, password login, My Care, Razorpay Test checkout | Tenant-scoped (`portalToken`); internal insurance queries/notes hidden | VERIFIED |

