# Smart Hospital Management System (HMS) — Architecture Document

## 1. Technology Stack

### Backend
| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 18+ |
| Framework | Express.js 4.x |
| Database | MongoDB (Atlas) + Mongoose ODM |
| Authentication | JWT (jsonwebtoken) + Secure HttpOnly Cookies |
| Password Hashing | bcryptjs (12 rounds) |
| Validation | express-validator |
| Security | helmet, express-rate-limit, cors |
| Logging | morgan (HTTP), custom logger util |
| Utilities | uuid, dotenv, cookie-parser |
| Dev Tools | nodemon |

### Frontend
| Layer | Technology |
|-------|-----------|
| Framework | React 18 + Vite 5 |
| Routing | React Router DOM v6 |
| Styling | Tailwind CSS 3 |
| State | React Context API + useState/useReducer |
| HTTP Client | Axios |
| Notifications | react-hot-toast |
| Icons | lucide-react |
| Charts | recharts |

---

## 2. Folder Structure

### Backend (`/backend`)
```
backend/
├── config/
│   ├── db.js               # MongoDB connection
│   └── constants.js        # ROLES, PERMISSIONS, ROLE_PERMISSIONS
├── controllers/
│   ├── auth.controller.js
│   ├── hospital.controller.js
│   ├── user.controller.js
│   └── dashboard.controller.js
├── middleware/
│   ├── auth.middleware.js      # JWT protect, requireSuperAdmin, requireHospitalAdmin
│   ├── rbac.middleware.js      # authorize(), checkPermission()
│   ├── error.middleware.js     # notFound, errorHandler
│   └── validate.middleware.js  # express-validator result handler
├── models/
│   ├── User.model.js
│   ├── Hospital.model.js
│   ├── Role.model.js
│   ├── AuditLog.model.js
│   ├── Patient.model.js        # Phase 2 stub
│   ├── Doctor.model.js         # Phase 2 stub
│   ├── Department.model.js     # Phase 2 stub
│   ├── Appointment.model.js    # Phase 3 stub
│   ├── MedicalTest.model.js    # Phase 3 stub
│   ├── TestBooking.model.js    # Phase 3 stub
│   ├── Admission.model.js      # Phase 4 stub
│   ├── Bed.model.js            # Phase 4 stub
│   ├── Revisit.model.js        # Phase 4 stub
│   ├── Discharge.model.js      # Phase 4 stub
│   ├── Payment.model.js        # Phase 5 stub
│   ├── Invoice.model.js        # Phase 5 stub
│   ├── Notification.model.js   # Phase 6 stub
│   ├── Medicine.model.js       # Phase 7 stub
│   ├── StockMovement.model.js  # Phase 7 stub
│   └── Theme.model.js          # Phase 8 stub
├── routes/
│   ├── auth.routes.js
│   ├── hospital.routes.js
│   ├── user.routes.js
│   └── dashboard.routes.js
├── services/
│   ├── auth.service.js         # JWT generation, cookie set/clear
│   └── notification.service.js # SMS/WhatsApp stub
├── validators/
│   ├── auth.validators.js
│   └── user.validators.js
├── utils/
│   ├── asyncHandler.utils.js
│   ├── response.utils.js
│   └── logger.utils.js
├── jobs/                       # Phase 6+: cron jobs
├── scripts/
│   └── seed.js
├── .env
├── .env.example
├── .gitignore
├── package.json
└── server.js
```

### Frontend (`/frontend`)
```
frontend/
├── public/
├── src/
│   ├── api/
│   │   └── axios.js            # Axios instance with interceptors
│   ├── components/
│   │   └── auth/
│   │       └── ProtectedRoute.jsx
│   ├── contexts/
│   │   └── AuthContext.jsx
│   ├── layouts/
│   │   └── DashboardLayout.jsx
│   ├── pages/
│   │   ├── auth/
│   │   │   └── LoginPage.jsx
│   │   ├── dashboard/
│   │   │   └── DashboardPage.jsx
│   │   ├── super-admin/
│   │   │   ├── SuperAdminDashboard.jsx
│   │   │   └── HospitalsPage.jsx
│   │   ├── NotFoundPage.jsx
│   │   └── ComingSoonPage.jsx
│   ├── App.jsx
│   ├── main.jsx
│   └── index.css
├── index.html
├── vite.config.js
├── tailwind.config.js
└── package.json
```

---

## 3. Database Schema Overview — All 20 Mongoose Models

