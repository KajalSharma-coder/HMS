# Phase 43E — Commercial Audit Report (Phases 43A–43E)

**Audit Date:** 2026-12-24  
**Baseline Commit:** `fef1ef1`  
**Scope:** DIGISKY Commercial Licensing, Public Pricing, Self-Service Onboarding, Custom Quotations, Lifetime Agreements, Installments, AMC & Hosting, Offline Verification, Razorpay Checkout & Webhooks, and PDF Documents.

---

## 1. Executive Summary

A full-stack audit of Careflow HMS's commercial SaaS platform was performed across `backend/src/models/SaasBilling.js`, `backend/src/models/SaasCommercial.js`, `backend/src/services/saasBilling.js`, `backend/src/services/saasCommercial.js`, `backend/src/routes/saasBilling.js`, `backend/src/routes/saasPublic.js`, and `frontend/src/components/admin/SaasBillingPage.jsx`.

All identified actionable commercial software defects were fixed, tested, and verified in this phase.

---

## 2. Findings & Remediations

| ID | Severity | Finding | Root Cause | Affected Files | Remediation Implemented |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **43E-01** | **High** | Hosting/support agreements used `AMC-` IDs and hardcoded AMC title | `POST /service-agreements` always called `nextIdentifier('AMC')` and defaulted title to `Annual Maintenance & Support Agreement`; frontend `serviceAgrForm` did not update title on `serviceType` change | `backend/src/services/saasBilling.js`, `backend/src/routes/saasBilling.js`, `frontend/src/components/admin/SaasBillingPage.jsx` | Added `getServiceIdPrefix` (`AMC`, `HST`, `SUP`) and `getServiceDefaultTitle`, plus frontend auto-title sync on `serviceType` change (preserving legacy IDs). |
| **43E-02** | **High** | Stale `nextRenewalDate` when editing service agreement dates / monthly frequency | `PATCH /service-agreements/:id` updated `endDate` without updating `nextRenewalDate` or `periodKey`; frontend `serviceAgrForm` defaulted `endDate` to `+365 days` regardless of `renewalFrequency` | `backend/src/routes/saasBilling.js`, `backend/src/services/saasBilling.js`, `backend/src/models/SaasCommercial.js`, `frontend/src/components/admin/SaasBillingPage.jsx` | Added `quarterly` frequency, `computeServicePeriodEnd`, automatic `nextRenewalDate` + `periodKey` recalculation on `PATCH`, and `reconcileHosting43e.js` for `AMC-2026-000005`. |
| **43E-03** | **High** | Overlapping service agreements could be created or edited | Only exact-day same-amount duplicates were checked on `POST`, and `PATCH` had no overlap check | `backend/src/routes/saasBilling.js` | Enforced `startDate < existing.endDate && endDate > existing.startDate` overlap guard on `POST` and `PATCH` while permitting adjacent non-overlapping renewals (`endDate == startDate`). |
| **43E-04** | **High** | Immediate offline verification was checked by default | `offlineForm` and `amcPayForm` defaulted `verifyImmediately: true` | `frontend/src/components/admin/SaasBillingPage.jsx` | Changed default to `verifyImmediately: false` across all offline payment modals so immediate verification is an explicit intentional action. |
| **43E-05** | **Medium** | Legacy yearly AMC showed `One-Time`; cancelled unpaid AMC showed balance/renewal date | `SaasBillingPage.jsx` rendered `One-Time` whenever `nextRenewalDate` was null and rendered `Bal:` for cancelled rows | `frontend/src/components/admin/SaasBillingPage.jsx` | Fixed recurring fallback (`sa.nextRenewalDate || sa.endDate`), displayed `Cancelled — No Payment Due` with `—` renewal date for cancelled unpaid rows, and added a compact `Actions ▾` menu. |
| **43E-06** | **Medium** | `GET /overview` lacked granular AMC vs hosting vs offline/online/pending metrics | `metrics` aggregated all service payments into `amcCollectedPaise` | `backend/src/routes/saasBilling.js` | Added `hostingCollectedPaise`, `otherServiceCollectedPaise`, `verifiedOfflineCollectedPaise`, `capturedOnlineCollectedPaise`, `refundedTotalPaise`, `pendingVerificationPaise`, and `amcHostingOutstandingPaise` (excluding cancelled agreements). |

