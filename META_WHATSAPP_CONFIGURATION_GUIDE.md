# Meta WhatsApp Cloud API Configuration Guide — Careflow HMS

This guide covers the exact steps required to activate live WhatsApp document and transactional notification delivery in Careflow HMS using the **official Meta WhatsApp Cloud API**.

> **Important:** Do not use unofficial WhatsApp Web automation, QR scraping, or personal WhatsApp accounts. Careflow HMS uses the official Meta Graph API (`v23.0`) exclusively.

---

## 1. Meta Business Portfolio & Developer App
1. Sign in to [Meta Business Suite](https://business.facebook.com/) and create or select your **Meta Business Portfolio** for the healthcare organization / platform operator.
2. Go to [Meta for Developers](https://developers.facebook.com/) → **My Apps** → **Create App**.
3. Select **Other** → **Business** app type, link it to your Meta Business Portfolio, and note the **App Secret** (`App Settings → Basic → App Secret`).

## 2. WhatsApp Business Account & Phone Number
1. In your Meta Developer App dashboard, click **Add Product** → **WhatsApp** → **Set up**.
2. Select or create a **WhatsApp Business Account (WABA)** and note the **WhatsApp Business Account ID** (`WHATSAPP_BUSINESS_ACCOUNT_ID`).
3. Under **API Setup**, either:
   - Use the Meta **Test Phone Number** for sandbox testing (add up to 5 verified test recipient phone numbers under **To → Manage phone number list**), or
   - Add and verify a dedicated **Business Phone Number** via SMS/voice OTP for production/staging.
4. Note the **Phone Number ID** (`WHATSAPP_PHONE_NUMBER_ID`).

## 3. Business Verification & Production System User Token
1. In **Business Settings → Security Center**, complete **Business Verification** (required for higher messaging tiers and production messaging).
2. In **Business Settings → Users → System Users**, create an **Admin** System User, assign the Meta App and WABA with `whatsapp_business_messaging` and `whatsapp_business_management` permissions, and generate a **Permanent Access Token** (`WHATSAPP_ACCESS_TOKEN`).
   - Store this token **only** in server environment variables (Render Environment / local `.env`). Never expose it in frontend code or logs.

## 4. Submit Utility Message Templates (English & Hindi)
Under **WhatsApp Manager → Account Tools → Message Templates**, submit **UTILITY** category templates for both `en` and `hi` matching the names and variable order in `backend/src/services/defaultWhatsAppTemplates.js` (or configure custom approved names via `META_WHATSAPP_TEMPLATE_<EVENT>`):

| Event | Default Meta Template Name | Category | Variables (Positional `{{1}}..{{n}}`) |
| --- | --- | --- | --- |
| Document Available | `careflow_document_available` | UTILITY | `patientName`, `hospitalName`, `serviceName`, `portalLink` |
| Prescription Finalized | `careflow_prescription_available` | UTILITY | `patientName`, `hospitalName`, `doctorName`, `portalLink` |
| Pharmacy Dispensing | `careflow_prescription_fulfilled` | UTILITY | `patientName`, `hospitalName`, `status`, `portalLink` |
| Lab Report Published | `careflow_laboratory_report_available` | UTILITY | `patientName`, `hospitalName`, `serviceName`, `portalLink` |
| Lab Booking Confirmed | `careflow_test_booking_confirmed` | UTILITY | `patientName`, `hospitalName`, `serviceName`, `date`, `time` |
| Appointment Confirmed | `careflow_appointment_confirmed` | UTILITY | `patientName`, `hospitalName`, `doctorName`, `appointmentDate`, `appointmentTime`, `tokenNumber` |
| Appointment Reminder | `careflow_appointment_reminder` | UTILITY | `patientName`, `hospitalName`, `doctorName`, `appointmentDate`, `appointmentTime`, `tokenNumber` |
| Appointment Rescheduled | `careflow_appointment_rescheduled` | UTILITY | `patientName`, `hospitalName`, `doctorName`, `appointmentDate`, `appointmentTime` |
| Appointment Cancelled | `careflow_appointment_cancelled` | UTILITY | `patientName`, `hospitalName`, `doctorName`, `appointmentDate` |
| Admission Confirmed | `careflow_admission_confirmed` | UTILITY | `patientName`, `hospitalName`, `serviceName`, `portalLink` |
| Discharge Documents | `careflow_discharge_document_available` | UTILITY | `patientName`, `hospitalName`, `serviceName`, `portalLink` |
| Payment Receipt | `careflow_payment_receipt` | UTILITY | `patientName`, `hospitalName`, `invoiceNumber`, `amount`, `portalLink` |
| Invoice Available | `careflow_invoice_available` | UTILITY | `patientName`, `hospitalName`, `invoiceNumber`, `amount`, `portalLink` |
| Payment Reminder | `careflow_payment_reminder` | UTILITY | `patientName`, `hospitalName`, `invoiceNumber`, `amount`, `portalLink` |
| Refund Status | `careflow_refund_status` | UTILITY | `patientName`, `hospitalName`, `invoiceNumber`, `amount`, `status` |
| Duty Assigned | `careflow_duty_assigned` | UTILITY | `staffName`, `hospitalName`, `date`, `time`, `serviceName` |
| Duty Updated | `careflow_duty_updated` | UTILITY | `staffName`, `hospitalName`, `date`, `time`, `status` |
| Leave Status | `careflow_leave_status` | UTILITY | `staffName`, `hospitalName`, `date`, `status` |
| Task Assigned | `careflow_task_assigned` | UTILITY | `staffName`, `hospitalName`, `serviceName`, `date` |
| Employee Announcement | `careflow_employee_announcement` | UTILITY | `staffName`, `hospitalName`, `serviceName`, `portalLink` |

> **Mode B (Direct PDF Attachment):** For templates delivering PDF attachments directly, create a separate Meta template with a **Document** header (`HEADER: DOCUMENT`) and only enable Mode B in Hospital Settings after completing documented privacy review.

## 5. Configure Webhook on Meta
1. In Meta Developer App → **WhatsApp → Configuration → Webhook**:
   - **Callback URL:** `https://hms-1ddd.onrender.com/api/v1/notifications/webhooks/meta` (replace domain for production).
   - **Verify Token:** Same random secret set in `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (or `META_WEBHOOK_VERIFY_TOKEN`).
2. Click **Verify and save**.
3. Subscribe to the **`messages`** webhook field so `sent`, `delivered`, `read`, and `failed` status events update Careflow's `Notification` records automatically.
4. Meta signs every `POST` callback with `x-hub-signature-256` using `META_APP_SECRET`; Careflow rejects any unverified signature with HTTP `401`.

## 6. Render Environment Variables
Set these in Render Dashboard → **Environment** (keep `WHATSAPP_DELIVERY_MODE=mock` until templates are approved):
```env
WHATSAPP_ENABLED=true
WHATSAPP_DELIVERY_MODE=live
WHATSAPP_ACCESS_TOKEN=<permanent-system-user-token>
WHATSAPP_PHONE_NUMBER_ID=<phone-number-id>
WHATSAPP_BUSINESS_ACCOUNT_ID=<waba-id>
WHATSAPP_WEBHOOK_VERIFY_TOKEN=<random-verify-token>
META_APP_SECRET=<meta-app-secret>
META_GRAPH_API_VERSION=v23.0
```
> **Render Free Tier Note:** Render Free web services sleep after 15 minutes of inactivity. Queued notifications persist safely in MongoDB and resume automatically on wake-up, but **always-on background delivery and scheduled reminders** require a paid always-on Render instance or external cron ping.

## 7. Genuine Device Testing Checklist
1. Ensure `WHATSAPP_DELIVERY_MODE=live` and Meta credentials are configured on Render.
2. In **Hospital Settings → Notifications**, enable **Notifications**, enable **WhatsApp**, set provider to **Meta Cloud API**, and save.
3. For a synthetic test patient, opt in to WhatsApp inside the Patient Portal and save preferences.
4. Trigger a single test event (e.g., finalize a prescription or publish a lab report) and verify:
   - Status transitions `Queued` → `Accepted by provider` (`sent`) → `Delivered` → `Read` via Meta webhook.
   - Real WhatsApp message arrives on the authorized test device.

