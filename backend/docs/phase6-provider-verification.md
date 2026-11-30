# Phase 6 provider verification procedure

## Current verification status

- Automated tests use the mock adapter and synthetic recipients only.
- No MSG91 or Meta credentials are configured or exercised by these tests.
- `NOTIFICATION_DELIVERY_MODE` must remain `mock` during local verification.
- Provider sandbox procedures below are preparation steps, not evidence that a provider sandbox was tested.

## MSG91 SMS

MSG91's official delivery-report instructions document webhook versions and payload shapes: v2 is form encoded, v3 is JSON, and v4 is JSON. They describe report IDs/status fields and delivery/failure statuses, but the documentation reviewed does not specify a request signature, shared callback secret, signed raw-body format, or other cryptographic authentication contract. The current `x-msg91-signature` assumption therefore cannot be justified. The MSG91 callback endpoint returns `503` and performs no status updates until an independently documented authentication mechanism is available and implemented. Do not enable callback delivery in the MSG91 account yet.

References: [MSG91 delivery report webhook guide](https://msg91.com/help/webhooks/how-can-i-get-the-delivery-reports-on-my-webhook-url), [MSG91 Flow send API](https://docs.msg91.com/en/sms/send-sms).

When MSG91 supplies a documented and verifiable callback authentication contract:

1. Keep application delivery in mock mode while checking the integration config: server-side auth key, Flow template ID, hospital channel/provider setting, and an explicit organization-controlled test recipient. Never use a patient contact.
2. Confirm DLT sender/template setup and callback version/payload with MSG91. Do not infer callback authentication from the outbound API `authkey` header.
3. First exercise normal and failure callback payloads with sanitized fixtures and the local integration tests. Verify event ID dedupe, exact reference matching, and stale-status protection.
4. Only after the contract is implemented and security-reviewed, use an authorized provider sandbox or a provider-approved test account/recipient. Record whether a callback is delivered, failed, rejected for invalid authentication, and ignored when duplicated or out of order.
5. Leave live sending and the MSG91 callback disabled unless the operator separately authorizes a controlled provider test.

**Current callback tests:** not applicable for MSG91 because the endpoint is intentionally disabled. Meta signed-webhook tests exercise webhook signature, dedupe, and ordering logic. Do not describe these as an MSG91 provider test.

## Meta WhatsApp Cloud API

1. Keep the app in mock mode. In a separate, explicitly approved sandbox exercise, configure Meta's developer test phone number and only recipient numbers allowed by that test account. Keep the token, phone-number ID, app secret, and verify token in server environment variables.
2. Create/choose an approved utility template in the test WhatsApp Business Account. Confirm language and ordered body placeholders match the hospital template variables. An inactive or unapproved template must not be used.
3. Exercise successful and provider-rejected submissions against the test setup, recording provider message IDs and sanitized results. Do not use patient data or a hospital production number.
4. Configure the Meta webhook callback and verify token, subscribe to WhatsApp message status updates, and use the app secret to check `X-Hub-Signature-256` against the exact raw request bytes.
5. Send delivered, failed, duplicate, and out-of-order signed fixture callbacks to the local endpoint. Confirm duplicate event idempotency and that an older status cannot downgrade `delivered`.
6. This repository's automated tests mock Meta responses; they do not prove an actual Meta sandbox delivery.

References: [Meta webhook signature and verification guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/), [Meta WhatsApp message templates](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/), [Meta WhatsApp Business Platform overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/).

## Local mock verification

Set `NOTIFICATION_DELIVERY_MODE=mock`, use a temporary local MongoDB replica set, and run `npm test` from `backend`. The tests cover queue idempotency/retry, permanent failures, consent opt-out, synthetic OTP verification/rate limits, role isolation, and Meta webhook signature/deduplication/order. These are mock/local tests only.