| # | Model | Phase | Description |
|---|-------|-------|-------------|
| 1 | **User** | 1 | System users with roles, password hashing, account locking |
| 2 | **Hospital** | 1 | Multi-tenant hospital entity with subscription, settings |
| 3 | **Role** | 1 | Custom role definitions per hospital |
| 4 | **AuditLog** | 1 | Immutable log of all user actions |
| 5 | **Patient** | 2 | Patient demographics, ID generation, emergency contacts |
| 6 | **Doctor** | 2 | Doctor profile linked to User, department, availability |
| 7 | **Department** | 2 | Hospital departments (OPD, Cardiology, etc.) |
| 8 | **Appointment** | 3 | Patient-doctor appointment booking with slots |
| 9 | **MedicalTest** | 3 | Lab test catalog with pricing |
| 10 | **TestBooking** | 3 | Patient test booking and results |
| 11 | **Admission** | 4 | IPD admission linked to patient & bed |
| 12 | **Bed** | 4 | Bed inventory with ward, type, status |
| 13 | **Revisit** | 4 | Revisit tracking with free-visit policy |
| 14 | **Discharge** | 4 | Discharge summary with doctor approval |
| 15 | **Payment** | 5 | Payment records with Razorpay integration |
| 16 | **Invoice** | 5 | Itemized invoices with tax/discount |
| 17 | **Notification** | 6 | SMS, WhatsApp, email, in-app notifications |
| 18 | **Medicine** | 7 | Pharmacy medicine catalog with stock |
| 19 | **StockMovement** | 7 | Medicine stock in/out/adjustment tracking |
| 20 | **Theme** | 8 | Per-hospital UI theme customization |

---

## 4. API Endpoint Plan

### Auth (`/api/v1/auth`)
| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| POST | `/login` | Public | Login with email/password, returns JWT cookie |
| POST | `/logout` | Protected | Clear auth cookie |
| GET | `/me` | Protected | Get current user profile |
| PUT | `/change-password` | Protected | Change own password |

### Hospitals (`/api/v1/hospitals`)
| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| GET | `/` | HospitalAdmin+ | List hospitals (paginated) |
| POST | `/` | SuperAdmin | Create hospital + admin user |
| GET | `/:id` | HospitalAdmin+ | Get single hospital |
| PUT | `/:id` | HospitalAdmin+ | Update hospital |
| PATCH | `/:id/toggle-status` | SuperAdmin | Activate/deactivate hospital |

### Users (`/api/v1/users`)
| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| GET | `/` | HospitalAdmin+ | List users (paginated, filtered) |
| POST | `/` | HospitalAdmin+ | Create staff user |
| GET | `/:id` | HospitalAdmin+ | Get single user |
| PUT | `/:id` | HospitalAdmin+ | Update user |
| PATCH | `/:id/toggle-status` | HospitalAdmin+ | Activate/deactivate user |
| POST | `/:id/reset-password` | HospitalAdmin+ | Admin password reset |

### Dashboard (`/api/v1/dashboard`)
| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| GET | `/stats` | Protected | Role-aware dashboard statistics |

### Implemented Phase 2 Routes
- `/api/v1/patients` — Patient profile CRUD, search, filters, pagination and status
- `/api/v1/doctors` — Doctor directory CRUD, department validation, search and status
- `/api/v1/departments` — Per-hospital defaults, CRUD, doctor counts and status
- `/api/v1/users` — Staff directory, role/permission assignment, search and status

### Planned Phase 3+ Routes
- `/api/v1/appointments` — Appointment booking
- `/api/v1/tests` — Lab test catalog & bookings
- `/api/v1/admissions` — IPD admissions
- `/api/v1/beds` — Bed management
- `/api/v1/payments` — Payment processing
- `/api/v1/invoices` — Invoice generation
- `/api/v1/pharmacy` — Medicine & stock
- `/api/v1/notifications` — Notification dispatch
- `/api/v1/reports` — Analytics & export
- `/api/v1/themes` — Theme customization

---

## 5. Authentication Flow (JWT + Secure Cookies)

```
Client                     Server
  |                           |
  |-- POST /auth/login ------->|
  |   { email, password }      |
  |                            |-- Find user by email
  |                            |-- Verify password (bcrypt.compare)
  |                            |-- Check account lock (5 failed attempts = 30min lock)
  |                            |-- Check isActive & hospital.isActive
  |                            |-- generateToken(userId) → JWT (1d default expiry)
  |                            |-- setTokenCookie(res, token) → HttpOnly Cookie
  |<-- 200 { user } + cookie ----|
  |                            |
  |-- GET /auth/me ----------->|
  |   Cookie: hms_token=...    |
  |                            |-- protect middleware:
  |                            |   1. Extract token from HttpOnly cookie
  |                            |   2. jwt.verify(token, JWT_SECRET)
  |                            |   3. User.findById(decoded.id)
  |                            |   4. Check isActive & hospital.isActive
  |                            |   5. Attach user to req.user
  |<-- 200 { user } ----------|
  |                            |
  |-- POST /auth/logout ------>|
  |                            |-- clearTokenCookie (expires=0)
  |<-- 200 Logged out ---------|
```

