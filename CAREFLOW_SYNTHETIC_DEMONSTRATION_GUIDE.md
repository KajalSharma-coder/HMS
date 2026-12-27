# Careflow HMS — Safe Synthetic Demonstration Guide

## 1. Safety Rules for Staging Demonstrations
- **Target Only Synthetic Demo Tenant:** `CAREFLOW-DEMO` (`careflow_hms_staging`, Hospital Admin `admin@careflow.demo`, synthetic patient `HMS-2026-001803`).
- **Never** modify real hospital records, submit real insurance claims, process live payments, send live WhatsApp messages, or enable clinical Blood Bank operations.
- Existing idempotent staging demo population script: `backend/src/scripts/populateStagingDemo.js` (operator-executed only; never run automatically without operator authorization).

## 2. Module-by-Module Safe Demo Walkthrough
1. **Public Website & QR Patient Portal:** Visit `https://hms-1ddd.onrender.com/`, inspect Hindi/English toggle, legal pages (`/privacy-policy`, `/terms-of-service`), and Patient Portal (`/portal/e_iwARA86ISr2eX4ab4_gWn7`).
2. **OPD, Emergency & Pharmacy:** Log in as demo staff/doctor/admin, demonstrate appointment booking, non-blocking Emergency triage (`careBlockedByPayment: false`), Prescription finalization, and FEFO dispensing.
3. **Lab, Radiology, OT & Insurance (Manual Mode):** Demonstrate sample tracking, Radiology reporting, OT theatre scheduling, and manual Insurance claim/settlement reconciliation.
4. **Accounts & Razorpay Test Mode:** Demonstrate invoice generation, 9 payment modes, and Razorpay Test Mode checkout (`rzp_test_*`).
5. **Data Exports & Backup DR Status:** Demonstrate CSV, XLSX, Unicode Hindi+INR PDF (`NotoSansDevanagari`), and JSON exports under `Data Exports`, and `Backup & DR` capability status as `super_admin`.

