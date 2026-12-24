# Phase 44 — Performance & Reliability Report

**Audit Date:** 2026-12-24  
**Baseline Commit:** `c55a35b`

---

## 1. Frontend Bundle & Lint Metrics

- **Production Build (`vite build`)**: Built cleanly in **2.94s** (2,960 modules transformed).
- **Code Splitting**: Route/page-level lazy chunks (`SaasBillingPage` ~137 kB / 23.51 kB gzip, `PublicWebsite` ~73.66 kB / 18.87 kB gzip, `PatientPortal` ~98.83 kB / 21.13 kB gzip, `vendor-react` 63.62 kB gzip, `vendor-charts` 127.19 kB gzip).
- **ESLint (`oxlint`)**: **0 errors**, 69 non-blocking warnings across 98 files.

## 2. Responsive & UI Overflow Verification

Verified via Playwright (`phase44_playwright_audit.mjs`) against the production `dist/` build:

| Page | Viewport | Horizontal Overflow (`scrollWidth > innerWidth`) | JS Errors |
| :--- | :--- | :--- | :--- |
| Public Homepage | `360px`, `390px`, `768px`, `1024px`, `1440px`, `1920px` | **None (`false` on all 6)** | `0` |
| Super Admin — `AMC & Hosting` Tab | `1440px` | **None (`false`)** | `0` |
| Hospital Admin — `My Subscription` | `1440px` | **None (`false`)** | `0` |

## 3. Database & Concurrency Reliability

- **Transactions & Concurrency**: MongoDB replica-set transactions (`session.withTransaction`) enforced for OT resource locking, Blood Bank component separation/recall, Insurance claim/settlement allocation, SaaS agreement payments/installment waterfall, and AMC duplicate prevention (`periodKey` partial unique index).
- **Test Isolation**: Updated `backend/package.json` `test` script to `--test-concurrency=1` across `test/*.test.js` and `tests/*.test.js` to eliminate cross-suite `dropDatabase()` and backup-lock collisions.

