# Careflow Smart Hospital Management System

Phase 1 foundation for a multi-hospital management system. The current release includes the React admin sign-in experience, a responsive hospital dashboard shell, a MongoDB-backed Express API, cookie-based authentication, account lockout, hospital tenancy fields, and role/permission middleware. Operational modules are intentionally staged; dashboard values that depend on later phases are returned as unavailable until those records exist.

## Architecture

- `frontend/`: React + Vite single-page app, responsive admin UI, Axios API client and auth context.
- `backend/`: Express REST API, Mongoose models, auth middleware, RBAC, audit events and seed utility.
- `ARCHITECTURE.md`: System architecture, module map and implementation phase outline.

The API uses HttpOnly JWT cookies. Passwords are bcrypt hashed. Every hospital-owned user is linked to a hospital, and data access helpers should scope queries by `req.user.hospital` as Phase 2 domain routes are introduced. Super Admin is the only global role.

## Requirements

- Node.js 20.19+ (Vite 8 requirement)
- MongoDB 6.0+ or a MongoDB Atlas connection string

## Local setup

1. Copy `backend/.env.example` to `backend/.env`. Set `MONGODB_URI` and generate a random `JWT_SECRET` of at least 32 characters. Keep this file private.
2. Install and seed the backend:

   ```powershell
   cd backend
   npm install
   npm run seed
   npm run dev
   ```

   The seed command creates synthetic development accounts only. Default local credentials are `superadmin@hms.com` / `SuperAdmin@123` and `admin@cityhospital.com` / `HospitalAdmin@123`. Set `SEED_SUPER_ADMIN_PASSWORD` and `SEED_HOSPITAL_ADMIN_PASSWORD` before seeding if you want different credentials.

3. In a second terminal, start the frontend:

   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

   Vite proxies `/api` to `http://localhost:5000`. Set `VITE_API_URL` in `frontend/.env` only when the API uses a different base URL.

4. Open the Vite URL shown in the terminal. API health check: `http://localhost:5000/api/v1/health`.

## Checks

```powershell
cd frontend
npm run build
npm run lint

cd ../backend
npm test
```

## Phase 5: payments and accounts

Payment settings are hospital scoped. Enable Razorpay Test Mode from **Payment Settings** after configuring `RAZORPAY_MODE=test`, an `rzp_test_` key ID, the test key secret, and a webhook secret in `backend/.env`. Live mode is intentionally not supported. Payment capture and refund posting use MongoDB transactions; run MongoDB as a replica set (MongoDB Atlas already provides this) before enabling payments. For a local standalone `mongod`, start it with `--replSet rs0`, initialize it once with `rs.initiate()`, and use a URI such as `mongodb://127.0.0.1:27017/careflow_hms?replicaSet=rs0`.

Implemented accounts endpoints under `/api/v1/accounts`:

- `POST /orders`, `POST /verify`, `POST /webhook`
- `GET /transactions`, `GET /transactions/:id`, `GET /summary`
- `GET/PUT /settings`, `PATCH /admissions/:id/estimate`
- `GET /invoices`, `GET /invoices/:id`, `GET /invoices/:id.pdf`
- `POST /refunds`, `GET /refunds`, `POST /refunds/:id/approve`, `POST /refunds/:id/reject`
- `GET /ledger`, `GET /reconciliation`
- `POST /ledger/adjustments` (append-only, permissioned, reason required)
- Patient token routes: `POST /portal/:slug/orders`, `POST /portal/:slug/verify`, `GET /portal/:slug/status/:paymentId`, `GET /portal/:slug/history`, `GET /portal/:slug/invoices/:invoiceId.pdf`

Use synthetic records and Razorpay test credentials only. Receipts preserve the hospital and patient details and service amount as a payment-time snapshot; tax is zero unless a future configured tax policy is added. Automated payment tests mock Razorpay HTTP responses and make no real charges.

`GET /api/v1/accounts/reconciliation` is explicitly database-only and does not contact Razorpay. Add `?gateway=true` to request a read-only comparison against Razorpay Test Mode payment and refund APIs; API failures and mismatches are reported without changing payment, ledger, refund or invoice records. Gateway comparisons are bounded to the first 100 captured payments and 300 refunds in the selected scope.

Receipt PDFs can embed PNG (8-bit grayscale or RGB) and JPEG logos. Remote logos are fetched only over HTTPS when the hostname appears in the server-side `RECEIPT_LOGO_ALLOWED_HOSTS` comma-separated allowlist and resolves to public IP addresses. Unsupported formats, private/unavailable hosts and invalid images are omitted from the PDF. Never put this allowlist or payment secrets in frontend configuration.

