# Careflow HMS — Permanent Static Outbound IP & HTTPS Deployment Guide

## Why Recurring `atlas_ip_allowlist_or_timeout` Happens Locally
When running from a home/office ISP or mobile hotspot, your outbound public IP changes periodically. MongoDB Atlas enforces its IP Access List during the TLS handshake on port `27017` and rejects unlisted IPs with `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` (TLS Alert 80), even when DNS SRV (`8.8.8.8,8.8.4.4`) and TCP port `27017` succeed.

## Permanent Fix: Static Outbound IP + Stable HTTPS Domain

1. **Choose a Production Host with Static Outbound IP(s)**:
   - **Render** (Paid plan with Static Outbound IPs — see `render.yaml` in the repo root)
   - **VPS / Cloud VM** (AWS EC2 Elastic IP, GCP Compute Engine Static External IP, DigitalOcean Droplet Reserved IP) behind Nginx/Caddy with Let's Encrypt HTTPS
   - **Cloud Run + Cloud NAT** (GCP Cloud NAT with a reserved static IP)

2. **Whitelist Only the Static Outbound IP in MongoDB Atlas**:
   - Open **MongoDB Atlas → Network Access → IP Access List**.
   - Add each static outbound IP as `<STATIC_IP>/32` (never use `0.0.0.0/0`).

3. **Configure Stable HTTPS Domain & CORS Origins**:
   - Point your custom domain (e.g. `https://hms.example.org`) via DNS `A` / `CNAME` with TLS enabled.
   - Set these environment variables in your host's secret manager (never commit secrets):
     - `NODE_ENV=production`
     - `PORT=3000`
     - `HMS_ATLAS_URI=<atlas-srv-connection-string>`
     - `HMS_DNS_SERVERS=8.8.8.8,8.8.4.4`
     - `JWT_SECRET=<64-char-random-secret>`
     - `STRICT_JWT_CHECK=true`
     - `FRONTEND_URL=https://hms.example.org`
     - `PUBLIC_PORTAL_URL=https://hms.example.org`
     - `APP_URL=https://hms.example.org`
     - `ALLOWED_ORIGINS=https://hms.example.org`

4. **Verify Before Starting**:
   - Run `npm run doctor` on the host to verify outbound IP, DNS SRV, TCP `27017`, TLS handshake, and MongoDB Atlas auth.
   - Health & readiness endpoints:
     - Liveness: `GET /api/v1/health` (`200`)
     - Readiness: `GET /api/v1/health/ready` (`200` when MongoDB is connected, `503` otherwise; all `/api/v1/*` DB routes fail closed with `503` until MongoDB is ready).

