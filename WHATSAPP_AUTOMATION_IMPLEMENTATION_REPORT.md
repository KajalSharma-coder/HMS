# Careflow HMS — Centralized Automatic WhatsApp Document & Notification Delivery Report

## 1. Overview
Careflow HMS now includes a centralized, event-driven WhatsApp delivery system built on the existing MongoDB persistent outbox (`Notification`), `notificationProviders.js`, `NotificationManagement.jsx`, and `PatientPortal.jsx` infrastructure, using the official **Meta WhatsApp Cloud API** (`v23.0`).

**External Provider Status:** Real external Meta WhatsApp device delivery is **pending external configuration** (Meta Business Portfolio verification, permanent System User access token, approved Utility templates, and Render environment variables). All internal architecture, security controls, Mode A/Mode B pipelines, webhook verification, UI controls, and automated tests are implemented and verified.

---

## 2. Implemented Automatic Delivery Events & Document Types

### Document Release Pipeline (`whatsappDocumentService.js`)
Supported document types mapped via `releaseDocumentForWhatsApp(...)`:
- **Doctor & Clinical:** `prescription`, `uploaded_prescription`, `consultation_summary`, `follow_up_instruction`, `referral_document`, `medical_document`
- **Laboratory:** `lab_report`, `uploaded_lab_report`, `imaging_report`, `revised_lab_report`
- **Admission & Discharge:** `discharge_summary`, `final_bill`, `settlement_document`
- **Accounts & Pharmacy:** `payment_receipt`, `invoice`, `pharmacy_invoice`, `pharmacy_receipt`
- **HR & Employee:** `employee_document`

### Module Event Hooks
- **Prescriptions (`backend/src/routes/prescriptions.js`):** Finalized prescriptions (`prescription_available` via `releaseDocumentForWhatsApp`) and pharmacy dispensing updates (`prescription_fulfilled`).
- **Laboratory (`backend/src/routes/tests.js`):** Booking confirmations (`test_booking_confirmation`), sample/processing/rejection updates (`test_status_update`), and verified/published PDF or structured reports (`test_results_available` via `releaseDocumentForWhatsApp` / `notifyEvent`).
- **Admissions & Discharges (`admissions.js`, `discharges.js`):** Admission confirmation, bed allocation, discharge status updates, discharge completion, and discharge documents.
- **Accounts & Payments (`payments.js`):** Payment success/receipts, invoices, and refund status updates.
- **HR & Announcements (`hr.js`, `announcements.js`):** Duty assignment (`duty_assigned`), duty updates (`duty_updated`), leave approval/rejection (`leave_status`), task assignments (`task_assigned`), and employee announcements (`employee_announcement` routed through the persistent outbox).
- **Appointments & Patient Portal (`appointments.js`, `publicPortal.js`, `revisits.js`):** Appointment booking, confirmation, reminders, rescheduling, cancellation, and revisit confirmation.

---

## 3. Security, Privacy & Consent Controls
- **11-Step Document Release Guard (`releaseDocumentForWhatsApp`):**
  1. Validates document type against `ALLOWED_DOCUMENT_TYPES`.
  2. Verifies uploader/releaser role and permissions.
  3. Requires associated patient or employee.
  4. Validates active hospital tenant ownership.
  5. Validates file attachment MIME (`application/pdf`, `image/jpeg`, `image/png`, `image/webp`) and 10 MB size bound.
  6. Blocks unreleased states (`draft`, `pending`, `unverified`, `in_progress`, `sample_collected`, `sample_rejected`, `internal`, `confidential`, `unpublished`, `rejected`, `cancelled`, `void`).
  7. Resolves E.164 / Indian mobile number with country code (`normalizePhone`).
  8. Enforces explicit patient WhatsApp consent (`NotificationPreference.whatsapp`), opt-out (`whatsappOptOut`), and hospital category toggles (`whatsappCategories`).
  9. Selects English or Hindi template (`defaultWhatsAppTemplates.js` + hospital `NotificationTemplate`).
  10. **Mode A (Default — Secure Document Link):** Generates an expiring, hospital- and recipient-scoped HMAC-SHA256 signed token (`docToken`) pointing to the authenticated Patient Portal (`GET /api/v1/notifications/portal/:slug/document-access/:token`) without exposing Patient IDs or PHI in URLs. **Mode B (Direct Attachment):** Disabled by default; requires `whatsappMode === 'direct_attachment'`, `whatsappDirectAttachmentApproved === true`, verified recipient (`whatsappVerified`), and recipient consent, uploading via Meta Media API (`POST /{phoneNumberId}/media`).
  11. **Mid-Queue Consent Revalidation (`processOne`):** Re-checks consent and opt-out immediately before sending; opted-out recipients transition to `skipped`.

---

## 4. Modified & Created Files
- **Backend Models:** `backend/src/models/Patient.js`, `backend/src/models/User.js`, `backend/src/models/Hospital.js`, `backend/src/models/Notification.js`, `backend/src/models/NotificationPreference.js`
- **Backend Services:** `backend/src/services/notificationProviders.js`, `backend/src/services/defaultWhatsAppTemplates.js` (new), `backend/src/services/whatsappDocumentService.js` (new), `backend/src/services/notifications.js`, `backend/src/services/announcements.js`, `backend/src/services/publicHtml.js`
- **Backend Routes:** `backend/src/routes/notifications.js`, `backend/src/routes/prescriptions.js`, `backend/src/routes/tests.js`, `backend/src/routes/hr.js`
- **Frontend:** `frontend/src/components/ui/WhatsAppStatusBadge.jsx` (new), `frontend/src/components/admin/NotificationManagement.jsx`, `frontend/src/components/PatientPortal.jsx`, `frontend/src/components/public/PublicWebsite.jsx`, `frontend/src/i18n/messages.js`
- **Config, Tests & Docs:** `.env.example`, `.env.production.example`, `backend/test/whatsapp.automation.test.js` (new), `META_WHATSAPP_CONFIGURATION_GUIDE.md` (new)

---

## 5. Verification Summary
- **Backend WhatsApp & Unit Test Suites (`node --test`):** `23` passed, `0` failed (`whatsapp.automation.test.js`, `payments.unit.test.js`, `phase5.hardening.unit.test.js`, `phase8a.unit.test.js`, `testTarget.unit.test.js`, `phase38b.publicSeo.test.js`).
  - *Note:* Full `npm test --workspace=backend` requires `HMS_TEST_MONGODB_URI` with dedicated Atlas replica-set test credentials (`guard.js`), which was not configured in local `.env`.
- **Frontend Tests (`npm.cmd test --workspace=frontend`):** `13` passed, `0` failed.
- **Lint (`npm.cmd run lint`):** `0` errors (`49` pre-existing warnings).
- **Production Build (`npm.cmd run build`):** Succeeded cleanly.
- **Real Meta Device Delivery:** Blocked/pending external Meta credentials, WABA phone number, and approved templates. See `META_WHATSAPP_CONFIGURATION_GUIDE.md` for activation steps.

