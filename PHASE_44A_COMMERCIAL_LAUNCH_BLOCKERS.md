# PHASE 44A — Commercial Launch Blockers

| Item / Blocker | Affected Module(s) | Severity | Required Corrective Action | Responsible Party | Launch Scope Impact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Razorpay Live Mode & Merchant KYC** | Accounts, Billing, Patient Portal | High (External) | Complete Razorpay live merchant KYC, configure live webhook secret, and switch from Test Mode (`RAZORPAY_KEY_ID` live). | Business / Finance Operator | **Blocks live online payments** |
| **External Object Storage (S3/R2) & Unattended Scheduler** | Backup/DR, Radiology Medical Assets | High (Infrastructure) | Provision private S3/Cloudflare R2 bucket, set `BACKUP_ENCRYPTION_KEY`, verify cloud restore drill, and enable `BackupSchedule`. | DevOps / Infrastructure | **Blocks unattended cloud DR & persistent medical image storage** |
| **Always-On Production Compute & Atlas Production Cluster** | Platform Runtime, Background Workers | High (Infrastructure) | Upgrade from Render Free Tier (15m sleep) to always-on compute and dedicated `careflow_hms_prod` Atlas cluster. | DevOps / Operator | **Blocks commercial SLA & background worker uptime** |
| **Blood Bank Licensing & Clinical Acceptance** | Blood Bank & Transfusion | Critical (Regulatory) | Obtain valid Blood Centre license, complete clinical SOP validation, and explicitly enable `clinicalActivationEnabled`. | Hospital Medical Director / Regulatory | **Module-only** (safely disabled by default) |
| **Meta WhatsApp Business Verification** | WhatsApp Notifications | Medium (External) | Complete Meta Business verification and Utility template approval. | Business Operator | **Optional** (Resend email active) |
| **Clinical & Financial SOP Sign-Off** | OPD/IPD, Emergency, OT, Lab, Insurance | Medium (Governance) | Hospital clinical/finance sign-off on consent forms, WHO surgical checklist, and manual insurance workflows. | Hospital Administration | **Hospital onboarding gate** |

