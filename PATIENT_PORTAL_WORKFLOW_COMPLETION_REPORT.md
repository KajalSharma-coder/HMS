# Careflow HMS — Patient Portal Revisit & Discharge Workflow Completion Report

## 1. Root Causes Identified
1. **Revisit Eligibility & UI Gaps**:
   - `PatientPortal.jsx` rendered only a single `lastVisit` summary line and a raw doctor dropdown instead of selectable consultation cards with doctor photo, specialization, diagnosis/summary, follow-up instructions, and applicable revisit fees.
   - `GET /public/hospitals/:slug/revisit-eligibility` did not return the full list of eligible completed consultations (`consultations[]`) with finalized clinical summaries or per-consultation fee/eligibility metadata, and `POST /public/hospitals/:slug/revisits` did not accept `originalAppointmentId` or `reason`.
   - Staging demo patient `HMS-2026-001803` (`Careflow Demo Patient` in `CAREFLOW-DEMO`) had completed appointments, but `APT-2026-002823` lacked finalized clinical summary/follow-up details and had no prior `Revisit` record.
2. **Discharge Page Empty State & Billing Gaps**:
   - `PatientPortal.jsx` (`step === 'discharge-form'`) only checked `dashboard.activeAdmission?.status === 'admitted'` and showed a minimal empty-state message whenever no active admission existed, without fetching or displaying previous admissions, completed discharges, downloadable discharge summary PDFs, final invoices, or a discharge progress tracker.
   - `GET /public/hospitals/:slug/my-discharge-billing` omitted `pharmacyCharges` (from `DispensingEvent`), `bedHistory` room-rate calculations, active admission details (ward, bed, assigned doctor, reason), pending clearances, and existing `DischargeRequest` state.
   - `HMS-2026-001803` in `careflow_hms_staging` had only a completed historical discharge (`ADM-2026-000251` / `DIS-2026-000176`) and no active `admitted` admission for testing live discharge requests.

## 2. Implemented Changes
### Backend
- **`backend/src/models/Revisit.js`**: Added `reason` (`String`, trim, max 500) to store patient-provided revisit reasons.
- **`backend/src/routes/phase4Public.js`**:
  - Enhanced `revisitEligibility()` and `GET /hospitals/:slug/revisit-eligibility` to return `consultations[]` (up to 20 completed visits) with doctor photo, specialization, active availability, finalized clinical summary (`diagnosis`, `chiefComplaints`, `treatmentDetails`), follow-up recommendations, and applicable revisit fee while preserving `lastVisit`, `eligible`, and `history` compatibility.
  - Updated `POST /hospitals/:slug/revisits` to accept optional `originalAppointmentId` and `reason`, enforce slot availability (`slotTaken`), prevent duplicate free revisits, and support selecting an alternative active doctor when the original doctor is unavailable.
  - Enhanced `GET /hospitals/:slug/my-discharge-billing` to compute `roomCharges` (including `bedHistory`), `testCharges`, `consultationCharges`, and `pharmacyCharges`, and return active `admission` metadata, `clearances` (`pendingLabTests`, `unpaidPharmacyCount`, `doctorClearance`, `documentsComplete`), `dischargeRequest`, `billing`, and `verifiedPayments` with invoice links.
- **Staging Demo Patient (`HMS-2026-001803` in `CAREFLOW-DEMO`)**:
  - Finalized `APT-2026-002823` (`2026-11-23`) with diagnosis and follow-up instructions for free-revisit eligibility testing, created historical revisit `REV-2026-000901`, and created active admission `ADM-2026-000901` on bed `GW-101-B01` with advance payment `PAY-DEMO-901803` and invoice `INV-DEMO-901803`.

### Frontend
- **`frontend/src/components/PatientPortal.jsx` & `frontend/src/components/PatientPortal.css`**:
  - **Revisit Page (`step === 'revisit'`)**: Implemented `.portal-revisit-card` cards showing doctor avatar, name, department/specialization, appointment ID, date, authorized summary, follow-up instructions, fee badge, and `Book Revisit` action; added alternative-doctor fallback notice, revisit reason field, slot picker, fee summary, empty state with `Book New Appointment`, and Previous Revisit Appointments list.
  - **Discharge Page (`step === 'discharge-form'`)**: Added on-demand loading of `my-discharge-billing`, `my-admissions`, and `my-discharges`; rendered Active Admission card, Pending Services & Clearances card, itemized Billing Summary with receipt links and `Pay Outstanding Balance`, 6-step Discharge Progress Tracker when a request exists, Request Discharge form when no request exists, and Previous Admissions & Completed Discharges history with `Discharge Summary PDF`, `Final Invoice`, and `View Details` toggle.
  - Updated `formatLifecycleStatus()` to map `partially_paid`, `paid`, and `not_required` to human-readable English/Hindi labels instead of raw backend keys.

## 3. Verification Evidence
- **Backend Automated Tests**: `152/152` passing across `19` suites (`run-backend-tests.mjs`).
- **Frontend Automated Tests**: `13/13` passing (`npm.cmd test --workspace=frontend`).
- **Lint & Production Build**: `oxlint` (`0` errors, `48` warnings) and `vite build` (`5.68s`).
- **Playwright End-to-End Verification (`careflow_hms_staging` / `HMS-2026-001803`)**:
  - Revisit: Rendered `7` eligible consultation cards, selected `APT-2026-002823`, booked free revisit (`201`, `REV-2026-000001` / `APT-2026-003167`, cleaned up after verification).
  - Discharge: Verified active admission `ADM-2026-000901`, itemized billing (`Room ₹3,600`, `Paid ₹1,200`, `Outstanding ₹2,400`), previous completed discharge `DIS-2026-000176` PDF (`200 application/pdf`), submitted discharge request (`201`, `DIS-2026-000211`, cleaned up after verification), and verified 6-step progress tracker across Desktop (`1280×800`), Tablet (`768×1024`), and Mobile (`390×844`) with `0` horizontal overflow and `0` page errors.

## 4. Remaining Limitations
- External Razorpay webhook delivery and WhatsApp/SMS notifications remain disabled/mocked in staging pending production HTTPS webhook and Meta Cloud API configuration.

