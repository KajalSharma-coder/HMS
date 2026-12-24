# Phase 47 — Hospital Client Onboarding Requirements Checklist

> **Security Rule:** Never request passwords, OTPs, or complete API secrets (`key_secret`, `webhook_secret`, Meta permanent tokens) over ordinary email or WhatsApp. Client-supplied secrets must be entered only through authenticated Admin UI forms or secure secret-exchange channels.

---

## 1. Client-Supplied Information (Non-Secret Operational Data)

| Category | Required Details |
|---|---|
| **Hospital Identity & Branding** | Registered hospital legal name, display name, hospital slug/code preference, primary contact email, helpline phone, full billing address, timezone (`Asia/Kolkata`), high-res logo (PNG/JPEG <= 2 MB), brand primary/secondary colors |
| **Primary Hospital Administrator** | Full name, official email address, mobile number (temporary password issued securely at provisioning; forced reset on first login) |
| **Commercial & GST Billing** | Selected plan / license model (Monthly, Yearly, Perpetual, Custom), AMC/Cloud Hosting preference, GSTIN (if registered), billing contact email |
| **Clinical & Operational Setup** | Departments list, room/ward categories & daily bed charges, laboratory test catalog & slot capacity (`labSlotCapacity`), radiology modalities/services, OT theatres, pharmacy inventory & suppliers |
| **Staff & Roles** | Doctor list (name, specialty, qualification, registration number, consultation fee, slot duration), nursing/lab/radiology/pharmacy/billing staff accounts & role permissions |

---

## 2. Client-Supplied External Integration Identifiers vs. Secure Secrets

| Integration | Non-Secret Identifiers (Client Checklist) | Secure Secrets (Enter Only via Secure Channel / Server Env) |
|---|---|---|
| **Hospital Razorpay** | Legal entity name, settlement preference (`linked_account_route` or `direct_merchant`), Merchant/Linked Account ID (`acc_...`), invoice prefix | `rzp_live_...` Key ID, Key Secret, Merchant Webhook Secret |
| **Hospital WhatsApp Business** | Meta Business Portfolio ID, WABA ID (`wabaId`), Phone Number ID (`phoneNumberId`), registered business phone number, verified display name, approved template names | Meta System User permanent access token (entered directly in Hospital Admin → WhatsApp Integration, encrypted at rest with `WHATSAPP_CREDENTIAL_KEY`) |
| **Patient Communication Consent** | Hospital opt-in policy acknowledgment, enabled notification categories (appointments, prescriptions, lab, radiology, billing, admission/discharge) | N/A |

