# Careflow HMS — Safe Commercial Plan Setup Guide

**Utility:** `backend/src/scripts/provisionCommercialPlans.js`  
**Behavior:** Idempotent, `DryRun` by default, strict staging DB guard (`careflow_hms_staging`), creates missing plans (`BASIC`, `PRO`, `PREMIUM`, `LIFETIME`) as **`draft`** without touching existing plans or subscriptions.

---

## 1. PowerShell Operator Commands (Staging)

In your PowerShell session where `$stagingUri` is set:

### Step 1: Read-Only Dry-Run (No Database Writes)
```powershell
$prevMongo = $env:MONGODB_URI; $prevAtlas = $env:HMS_ATLAS_URI
try {
  $env:MONGODB_URI = $stagingUri; $env:HMS_ATLAS_URI = $stagingUri
  node backend/src/scripts/provisionCommercialPlans.js
} finally {
  $env:MONGODB_URI = $prevMongo; $env:HMS_ATLAS_URI = $prevAtlas
}
```

### Step 2: Explicit Apply (Creates Missing Plans as Drafts)
```powershell
$prevMongo = $env:MONGODB_URI; $prevAtlas = $env:HMS_ATLAS_URI
try {
  $env:MONGODB_URI = $stagingUri; $env:HMS_ATLAS_URI = $stagingUri
  node backend/src/scripts/provisionCommercialPlans.js --apply --allow-cloud
} finally {
  $env:MONGODB_URI = $prevMongo; $env:HMS_ATLAS_URI = $prevAtlas
}
```

### Step 3: Super Admin Publication
1. Log in as Super Admin → **Subscriptions & Billing → Plans & Assignment**.
2. Review `BASIC`, `PRO`, `PREMIUM`, and `LIFETIME` drafts.
3. Click **Edit** and set Publication Status to **Published** when ready to display on the public pricing page.

---

## 2. Database Index Requirements
No new schema indexes were added in this phase; all `SubscriptionPlan` and `HospitalSubscription` indexes are already covered by `.\staging-module-indexes.ps1 -Module saas_billing` and `.\prod-index-migrate.ps1`.