Manual corrections are posted through `POST /api/v1/accounts/ledger/adjustments` with `paymentId`, positive `amountPaise`, `direction` (`debit` or `credit`) and a mandatory reason. The endpoint requires `accounts:manage`; every correction adds a new immutable ledger row and audit event. Only one correction is accepted per original payment reference by the current unique ledger index.

## Phase 2: people and directory management

The admin sidebar now includes Patients, Doctors, Departments and Staff. These directories support search, filters, pagination, profile views, create/edit forms and status controls. Super Admin selects an active hospital when working with hospital records; Hospital Admin scope is derived from the authenticated account.

- `GET/POST /api/v1/patients`, `GET/PUT /api/v1/patients/:id`, `PATCH /api/v1/patients/:id/toggle-status`
- `GET/POST /api/v1/doctors`, `GET/PUT /api/v1/doctors/:id`, `PATCH /api/v1/doctors/:id/toggle-status`
- `GET/POST /api/v1/departments`, `GET/PUT /api/v1/departments/:id`, `PATCH /api/v1/departments/:id/toggle-status`
- `GET/POST /api/v1/users`, `GET/PUT /api/v1/users/:id`, `PATCH /api/v1/users/:id/toggle-status`

Patient identifiers use a MongoDB atomic yearly counter and a global unique index (`HMS-YYYY-NNNNNN`). Doctor IDs use the same sequence service. Default departments are inserted idempotently per hospital when its department directory is first opened. Patient profiles contain demographics only; diagnosis fields are not stored.

Phase 3 workflows (appointments, tests and the patient portal), admissions, billing, pharmacy and messaging remain unimplemented. Dedicated password reset, forgot-password, photo uploads and production account provisioning are also pending. Use synthetic records and do not deploy with the sample development passwords.
# Phase 3: patient portal and appointments

Active hospitals expose a patient portal at `/portal/:publicSlug`. Configure `PUBLIC_PORTAL_URL` in the backend environment to point the hospital QR code at the deployed frontend; without it, the existing `FRONTEND_URL` value is used. Hospital admins and Super Admins can preview and download the QR code from the dashboard.

The public API is mounted at `/api/v1/public`. It exposes active hospital branding, departments, active doctors, availability slots, patient registration/verification, appointment booking and patient-owned cancellation. Patient verification requires Patient ID, registered mobile and date of birth or age; Patient ID alone grants no access. Patient portal tokens are short-lived and use a separate JWT audience.

Appointments are listed and managed at `/api/v1/appointments`. Management remains tenant-scoped, and a doctor account only sees records for the Doctor profile explicitly linked to that staff account. Link staff accounts from the doctor profile editor. Hospital appointment cancellation cutoff is configurable under `settings.appointmentCancellationCutoffHours` (default: 2 hours).

Doctor availability is represented as 30-minute slots between each doctor's configured start and end time. The appointment collection has a partial unique index for active slot reservations, so concurrent requests cannot reserve the same doctor, hospital, date and time. Cancelled appointments release the slot.

Phase 3 does not send SMS/WhatsApp verification codes. Upcoming service cards (tests, admission, revisit, discharge and records) remain informational and do not start those workflows.
# Phase 8 appearance settings

The admin workspace includes a configuration-driven theme gallery (10 presets), five layout presets, server-governed hospital/platform theme settings, and a hospital branding page with private PNG/JPEG uploads. Display mode and personal language remain browser preferences. Hindi/English translation is available in the portal and workspace shell/settings, but legacy admin module coverage remains incomplete. See [THEME_AND_LAYOUT_GUIDE.md](THEME_AND_LAYOUT_GUIDE.md) and [PRODUCTION_READINESS_REPORT.md](PRODUCTION_READINESS_REPORT.md) for scope and verification limits.

Phase 8 operational guides: [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md), [SECURITY_AUDIT.md](SECURITY_AUDIT.md), [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md), [TESTING_GUIDE.md](TESTING_GUIDE.md), and [PRODUCTION_READINESS_REPORT.md](PRODUCTION_READINESS_REPORT.md). This documentation does not authorize production deployment.

Phase 8A adds server-governed theme/layout defaults and hospital branding uploads, with English/Hindi translation coverage documented by module. See `PHASE_8A_FINAL_COMPLETION_REPORT.md` for reconciled statuses and limitations; Phase 8A is complete within documented implemented scope. `PRODUCTION_READINESS_REPORT.md` records the earlier foundation checkpoint and is not the final module status summary.
