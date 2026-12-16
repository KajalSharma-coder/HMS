# Careflow HMS — Meta WhatsApp Cloud API Configuration Guide

> **Current Status:** WhatsApp delivery is intentionally **inactive** until Meta Business & Cloud API credentials are provisioned. Do not treat mock/test results as live WhatsApp delivery.

---

## 1. Required Environment Variables

Configure these exclusively on the backend (e.g., Render Environment Variables or local private `.env`):

| Variable | Required For | Description |
|---|---|---|
| `META_WHATSAPP_TOKEN` | All WhatsApp sending | Permanent System User Access Token from Meta Business Manager (`whatsapp_business_messaging` permission). |
| `META_WHATSAPP_PHONE_NUMBER_ID` | All WhatsApp sending | Numeric Phone Number ID from Meta WhatsApp Manager (not the display phone number). |
| `META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME` | HR & Staff Announcements | Approved Meta template name for staff announcements (expects 2 body parameters: `{{1}}` title, `{{2}}` message summary). |
| `META_WHATSAPP_AUTH_TEMPLATE_NAME` | WhatsApp OTP (optional) | Approved Meta Authentication template name (1 parameter: `{{1}}` OTP code). |
| `META_WHATSAPP_APP_SECRET` | Webhook signature check | Meta App Secret used to verify `X-Hub-Signature-256` on incoming delivery webhooks. |
| `META_WEBHOOK_VERIFY_TOKEN` | Webhook verification | Random secret string configured in Meta Webhook setup (`hub.verify_token`). |
| `META_GRAPH_VERSION` | Graph API calls | Optional; defaults to `v21.0` (validated by `resolveGraphVersion`). |

---

## 2. Meta Business & Cloud API Setup

1. Create or select a **Meta Business Portfolio** and complete **Business Verification** in Meta Business Suite.
2. In **developers.facebook.com**, create a **Business** app and add the **WhatsApp** product.
3. Add and verify your hospital/platform sender phone number in **WhatsApp Manager → Phone Numbers** and copy its **Phone Number ID**.
4. In **Business Settings → System Users**, create an Admin/Employee System User, assign the WhatsApp Business Account & App with `whatsapp_business_messaging`, and generate a non-expiring token (`META_WHATSAPP_TOKEN`).

---

## 3. Message Templates

Meta requires pre-approved templates before initiating business-to-user messages outside a 24-hour customer service window:

- **Announcement Template (`META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME`)**  
  - Category: `UTILITY`  
  - Language: `en` (or `en_US` / `hi`)  
  - Body: `Careflow HMS Announcement — {{1}}: {{2}}`
- **Patient / Transactional Templates**  
  - Configured in **Settings → Notification Templates** per hospital (`appointment_confirmed`, `lab_report_ready`, `payment_received`, etc.) matching approved Meta template names.

---

## 4. Recipient Consent & Targeting

- **Patients:** `NotificationPreference.whatsapp` must be `true` and `hospital.settings.notifications.whatsappEnabled` must be `true`, with a valid E.164/10-digit normalized `mobile` (`normalizePhone()`).
- **Staff Announcements:** Targets active hospital `User` accounts matching `targetType` (`all`, `departments`, `roles`, `employees`) with a valid `mobile`. Recipients without a mobile number are recorded as `skipped`.

---

## 5. Delivery Webhook Configuration

1. In Meta App Dashboard → **WhatsApp → Configuration → Webhook**:
   - **Callback URL:** `https://<your-domain>/api/v1/webhooks/meta-whatsapp`
   - **Verify Token:** Same value as `META_WEBHOOK_VERIFY_TOKEN`
2. Subscribe to the **`messages`** webhook field.
3. Careflow HMS verifies the raw-byte HMAC-SHA256 `X-Hub-Signature-256` header using `META_WHATSAPP_APP_SECRET`, deduplicates webhook events, ignores stale status transitions, and updates `Notification` delivery status (`sent` → `delivered` → `read` / `failed`).

