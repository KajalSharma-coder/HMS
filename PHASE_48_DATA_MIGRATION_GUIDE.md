# Phase 48 — Client Data Import, Export & Migration Guide

---

## 1. Existing Export Capabilities (Verified in Code)
Careflow HMS provides **tenant-scoped logical Data Exports** (`GET /api/v1/backup/exports`, `POST /api/v1/backup/exports`) in **`csv`**, **`xlsx`**, **`pdf`**, and **`json`** formats (`EXPORT_MAX_RECORDS = 5000` per job):
- Dataset-specific RBAC (`patients:export`, `appointments:export`, `admissions:export`, `tests:export`, `accounts:export`).
- Spreadsheet formula injection protection (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized in `backupCrypto.js`).
- Secret exclusion and short-lived download tokens.

---

## 2. Current Data Import Capability & Limitations (Honest Assessment)
- **No Automated Bulk CSV/XLSX Import Endpoint Exists:** Careflow HMS does **not** currently expose a self-service bulk CSV/XLSX upload API for master data or historical records.
- **Recommended Onboarding Entry Method:** Master data (departments, doctors, staff, wards/beds, lab catalog, radiology services, medicines, inventory items) must be entered through the validated Admin UI forms or REST APIs so that schema validation, sequence IDs, unique indexes, and tenant scoping are enforced automatically.
- **Data Types That Must NOT Be Imported Directly:**
  - Historical `LedgerEntry`, `Payment`, `Invoice`, `Refund`, or `InsuranceSettlement` records (risk of breaking integer-paise accounting invariants and partial unique indexes).
  - Unvalidated legacy patient clinical histories or lab/radiology blobs without checksum/object-key registration.

---

## 3. Reusable CSV Preparation Templates (For Structured Master Data Review)
Before entering master data into the Admin UI, collect client data in standardized spreadsheets with these required columns:

- **Departments (`departments.csv`):** `name,code,description,isActive`
- **Doctors (`doctors.csv`):** `fullName,email,mobile,departmentCode,qualification,specialization,experienceYears,consultationFeeInr,slotMinutes`
- **Staff (`staff.csv`):** `name,email,role,departmentCode,employmentStatus`
- **Wards & Beds (`beds.csv`):** `categoryKey,categoryLabel,dailyChargeInr,roomNumber,bedNumber`
- **Lab Test Catalog (`lab_catalog.csv`):** `testCode,testName,category,feeInr,turnaroundHours,sampleType`
- **Pharmacy Medicines (`medicines.csv`):** `medicineCode,genericName,brandName,form,strength,batchNumber,expiryDateYYYYMMDD,quantity,mrpInr`

**Validation Rules Before Entry:** Check for duplicate codes/emails, valid ISO dates (`YYYY-MM-DD`), non-negative INR amounts, and valid role names (`doctor`, `receptionist`, `accountant`, `lab_staff`, `pharmacist`, `ward_manager`, `inventory_manager`, `hr_manager`, `nursing_staff`).

