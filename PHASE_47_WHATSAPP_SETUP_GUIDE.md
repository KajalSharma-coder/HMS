# Phase 47 — Multi-Tenant WhatsApp Business Setup Guide

---

## 1. Per-Hospital Multi-Tenant Architecture
- Each hospital connects **its own** WhatsApp Business Account (`wabaId`), `phoneNumberId`, `businessPhoneNumber`, `displayName`, and encrypted access token (`encryptedAccessToken`, encrypted with dedicated 32-byte `WHATSAPP_CREDENTIAL_KEY` via AES-256-GCM).
- **Strict Tenant Isolation:** An unconfigured or unapproved hospital **never** falls back to DIGISKY's or another hospital's WhatsApp sender.

---

## 2. Official Meta Cloud API & Onboarding Assessment
- **Current Supported Model (Manual WABA Token Onboarding):** Hospital provides `wabaId`, `phoneNumberId`, and a System User permanent access token with `whatsapp_business_messaging` and `whatsapp_business_management` permissions.
- **Verification Gate (`metaVerified`):** Saving credentials marks `verification_pending` until verified against Meta Graph API (`META_GRAPH_API_VERSION`). Updating or rotating credentials resets `liveApproved = false` and requires fresh approval.
- **Meta Embedded Signup / Tech Provider Readiness:**
  - The model already tracks `embeddedSignupStatus` (`not_started`, `ready_for_meta_review`, `connected`).
  - Moving to one-click Embedded Signup in production requires Meta Tech Provider / App Review approval for `whatsapp_business_messaging` and `whatsapp_business_management` and a verified Meta Business portfolio.

---

## 3. Privacy, Consent & Template Safeguards
- **No Sensitive Clinical Text:** WhatsApp notifications send minimal operational alerts and short-lived signed portal links (`secure_link` mode, configurable `whatsappLinkExpiryHours`), avoiding raw diagnoses in message bodies.
- **Webhook Security:** `POST /api/v1/notifications/webhooks/whatsapp` verifies Meta `X-Hub-Signature-256` against the raw request body.
- **Global Live Gate:** `WHATSAPP_DELIVERY_MODE=live` must be explicitly enabled alongside `hospital.settings.notifications.whatsappEnabled` and `whatsappBusiness.liveApproved`.

