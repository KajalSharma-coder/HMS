# Phase 48 — Initial Hospital Configuration Checklist

All settings below are strictly **tenant-scoped** (`hospital: <hospitalId>`).

---

## 1. Identity, Branding & Access Control
- [ ] Hospital legal name, display name, code, slug, contact email, phone, address, and timezone (`Asia/Kolkata`).
- [ ] Branding assets uploaded via `BrandingPage` (PNG/JPEG <= 2 MB, primary/secondary colors, welcome message).
- [ ] Primary Hospital Admin temporary password rotated on first login.
- [ ] Role permissions verified under **Roles & Permissions** (`RoleManagementPage`).

## 2. Clinical & Departmental Master Setup
- [ ] **Departments & Specialties:** Active clinical departments created (`Departments`).
- [ ] **Doctors:** Doctor profiles linked to staff user accounts (`DoctorsPage`), consultation fees, slot duration, and conditional clinical access (Emergency / OT / Blood Bank where authorized).
- [ ] **Staff Accounts:** Role-scoped staff created (`receptionist`, `nursing_staff`, `lab_staff`, `pharmacist`, `accountant`, `ward_manager`, `inventory_manager`, `hr_manager`).
- [ ] **Wards, Rooms & Beds:** Room categories, daily charges, rooms, and active beds configured (`IpdPage`).
- [ ] **Laboratory Catalog & Capacity:** Lab tests, reference ranges, fees, and `labSlotCapacity` configured (`LaboratoryPage`).
- [ ] **Radiology Services & Equipment:** Modalities, service tariffs, and equipment registered (`RadiologyPage`).
- [ ] **Emergency & OT:** Emergency triage bays and Operation Theatres / surgical procedures configured (`EmergencyPage`, `OperationTheatrePage`).
- [ ] **Blood Bank Gate:** Remains disabled until formal hospital clinical, legal, and licensing acceptance (`BLOODBANK_ENFORCE_CLINICAL_GATE`).

## 3. Financial, Inventory, HR & External Integrations
- [ ] **Pharmacy & General Inventory:** Suppliers, warehouses, medicines (batches/expiry/MRP), and consumables configured (`PharmacyPage`, `InventoryPage`).
- [ ] **Insurance & TPA:** Approved insurers, TPAs, and tariff mappings configured (`InsurancePage`).
- [ ] **Payment Methods & Razorpay:** Accepted modes (Cash, UPI, Card, Netbanking, Bank Transfer, Cheque, Insurance, Wallet, Razorpay) and per-hospital Razorpay `Test Mode` / `Live Mode` settings configured (`PaymentSettingsPage`).
- [ ] **Notifications & WhatsApp:** Email/WhatsApp categories enabled, patient consent policy verified, and hospital-specific WhatsApp Business Account connected & verified (`NotificationManagement`).
- [ ] **HR & Duty Roster:** Shifts, duty rosters, and leave policies configured (`HrOperationsPage`).

