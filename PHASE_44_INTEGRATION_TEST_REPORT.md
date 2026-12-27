# Phase 44 — Integration & Regression Test Report

**Execution Date:** 2026-12-24  
**Database Target:** Isolated local MongoDB replica set `hmsP7` (`127.0.0.1:27018`, `careflow_hms_phase7_test`)

---

## 1. Exact Test & Build Results

| Suite / Check | Command / Scope | Total | Passed | Failed | Cancelled | Skipped |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Complete Backend Regression Suite** | `npm test --workspace=backend` (`62` files: `backend/test/*.test.js` + `backend/tests/*.test.js`, `--test-concurrency=1`) | **263** | **263** | **0** | **0** | **0** |
| **Frontend Unit Tests** | `npm test --prefix frontend` | **13** | **13** | **0** | **0** | **0** |
| **Frontend ESLint (`oxlint`)** | `npm run lint --prefix frontend` (`98` files) | **0 errors** | — | — | — | — |
| **Frontend Production Build** | `npm run build --prefix frontend` (`vite build`) | **Passed** | — | — | — | — |
| **Playwright E2E & Responsive Audit** | `phase44_playwright_audit.mjs` (`360px`, `390px`, `768px`, `1024px`, `1440px`, `1920px` + Super Admin AMC + Hospital Admin My Subscription) | **8 checks** | **8** | **0** | **0** | **0** |
| **Production Dependency Audit** | `npm audit --omit=dev` (after `axios` `1.23.0` upgrade) | **0 vulns** | — | — | — | — |

---

## 2. Verification Scope Distinction

- **Local Integration & Mocked Gateway Tests:** All 263 backend tests and 8 Playwright checks executed against the isolated `hmsP7` replica set using synthetic tenant/patient data and mocked Razorpay/WhatsApp/SMTP adapters.
- **External Services (Not Exercised in Automated Run):** Live Razorpay Live Mode, live Meta WhatsApp delivery, Resend live email delivery, and Cloudflare R2 / S3 object storage remain externally gated by environment configuration.

