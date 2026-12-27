# Phase 41F.5 — Insurance & TPA Regression & Accessibility Results

**Date:** December 20, 2026  
**Environment:** Isolated local MongoDB replica set `hmsP7` (`127.0.0.1:27018`, `careflow_hms_phase7_test`)

## 1. Automated Test Summary

| Suite / Check | Result | Details |
| --- | --- | --- |
| Targeted Insurance (`backend/test/phase41f5.insurance.test.js`) | **PASS (1/1)** | Insurer/TPA CRUD & duplicate block (`409`), policy registration (`unverified`) + verification, integer-paise co-pay/deductible/limit calculation (`720000`/`280000`), case idempotency, pre-auth & enhancement idempotency (`750000`), concurrent duplicate claims on same invoice/payer (`[201, 409]`), secondary claim allowed, unauthorized doctor adjudication block (`403`), approval != settled, duplicate settlement block (`409`), concurrent settlement allocation beyond remittance funds (`[200, 409]`), single `LedgerEntry`, cross-hospital isolation, Patient Portal privacy, unbounded `/reports` (`1671.91ms`) |
| Complete Backend Regression (47 files, `--test-concurrency=1`) | **PASS (189/189)** | `suites: 19`, `pass: 189`, `fail: 0`, `cancelled: 0`, `skipped: 0`, `duration: 238.85s` (exit code `0`) |
| Frontend Unit Tests (`npm.cmd test --workspace=frontend`) | **PASS (13/13)** | `2.60s` |
| Lint (`npm.cmd run lint`) | **PASS (0 errors)** | `59 warnings` across 95 files (`8.8s`) |
| Production Build (`npm.cmd run build`) | **PASS (0 errors)** | 2953 modules; `InsurancePage-SsqZj45a.js` (`11.44 kB` raw / `2.63 kB` gzip) (`4.70s`) |
| `staging-module-indexes.ps1` Syntax | **PASS** | PowerShell AST check (`POWERSHELL_SYNTAX_OK`) |

## 2. Sequential Authenticated Playwright & `@axe-core/playwright` Results (1280×800 + 390×844)

| Role | Nav Visible | Saw Claim | Mobile Overflow | Critical/Serious Axe Violations |
| --- | --- | --- | --- | --- |
| Hospital Admin | Yes | Yes | No (`false`) | **0** |
| Insurance Coordinator (custom role) | Yes | Yes | No (`false`) | **0** |
| TPA Desk Staff (custom role) | Yes | Yes | No (`false`) | **0** |
| Accountant | Yes | Yes | No (`false`) | **0** |
| Billing Staff (custom role) | Yes | Yes | No (`false`) | **0** |
| Doctor | Yes | Yes | No (`false`) | **0** |
| Patient Portal | API `200`, `1` policy / `1` claim | N/A | No (`false`) | **0** |

## 3. External & Legal Disclaimer
External insurer/TPA/government-scheme API integrations are NOT configured (`manual_mode_no_external_api_configured`). Financial, legal, and payer contract review is required before live claims submission or commercial operation.

