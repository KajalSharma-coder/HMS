# Careflow HMS

Multi-tenant Hospital Management System built with React, Vite, Express, Node.js, and MongoDB (Mongoose).

## Prerequisites

- Node.js 20.19+
- MongoDB Atlas cluster (replica set) or local MongoDB 6.0+ replica set

## Environment Setup

1. Copy `.env.example` to `.env` in the repository root.
2. Configure the required secrets:
   - `HMS_ATLAS_URI`: MongoDB Atlas connection string for the application.
   - `HMS_TEST_MONGODB_URI`: Isolated test database URI (approved test DB name + dedicated test user) for running automated integration tests.
   - `JWT_SECRET`: Random secret string of at least 32 characters.
   - `OTP_HASH_SECRET`: Random secret string of at least 32 characters.
   - `PUBLIC_PORTAL_URL`: Public HTTPS origin (e.g. `https://hms.example.com`) used to generate patient-facing QR portal links in production.
3. Keep `NOTIFICATION_DELIVERY_MODE=mock` and `RAZORPAY_MODE=test` during local development and testing.

## Startup Commands

### Development (Vite HMR + Express API)

```bash
npm install
npm run dev
```

- Frontend dev server: `http://localhost:3000` (proxies `/api` to `http://127.0.0.1:5000`)
- Backend API server: `http://127.0.0.1:5000`
- Health / Readiness endpoints:
  - Liveness: `GET /api/v1/health`
  - Database readiness: `GET /api/v1/health/ready` (returns `200` only when MongoDB is connected, `503` otherwise)

### Production / Same-Origin Full-Stack

```bash
npm run build
npm start
```

- Serves the built React application and Express API from a single origin on `http://localhost:3000` (or `PORT`).

### Seeding Development Accounts

```bash
npm run seed --workspace=backend
```

## QR Code & Mobile Testing Guide

- **Local Development (`localhost` / `127.0.0.1`)**: QR codes point to `http://localhost:3000/portal/<slug>` and are only reachable on the host machine.
- **LAN Mobile Testing**: Start the app and set `PUBLIC_PORTAL_URL=http://<YOUR_LAN_IP>:3000` (e.g. `http://192.168.1.25:3000`) in `.env` so phones on the same Wi-Fi network can scan the QR code and open `/portal/<slug>`.
- **Production Deployment**: Set `PUBLIC_PORTAL_URL=https://<your-public-domain>` in `.env`. Never use `localhost` or private preview URLs for patient-facing printed QR codes.

## Running Tests & Verification

```bash
# Lint & Frontend unit tests (13 tests)
npm run lint
npm test --workspace=frontend

# Production build
npm run build

# Isolated backend unit & integration tests (90 tests, requires HMS_TEST_MONGODB_URI or local hmsP7 replica set)
npm test --workspace=backend
```
