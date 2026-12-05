# Careflow HMS — WhatsApp (Meta Cloud API) & Email (Gmail SMTP) Setup Guide

> **Default safety state**: `NOTIFICATION_DELIVERY_MODE=mock` is preserved by default. Mock OTP is strictly restricted to isolated demo and test environments (`NODE_ENV=test`, `node --test`, or `HMS_DEMO_MODE=true`). Live delivery never silently falls back to mock OTP.

---

## 1. Environment Variables

Configure these in `.env` (or `backend/.env`). Never commit `.env` or expose secrets.

| Variable | Purpose | Default / Example |
|---|---|---|
| `NOTIFICATION_DELIVERY_MODE` | `mock` (safe local/test) or `live` (real SMTP + Meta delivery) | `mock` |
| `NOTIFICATION_POLL_MS` | Outbox worker poll interval in ms | `3000` |
| `OTP_HASH_SECRET` | HMAC secret for hashing OTP codes & rate-limit keys | 32+ char random secret |
| `PATIENT_OTP_TTL_MINUTES` | OTP expiration window (clamped 2–10 min) | `5` |
| `PATIENT_OTP_RESEND_COOLDOWN_SECONDS` | Resend cooldown (clamped 30–300 sec) | `60` |
| `SMTP_HOST` | SMTP host for Email OTP & transactional emails | `smtp.gmail.com` |
| `SMTP_PORT` | SMTP port (`587` STARTTLS with TLS 1.2+ verified) | `587` |
| `SMTP_USER` | Gmail address used for sending | *(e.g. `careflow.hms@gmail.com`)* |
| `SMTP_APP_PASSWORD` | 16-char Google App Password (requires 2-Step Verification) | *(secret)* |
| `SMTP_FROM_NAME` | Display sender name on emails | `Careflow HMS` |
| `META_WHATSAPP_TOKEN` | Meta System User permanent access token | *(secret)* |
| `META_WHATSAPP_PHONE_NUMBER_ID` | WhatsApp Business Phone Number ID | *(provider ID)* |
| `META_GRAPH_API_VERSION` | Meta Graph API version | `v23.0` |
| `META_WHATSAPP_AUTH_TEMPLATE_NAME` | Approved Meta Authentication template name for WhatsApp OTP | *(e.g. `careflow_otp_auth`)* |
| `META_APP_SECRET` | Meta App Secret used to verify `X-Hub-Signature-256` webhooks | *(secret)* |
| `META_WEBHOOK_VERIFY_TOKEN` | Arbitrary secret string for `GET /webhooks/meta` verification | *(secret)* |

> **Note on SMS (MSG91)**: SMS delivery is disabled and removed from the patient-facing UI. The MSG91 adapter remains in the codebase strictly as an inactive optional integration.

---

## 2. Gmail SMTP Setup (Nodemailer with Verified TLS)

1. Enable **2-Step Verification** on your Google Account (`myaccount.google.com/security`).
2. Go to **App Passwords**, create an App Password for **Mail / Careflow HMS**, and copy the 16-character password into `SMTP_APP_PASSWORD`.
3. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=<your-gmail>`, `SMTP_FROM_NAME=Careflow HMS`.
4. Careflow HMS enforces `requireTLS: true` and `minVersion: 'TLSv1.2'` with certificate verification (`rejectUnauthorized: true`).

---

## 3. Meta WhatsApp Cloud API Setup

1. Create a **Meta Business App** (`Business` type) in Meta for Developers and add the **WhatsApp** product.
2. Add and verify your business phone number; copy **Phone Number ID** (`META_WHATSAPP_PHONE_NUMBER_ID`).
3. Create a **System User** with `whatsapp_business_messaging` and `whatsapp_business_management` permissions; generate a permanent token (`META_WHATSAPP_TOKEN`).
4. Submit templates in **WhatsApp Manager → Message Templates**:
   - **Authentication Template** (`META_WHATSAPP_AUTH_TEMPLATE_NAME`) for OTP (`en` / `hi`).
   - **Utility Templates** for each transactional event below; copy the approved lowercase name (`^[a-z0-9_]+$`) into **Approved Meta template name** in **Hospital Admin → Notification Templates**.

---

## 4. Webhook Configuration (WhatsApp Delivery & Read Receipts)

- **Callback URL**: `https://<your-api-domain>/api/v1/notifications/webhooks/meta`
- **Verify Token**: Must match `META_WEBHOOK_VERIFY_TOKEN`
- **Subscribed Fields**: `messages` (`sent`, `delivered`, `read`, `failed`)
- **Signature Verification**: `POST /api/v1/notifications/webhooks/meta` verifies `X-Hub-Signature-256` using `META_APP_SECRET`, deduplicates events, and advances status monotonically (`queued` → `sent` → `delivered` → `read`).