**Cookie Settings:**
- `httpOnly: true` — no JS access (XSS protection)
- `secure: true` in production (HTTPS only)
- `sameSite: strict` (CSRF protection)
- `maxAge: 7 days`
- Cookie name: `hms_token`

---

## 6. RBAC Design

### Roles
| Role | Scope | Description |
|------|-------|-------------|
| `super_admin` | Global | Full system access, manages hospitals |
| `hospital_admin` | Hospital | Full hospital access, manages staff |
| `doctor` | Hospital | View patients, manage own appointments |
| `receptionist` | Hospital | Register patients, book appointments |
| `accountant` | Hospital | Manage payments and invoices |
| `lab_staff` | Hospital | Process lab tests and results |
| `pharmacist` | Hospital | Manage prescriptions and dispensing |
| `ward_manager` | Hospital | Manage admissions and beds |
| `inventory_manager` | Hospital | Manage medicine stock |
| `hr_manager` | Hospital | Manage staff records |

### Permission System
Permissions follow `module:action` format, e.g., `patients:view`, `appointments:create`.

| Module | Actions |
|--------|---------|
| patients | view, create, edit, delete |
| doctors | view, create, edit, delete |
| appointments | view, create, edit, delete |
| tests | view, create, edit, delete |
| admissions | view, create, edit, delete |
| pharmacy | view, create, edit, delete |
| accounts | view, create, edit, delete |
| staff | view, create, edit, delete |
| reports | view, export |
| settings | view, edit |

**Super Admin & Hospital Admin** receive `['*']` wildcard — all permissions.

### Middleware Chain
```
Request → protect() → authorize(roles) or checkPermission(module, action) → Controller
```

Custom permissions per user override role defaults (`user.customPermissions[]`).

---

## 7. Phase 1 Scope Definition

### ✅ Included in Phase 1
- **Backend infrastructure**: Express server, MongoDB connection, error handling, rate limiting, security headers
- **Authentication system**: Login, logout, JWT cookie auth, account locking, password change
- **Multi-tenant hospital management**: Create/list/update hospitals, activate/deactivate
- **User management**: Create/list/update staff users, role assignment, admin password reset
- **RBAC system**: Role-based middleware, permission checking, custom permissions per user
- **Dashboard API**: Role-aware statistics endpoint
- **All 20 Mongoose model stubs**: Schemas defined (Phase 2+ models are stubs with minimal fields)
- **Seed script**: Creates SuperAdmin + City General Hospital + Hospital Admin
- **Frontend foundation**: React+Vite+Tailwind setup, login page, dashboard layout, protected routes, auth context, axios instance
- **Core frontend pages**: Login, SuperAdmin dashboard, Hospitals management page, Hospital admin dashboard

### 🔜 Deferred to Phase 3+
- **Phase 3**: Appointment booking, Lab test management
- **Phase 4**: IPD admissions, Bed management, Discharge, Revisit tracking
- **Phase 5**: Payment gateway (Razorpay), Invoice generation
- **Phase 6**: SMS/WhatsApp notifications, Cron jobs
- **Phase 7**: Pharmacy, Medicine inventory, Stock management
- **Phase 8**: Theme engine, Custom branding per hospital
- **Phase 9**: Advanced reports, Analytics, Data export

### Test Credentials (after seeding)
| Role | Email | Password |
|------|-------|----------|
| Super Admin | superadmin@hms.com | SuperAdmin@123 |
| Hospital Admin | admin@cityhospital.com | HospitalAdmin@123 |

---

## Phase 1 implementation status (current workspace)

The implementation lives in `frontend/` and `backend/` and uses the stack above. The frontend now has a responsive sign-in screen, cookie-backed session restoration, role-aware dashboard, Super Admin hospital list/create/activate controls, audit activity, and empty states for domain data that is not part of Phase 1. The API provides login/logout/current-user/password-change, dashboard stats, hospital provisioning and status management, and tenant-scoped user management. Login is rate limited and locks repeated failures; passwords are bcrypt hashed; auth is stored in HttpOnly cookies. `.env` values are not committed; configure the API from `backend/.env.example`.

The modules for patients, doctors, appointments, tests, beds, payments, pharmacy, and notifications remain future phase work. Their dashboard data is returned as `null` or empty lists until the corresponding domain collections and workflows exist. Do not present these metrics as live values. The Phase 1 API tests are in `backend/test/` and use Node's built-in test runner.

## Phase 2 implementation status

