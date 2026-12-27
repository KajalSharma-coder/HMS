# Phase 48 — Post-Launch Support & Operations Guide

---

## 1. Incident Reporting & Escalation
- **P1 (Outage / Clinical Access Blocked):** Immediate triage via DIGISKY emergency support; check `/api/v1/health/ready` and `/api/v1/scheduler/status`.
- **P2 (Module / Integration Degradation):** Same-day investigation using `X-Request-Id` correlation and sanitized logs.
- **P3 (Configuration / User Guidance):** Next-business-day resolution.

## 2. Ongoing Operational Maintenance
- **Security Updates:** Run `npm audit --omit=dev` before every release; apply dependency patches via standard PR + regression gates.
- **Backup Monitoring:** Monitor `POST /api/v1/backup/schedule/run`, `BACKUP_ALERT_EMAIL` alerts, and perform quarterly isolated restore drills (`careflow_hms_restorecheck_*`).
- **Subscription, AMC & Hosting Renewals:** External cron calls `POST /api/v1/scheduler/run` (`subscription_expiry`, `amc_reminders`, `notifications_retry`, `payment_reconciliation`).

## 3. Authorized Data Exports, Offboarding & Retention
- **Hospital Offboarding:** Suspend tenant access (`isActive: false`), generate authorized hospital-scoped exports (`CSV`, `XLSX`, `PDF`, `JSON` via `Backup & DR → Data Exports`), and retain clinical/financial audit trails per statutory medical-record retention laws and contractual terms.
- **Legal Hold:** Active `legalHold` flags block automated backup archive pruning.

