# Deployment guide

This guide prepares a deployment; it does not perform one. No production database or provider was contacted. Deploy only after an operator has provisioned an isolated environment and reviewed the checklist.

## Architecture and options

Serve the Vite static build from a static host or CDN. Run the Express API on a Node.js service/container. Use a managed MongoDB replica set for transaction support. A single provider can host frontend and backend, or they can be hosted separately with `FRONTEND_URL` set to the exact frontend origin. Keep the API on HTTPS and configure the reverse proxy to forward the original host and protocol. Set `TRUST_PROXY=1` only when the service is behind a trusted proxy.

Hospital branding images use local generated-name storage. Set `UPLOAD_DIR` to a persistent, private volume mounted only by the API service; ephemeral container filesystems will lose logos/banners during redeploy. Keep the volume outside the static frontend root and back it up with the database so invoice logo snapshots remain resolvable.

## Production configuration

Copy `backend/.env.production.example` into the secret manager for the API and fill in secrets there. Never expose backend secrets via `VITE_*` variables. Configure the frontend build with `VITE_API_URL` as a relative `/api/v1` path when same-origin, or the HTTPS API prefix when cross-origin. Razorpay must remain test mode and notification delivery mock until a separately approved live integration change.

## Build and runtime

Build with `cd frontend && npm ci && npm run build`. Run the API with `cd backend && npm ci --omit=dev && npm start`. The API health check is `GET /api/v1/health`; it currently checks process liveness only, not database readiness. Add a readiness probe before production traffic. Configure structured log collection, alerting, error tracking, uptime checks, and retention with the chosen host. Do not log cookies, OTP values, payment secrets, or patient request bodies.

## Security and release checklist

1. Provision a dedicated MongoDB replica set and least-privilege application account; enable TLS and network restrictions.
2. Set a unique 32+ character `JWT_SECRET`, `OTP_HASH_SECRET`, Razorpay test secrets, and webhook secrets in server-side secret storage.
3. Set `NODE_ENV=production`, exact HTTPS `FRONTEND_URL` and `PUBLIC_PORTAL_URL`, `TRUST_PROXY=1` only behind a trusted proxy, and secure cookie settings (`COOKIE_SAME_SITE=lax` for cross-site deployments only with explicit CSRF review).
4. Keep API and frontend origins allowlisted. Verify CORS, HTTPS redirects, secure HttpOnly cookies, browser session expiry, and CSRF protections for the selected topology.
5. Review all MongoDB index changes on a staging snapshot. Estimate index build time and disk use; create and verify indexes in a separate change window. Do not use destructive sync or collection replacement.
6. Deploy API and static frontend to staging, verify health/readiness, auth/RBAC, tenant isolation, portal flows, mock payment and notification flows, logs, and backup recovery.
7. Release progressively, monitor errors/latency/queue depth/database saturation, and use the rollback below if acceptance signals fail.

## Rollback

Keep the previous frontend artifact and API image/tag. Stop rollout, route traffic back to the prior compatible pair, and preserve database writes. Do not automatically roll back schema/index changes or restore an old database over current data. If an application change requires a data repair, make a separately reviewed, backed-up recovery plan.

## Limitations

The current health endpoint is liveness only; no production observability provider, automated backup job, deployment pipeline, or staging environment is configured in this repository. Cross-origin cookie and CSRF policy needs a deployment-specific review. No deployment was performed.
