# PHASE 41F.6 — Data Export & Portability Guide

## 1. Tenant-Scoped Export Datasets
Authorized hospital users (`export:view`, `export:create`, `export:download`) can export only their own hospital's allowlisted datasets (`EXPORT_DATASETS`):
- `patients`, `appointments`, `admissions`, `emergency_cases`, `lab_bookings`, `radiology_requests`, `surgery_cases`, `blood_bank_requests`, `insurance_claims`, `payments`, `invoices`, `ledger_entries`, `hospital_config`.

## 2. Formats, Bounds & Security Controls
- **Formats:** `csv` and `json` (`EXPORT_MAX_RECORDS = 5000` per job; `truncated: true` flagged if exceeded).
- **Secret Exclusion:** `DATASET_SPECS` explicitly selects only non-secret fields; `passwordHash`, JWTs, OTP hashes, and API keys are never exported.
- **CSV Formula Injection Protection:** `sanitizeSpreadsheetCell()` prefixes any cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`.
- **Integrity & Expiry:** Each export records `sha256` and `expiresAt` (24h). Downloads verify tenant ownership (`404` cross-tenant), expiry (`410`), and SHA-256 checksum (`500` on mismatch), and send `X-Content-Type-Options: nosniff` + `Cache-Control: private, no-store`.