---

## 5. Bilingual Templates (Email & WhatsApp)

| Event (`eventType`) | Recipient | Variables | English | Hindi |
|---|---|---|---|---|
| `patient_registered` | Patient | `patientName, hospitalName, patientId, portalLink` | Welcome {{patientName}} to {{hospitalName}}. Patient ID: {{patientId}}. Portal: {{portalLink}} | {{hospitalName}} में आपका स्वागत है {{patientName}}। रोगी आईडी: {{patientId}}। पोर्टल: {{portalLink}} |
| `patient_login` | Patient | `patientName, hospitalName` | Hello {{patientName}}, your {{hospitalName}} Patient Portal sign-in was confirmed. | नमस्ते {{patientName}}, {{hospitalName}} रोगी पोर्टल पर आपका लॉगिन सफल रहा। |
| `appointment_booked` | Patient | `patientName, doctorName, appointmentDate, appointmentTime, tokenNumber` | Appointment with {{doctorName}} booked for {{appointmentDate}} at {{appointmentTime}} (Token #{{tokenNumber}}). | {{doctorName}} के साथ अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} पर बुक हुआ (टोकन #{{tokenNumber}})। |
| `payment_success` | Patient | `patientName, hospitalName, amount, invoiceNumber` | Payment of {{amount}} received at {{hospitalName}}. Receipt: {{invoiceNumber}}. | {{hospitalName}} में {{amount}} का भुगतान प्राप्त हुआ। रसीद: {{invoiceNumber}}। |
| `appointment_reminder` | Patient | `patientName, doctorName, appointmentDate, appointmentTime, tokenNumber` | Reminder: Appointment with {{doctorName}} on {{appointmentDate}} at {{appointmentTime}}. | अनुस्मारक: {{doctorName}} के साथ अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} पर है। |
| `test_results_available` | Patient | `patientName, serviceName, portalLink` | Report for {{serviceName}} is ready. Sign in securely: {{portalLink}} | {{serviceName}} की रिपोर्ट तैयार है। सुरक्षित पोर्टल देखें: {{portalLink}} |
| `admission_confirmation` | Patient | `patientName, hospitalName, serviceName` | Admission update at {{hospitalName}} for {{serviceName}}. Check your portal. | {{hospitalName}} में {{serviceName}} के लिए भर्ती अपडेट। पोर्टल देखें। |
| `discharge_completed` | Patient | `patientName, hospitalName, portalLink` | Discharge at {{hospitalName}} is complete. Documents: {{portalLink}} | {{hospitalName}} से छुट्टी प्रक्रिया पूर्ण हो गई है। दस्तावेज़: {{portalLink}} |
| `staff_appointment` / `staff_test_booking` / `staff_admission` / `staff_discharge` | Staff / Doctor | `staffName, serviceName, status, hospitalName` | {{hospitalName}}: Update on {{serviceName}} ({{status}}). Sign in to review. | {{hospitalName}}: {{serviceName}} ({{status}}) पर नया अपडेट। समीक्षा के लिए लॉगिन करें। |

---

## 6. Safe Testing & Activating Live Delivery

1. Keep `NOTIFICATION_DELIVERY_MODE=mock` during development and automated tests.
2. Configure `SMTP_USER` / `SMTP_APP_PASSWORD` and/or Meta WhatsApp credentials in `.env`, then set an explicit **Test email address** / **Test WhatsApp number** in **Notification Settings** before testing live delivery.
3. Set `NOTIFICATION_DELIVERY_MODE=live` and restart the server (`npm run stop` then `npm run dev`).
