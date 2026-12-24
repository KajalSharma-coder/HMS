# Careflow HMS — Commercial Plan Catalog (DIGISKY IT)

All commercial amounts are stored in integer paise (`100 paise = ₹1`). Prices below are **before 18% GST** unless marked **incl. GST**.

---

## 1. Recurring Subscription Plans

| Plan | Code | Recommended | Monthly | Quarterly (3 Months) | Yearly | One-Time Setup Fee |
|---|---|---|---:|---:|---:|---:|
| **Basic** | `BASIC` | No | ₹3,000 | ₹7,000 | ₹15,000 | ₹20,000 |
| **Pro** | `PRO` | **Yes** | ₹5,000 | ₹11,000 | ₹30,000 | ₹20,000 |
| **Premium** | `PREMIUM` | No | ₹7,000 | ₹15,000 | ₹40,000 | ₹20,000 |

### First Purchase Totals (Initial Onboarding Only — Includes ₹20,000 Setup Fee + 18% GST)
| Plan | Monthly (₹) | Quarterly (₹) | Yearly (₹) |
|---|---:|---:|---:|
| **Basic** | **₹27,140** | **₹31,860** | **₹41,300** |
| **Pro** | **₹29,500** | **₹36,580** | **₹59,000** |
| **Premium** | **₹31,860** | **₹41,300** | **₹70,800** |

### Renewal Totals (Recurring Cycles — No Setup Fee, Includes 18% GST)
| Plan | Monthly (₹) | Quarterly (₹) | Yearly (₹) |
|---|---:|---:|---:|
| **Basic** | **₹3,540** | **₹8,260** | **₹17,700** |
| **Pro** | **₹5,900** | **₹12,980** | **₹35,400** |
| **Premium** | **₹8,260** | **₹17,700** | **₹47,200** |

---

## 2. Standard Lifetime Software License (`LIFETIME`)
- **Software Price:** ₹150,000 (`15000000` paise)
- **Additional Setup Fee:** ₹0
- **GST (18%):** ₹27,000 (`2700000` paise)
- **Total Payable:** **₹177,000** (`17700000` paise)
- **Scope:** Perpetual software license, all existing HMS modules, no recurring software subscription, no AutoPay mandate, excluded from MRR/ARR. AMC, Cloud Hosting, and Support remain independently configurable via `SaasServiceAgreement`.

---

## 3. Plan-Wise Module Entitlements
- **Basic (`BASIC`):** `dashboard`, `patients`, `appointments`, `accounts`
- **Pro (`PRO`):** `dashboard`, `patients`, `appointments`, `doctors`, `staff`, `my_workspace`, `accounts`
- **Premium (`PREMIUM`) & Lifetime (`LIFETIME`):** All existing HMS modules (`dashboard`, `patients`, `appointments`, `doctors`, `staff`, `my_workspace`, `accounts`, `tests`, `radiology`, `admissions`, `discharges`, `revisits`, `nursing`, `pharmacy`, `inventory`, `reports`, `hr`, `ot`, `insurance`, `emergency`, `blood_bank`, `notifications`, `audit`, `exports`), subject to role permissions, integration config, and Blood Bank clinical activation gate.
- **Safety Guarantees:** Emergency care (`/api/v1/emergency`), authorized `GET` historical record reads, and permitted data exports (`/api/v1/backup/exports`) are **never** blocked by plan entitlements or subscription expiry.