Phase 2 adds Mongoose models for `Patient`, `Doctor`, `Department`, and atomic `Sequence` records. Patient and doctor IDs use a year-scoped counter updated with `findOneAndUpdate($inc)` and global unique indexes; ID creation does not depend on document counts. Department defaults are upserted per hospital. All Phase 2 controllers scope hospital-admin queries from `req.user.hospital`; Super Admin requests select a hospital when writing. Doctor creation checks that its department belongs to the same active hospital. Staff endpoints expose profile reads, editable contact/role/permission fields, search, pagination and status management while excluding privileged roles from staff assignment.

Phase 2 routes are mounted under `/api/v1/patients`, `/api/v1/doctors`, `/api/v1/departments`, and `/api/v1/users`. CRUD-style updates and activation changes emit audit records without copying patient demographics into audit metadata. `backend/test/phase2.test.js` runs the APIs against MongoDB and cleans up its synthetic hospital data after each run (the global sequence counters remain monotonic by design).

# Phase 3 additions

## Public patient portal

Hospitals receive a 144-bit random `publicSlug`; its unique sparse index keeps existing rows migratable. The active hospital's QR endpoint returns only the portal URL and branding fields. Public routes resolve the slug to an active hospital and expose allowlisted hospital, department and doctor fields. MongoDB IDs and patient fields are omitted from public directory responses.

Public patient verification is rate limited and requires Patient ID, mobile and date of birth or age. It issues a 20-minute JWT with issuer `careflow-hms` and audience `hms-patient-portal`; the portal middleware checks the patient, hospital and active slug on each protected request. The normal staff cookie authentication is unchanged.

## Appointments

`Appointment` records retain hospital, patient, doctor, department, date, slot, token, appointment ID and status. A partial unique compound index on `(hospital, doctor, appointmentDate, slotStart)` applies while `slotReserved` is true. A concurrent insert collision returns HTTP 409. Token counters are atomic per hospital, doctor and visit date. Cancellation atomically changes status and releases the slot. Patient cancellations enforce the hospital's configured cutoff.

Staff APIs always apply tenant scope. Doctor role requests additionally apply the linked active Doctor profile; management mutations are filtered by that profile as well as the current hospital. Admin lists populate only the identifying fields required for appointment operations.

## Routes

- `GET /api/v1/hospitals/:id/qr`
- `GET /api/v1/public/hospitals/:slug`
- `GET /api/v1/public/hospitals/:slug/departments`
- `GET /api/v1/public/hospitals/:slug/doctors` and `/doctors/:doctorId/slots`
- `POST /api/v1/public/hospitals/:slug/patients` and `/patient-access`
- `POST /api/v1/public/hospitals/:slug/appointments`
- `POST /api/v1/public/hospitals/:slug/appointments/:appointmentId/cancel`
- `GET /api/v1/appointments`, `GET /:appointmentId`, `PATCH /:appointmentId/status`

Phase 3 deliberately leaves tests, admission, revisit, discharge and medical records as upcoming portal cards.

## Phase 5: payments and accounting

The central `Payment` record stores hospital, patient, service type/reference, gateway identifiers, integer-paise amount, state and a status timeline. Captured payment, service status update and immutable ledger entry are written in one transaction with idempotency guards; an invoice snapshot is generated idempotently after capture. Refunds have separate request/history records; gateway acceptance leaves a refund in `processing`, and only a verified processed event posts the ledger debit and updates the original payment's refunded balance. Webhooks are mounted before JSON parsing so HMAC verification uses the exact raw body. Event IDs are unique and stale failure events cannot downgrade captured/refunded payments.

Capture and refund completion use MongoDB transactions and therefore require a replica set or mongos. Razorpay is restricted to Test Mode (`RAZORPAY_MODE=test` and a key beginning `rzp_test_`). Secrets remain in backend environment variables. Hospital payment settings, admission advance policy and admission charge estimates are stored per hospital; no advance is payable until both estimate and policy are configured. The account APIs enforce the existing `accounts:*` permissions and tenant filter.

Receipts retain payment-time hospital, patient and service snapshots and use a unique hospital/financial-year invoice number. GST and tax are not applied without an explicitly configured policy. PDF receipts currently use text and hospital contact branding; logo image embedding is not included. Gateway calls are mocked in Phase 5 integration tests.
# Phase 8 workspace customization and operations notes

Current implementation uses shared React pages with a preset registry under `frontend/src/customization/`. A validated theme/layout ID maps to CSS variables and known CSS layout classes; customization data is JSON preferences only. Browser storage scopes hospital-admin preferences by hospital ID and Super Admin preferences to the platform. This local scope does not provide server persistence or platform governance.

The application is deployed as a Vite frontend and Express API. The API health route is currently a liveness check. Payment and notification defaults remain test/mock. See the Phase 8 deployment, testing, backup, security, and production readiness guides linked from README for verified constraints.
