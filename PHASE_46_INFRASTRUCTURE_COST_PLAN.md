# Phase 46 — Infrastructure Cost & Capacity Planning

> **Pricing Disclaimer:** Exact provider unit prices vary by region, currency, and plan changes over time and are **not** invented here. All vendor pricing must be confirmed directly on the provider billing console before provisioning.

---

## 1. Fixed Platform Costs vs. Variable Hospital Usage Costs

### Fixed DIGISKY Platform Baseline
- **Web/API Compute:** Always-on Node.js container (e.g., Render Standard or equivalent, `>= 2 GB RAM` recommended for PDF generation + concurrent API traffic).
- **MongoDB Atlas Cluster:** Dedicated M10+ replica set (required for production SLA, automated snapshots, VPC/IP allowlisting, and transactions).
- **External Cron Runner:** GitHub Actions scheduled workflow / Cloudflare Worker Cron (for `scheduler/run` and `backup/schedule/run`).
- **Domain & TLS:** Annual domain renewal + automated TLS certificates.

### Variable Hospital-Scoped Usage Costs
- **Medical File Storage (S3 / R2):** `5 GiB` default quota per hospital (`FILE_STORAGE_HOSPITAL_QUOTA_BYTES`), scaling with radiology/lab PDFs & scans. (Cloudflare R2 avoids per-GB egress fees on downloads.)
- **Encrypted Off-Site Backups:** Scales with compressed MongoDB dump size × retention days.
- **Transactional Email (Resend):** Scales with OTPs, appointment confirmations, lab/radiology alerts, and invoices.
- **WhatsApp Cloud API (Meta):** Conversation-based Meta charges per hospital WABA (each hospital uses its own WABA when enabled).
- **Payment Gateway (Razorpay):** Per-transaction TDR % settled directly to hospital merchant (patient payments) or DIGISKY (SaaS billing).

---

## 2. Capacity Tiers

| Tier | Target Scale | Compute | Database | Storage / Backup |
|---|---|---|---|---|
| **Tier 1: Initial Single-Hospital** | 1 hospital, ~50–150 daily OPD/IPD visits | 1× Node instance (2 GB RAM) | Atlas M10 (Replica Set) | 50 GB R2/S3 + 30-day backup retention |
| **Tier 2: Small Multi-Hospital** | 5–15 hospitals, ~1,000 daily visits | 2× Node instances (load-balanced, stateless) | Atlas M10/M20 | 250 GB R2/S3 + 30/90-day retention |
| **Tier 3: Growing Multi-Tenant SaaS** | 25+ hospitals, high concurrent lab/radiology/billing | 2–4× Node instances + autoscaling | Atlas M30+ (dedicated IOPS) | 1 TB+ R2/S3 + lifecycle tiering + cross-region backup copy |

