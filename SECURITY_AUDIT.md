# Security audit

This is a source review, not a penetration test or security certification. Review covered authentication/tenant middleware, the hospital update route, app middleware, patient portal access, receipt logo fetching, payment/account route patterns, models, and test guard. The complete route set has not had dynamic adversarial testing.

## Findings

### Medium — CSRF posture depends on deployment topology

Authenticated staff APIs rely on cookies. `SameSite` is configurable and CORS allows the configured frontend origin with credentials, but there is no explicit CSRF token middleware. `SameSite=strict` is described in older architecture text while the current example uses `lax`. Keep same-site deployment where possible; for cross-site deployment, add a synchronizer/double-submit token and validate Origin/Referer for mutations before enabling it.

### Medium — production health check reports liveness only

`GET /api/v1/health` reports `ok` without checking MongoDB or background workers. A load balancer may keep routing to an API unable to serve data. Add separate readiness checks and avoid returning connection details.

### Medium — upload storage needs deployment hardening

Branding uploads now validate PNG structure/CRC/decompressed size or JPEG frame/scan markers, cap bytes and pixels, assign UUID filenames, and use a path constrained private storage directory. The JPEG check is structural rather than a full pixel decoder/re-encoder; production deployments should consider a maintained image decoder/re-encoder, malware scanning, and object storage. Mount `UPLOAD_DIR` as a private persistent volume; it must not be served as a general static directory.

The branding API accepts only the current hospital's administrator (or Super Admin), and theme/layout changes are constrained to server-approved IDs with audit records. Public portal assets are read by hospital public slug and generated filename. The older hospital creation/update flow still contains a legacy `logoUrl` field; the patient portal no longer renders that legacy URL and PDF fetching remains host allowlisted.

### Low — error details in development

The error handler returns generic 5xx messages, but logs full error objects outside production. Keep production `NODE_ENV` enforced and add structured redaction for provider/database errors before centralizing logs.

## Positive controls observed

- JWT cookie authentication checks active users/hospitals; patient portal tokens have a separate audience and hospital-scoped patient lookup.
- Role and permission middleware exist; many domain routes use hospital filters, and doctor access is constrained to a linked profile.
- Payment and invoice models retain hospital/patient references; webhook event models and idempotent service flows exist.
- Helmet, CORS allowlisting, login rate limiting, JSON body limit, generic production 5xx responses, and raw-body webhook routes are present.
- Receipt logo loading enforces HTTPS, configured host allowlisting, public IP checks, image MIME/signature checks, and byte limits.
- The backend test guard refuses non-isolated MongoDB targets.

## Not verified / follow-up

No live dependency advisory scan, DAST, CSRF test, cross-hospital adversarial API suite, upload test, or production configuration review was run. Review every route and permission matrix, provider webhook verification, secret rotation, audit-log redaction, cookie policy, and MongoDB network/access policy before launch. The current hospital route already uses `requireRoles('super_admin','hospital_admin')`; no role bypass was demonstrated in this review.
