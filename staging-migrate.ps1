# Careflow HMS - Controlled Staging Database Index Migration (Windows PowerShell)
# Target: strictly careflow_hms_staging
# Prerequisite: $stagingUri is already set in the current PowerShell session.
# Guarantees: NO --sync, NO data/asset deletions, NO .env edits, restores env in finally.

param(
  [string]$BackupPath = $env:CAREFLOW_STAGING_BACKUP_PATH,
  [string]$ExpectedSha256 = $env:CAREFLOW_STAGING_BACKUP_SHA256,
  [string]$RestoreDbName = $env:CAREFLOW_STAGING_RESTORE_DB
)

$ErrorActionPreference = 'Stop'

# 1. Locate the HMS repository
$repoCandidates = @(
  (Get-Location).Path,
  $PSScriptRoot
) | Where-Object { $_ }
$repoRoot = $repoCandidates | Where-Object {
  (Test-Path (Join-Path $_ 'backend\src\config\db.js')) -and
  (Test-Path (Join-Path $_ 'backend\src\scripts\migrateLabSlotIndex41d.js')) -and
  (Test-Path (Join-Path $_ 'backend\src\scripts\migrateLedgerIndex41c.js')) -and
  (Test-Path (Join-Path $_ 'backend\src\scripts\syncIndexes.js'))
} | Select-Object -First 1

if (-not $repoRoot) {
  throw 'Could not locate the HMS repository. cd into the repo root and re-run.'
}

# 2. Validate $stagingUri exists and strictly targets careflow_hms_staging (never print URI)
if ([string]::IsNullOrWhiteSpace($stagingUri)) {
  throw '$stagingUri is empty or not set in this PowerShell session.'
}
if ($stagingUri -notmatch '^mongodb(\+srv)?://') {
  throw '$stagingUri is not a valid mongodb:// or mongodb+srv:// connection string.'
}
if ($stagingUri -match '/(careflow_hms_dev|careflow_hms_test|careflow_hms_phase7_test|production)(\?|$)') {
  throw 'ABORTED: $stagingUri appears to target a non-staging database.'
}
if ($stagingUri -notmatch '/careflow_hms_staging(\?|$)') {
  throw 'ABORTED: $stagingUri does not explicitly target database /careflow_hms_staging.'
}

# 3. Require explicit operator confirmation before any cloud index change
Write-Host '======================================================================' -ForegroundColor Yellow
Write-Host ' CAREFLOW HMS STAGING INDEX MIGRATION - TARGET: careflow_hms_staging' -ForegroundColor Yellow
Write-Host ' Actions: (1) migrateLabSlotIndex41d.js --apply --allow-cloud' -ForegroundColor Yellow
Write-Host '          (2) migrateLedgerIndex41c.js --apply --allow-cloud' -ForegroundColor Yellow
Write-Host '          (3) npm run db:ensure-indexes (createIndexes ONLY; NO --sync)' -ForegroundColor Yellow
Write-Host ' No patient, financial, or BrandingAsset documents will be deleted.' -ForegroundColor Yellow
Write-Host '======================================================================' -ForegroundColor Yellow

if ([string]::IsNullOrWhiteSpace($BackupPath) -or [string]::IsNullOrWhiteSpace($ExpectedSha256) -or [string]::IsNullOrWhiteSpace($RestoreDbName)) {
  throw 'ABORTED: Provide -BackupPath, -ExpectedSha256, and -RestoreDbName (or matching CAREFLOW_STAGING_* env vars).'
}
$expectedNorm = $ExpectedSha256.Trim().ToUpperInvariant()

if (-not (Test-Path $BackupPath)) {
  throw "ABORTED: Backup archive not found at $BackupPath"
}
$actualSha256 = (Get-FileHash -Path $BackupPath -Algorithm SHA256).Hash.ToUpperInvariant()
if ($actualSha256 -ne $expectedNorm) {
  throw "ABORTED: Backup SHA256 mismatch. Expected $expectedNorm, got $actualSha256"
}
Write-Host "Verified backup archive SHA256: $actualSha256" -ForegroundColor Green

$confirmBackup = Read-Host "Confirm backup & local restore ($RestoreDbName) collection/document counts are verified. Type YES"
if ($confirmBackup -cne 'YES') {
  throw 'ABORTED: Backup/restore confirmation was not YES.'
}

$confirmPaused = Read-Host 'Confirm staging writes and background workers are paused. Type PAUSED'
if ($confirmPaused -cne 'PAUSED') {
  throw 'ABORTED: Staging pause confirmation was not PAUSED.'
}

# 4. Save previous environment variables for guaranteed restoration
$envKeys = @('HMS_ATLAS_URI', 'MONGODB_URI', 'HMS_TEST_MONGODB_URI', 'HMS_DEPLOY_ENV', 'NODE_ENV')
$savedEnv = @{}
foreach ($k in $envKeys) {
  $savedEnv[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
}

$originalLocation = Get-Location
try {
  Set-Location $repoRoot

  # Match resolveMongoUri() precedence in backend/src/config/db.js
  $env:HMS_ATLAS_URI        = $stagingUri
  $env:MONGODB_URI          = $stagingUri
  $env:HMS_TEST_MONGODB_URI = $null
  $env:HMS_DEPLOY_ENV       = 'staging'
  $env:NODE_ENV             = 'production'

  Write-Host "`n=== [1/4] Pre-migration verification, duplicates & obsolete lab index check (read-only) ===" -ForegroundColor Cyan
  $precheckJs = @'
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const { resolveMongoUri } = require('./backend/src/config/db');

function keySignature(keyObj) {
  return JSON.stringify(Object.entries(keyObj || {}));
}

async function runAggCount(db, colName, pipeline) {
  try {
    const res = await db.collection(colName).aggregate(pipeline).toArray();
    return { status: 'ok', count: res[0]?.count || 0 };
  } catch (err) {
    if (err && (err.code === 26 || err.codeName === 'NamespaceNotFound')) {
      return { status: 'collection_not_found', count: 0 };
    }
    throw err;
  }
}

(async () => {
  await mongoose.connect(resolveMongoUri(), {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false
  });
  const db = mongoose.connection.db;
  const dbName = mongoose.connection.name;
  if (dbName !== 'careflow_hms_staging') {
    throw new Error('ABORTED: Connected database is ' + dbName);
  }

  // Check duplicate conflicts immediately prior to migration
  const ledgerNonAdjDupes = await runAggCount(db, 'ledgerentries', [
    { $match: { entryType: { $in: ['payment_received', 'refund_issued', 'expense_recorded', 'pharmacy_sale'] } } },
    { $group: { _id: { referenceId: '$referenceId', entryType: '$entryType' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' }
  ]);
  const labSlotDupes = await runAggCount(db, 'testbookings', [
    { $match: { slotReserved: true } },
    {
      $group: {
        _id: {
          hospital: '$hospital',
          assignedLab: '$assignedLab',
          preferredDate: '$preferredDate',
          slotStart: '$slotStart',
          slotNumber: '$slotNumber'
        },
        count: { $sum: 1 }
      }
    },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' }
  ]);
  const openAttendanceDupes = await runAggCount(db, 'attendancerecords', [
    { $match: { $or: [{ checkOutAt: null }, { checkOutAt: { $exists: false } }] } },
    { $group: { _id: { hospital: '$hospital', employee: '$employee' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' }
  ]);

  // Detect obsolete unique lab slot indexes that block capacity-based multiple bookings
  let obsoleteLabIndexes = [];
  try {
    const tbIndexes = await db.collection('testbookings').indexes();
    obsoleteLabIndexes = tbIndexes.filter((idx) => {
      if (!idx.unique) return false;
      const keys = Object.keys(idx.key || {});
      const isSlotIndex = keys.includes('preferredDate') && keys.includes('slotStart');
      if (!isSlotIndex) return false;
      const hasSlotNumber = keys.includes('slotNumber');
      const hasPartialSlotReserved = idx.partialFilterExpression && idx.partialFilterExpression.slotReserved === true;
      return !hasSlotNumber || !hasPartialSlotReserved;
    }).map((idx) => ({
      name: idx.name,
      key: idx.key,
      partialFilterExpression: idx.partialFilterExpression || null
    }));
  } catch (err) {
    if (!(err && (err.code === 26 || err.codeName === 'NamespaceNotFound'))) {
      throw err;
    }
  }

  // Record document counts snapshot
  const docCounts = {};
  for (const col of ['hospitals', 'users', 'patients', 'appointments', 'ledgerentries', 'payments', 'testbookings', 'attendancerecords', 'brandingassets']) {
    try {
      docCounts[col] = await db.collection(col).countDocuments({});
    } catch (err) {
      if (err && (err.code === 26 || err.codeName === 'NamespaceNotFound')) docCounts[col] = 0;
      else throw err;
    }
  }

  console.log(JSON.stringify({
    connectedDatabase: dbName,
    docCounts,
    ledgerNonAdjDupes,
    labSlotDupes,
    openAttendanceDupes,
    obsoleteLabIndexes
  }, null, 2));

  if (ledgerNonAdjDupes.count > 0) throw new Error('ABORTED: Ledger non-adjustment duplicates found.');
  if (labSlotDupes.count > 0) throw new Error('ABORTED: Laboratory slot capacity duplicates found.');
  if (openAttendanceDupes.count > 0) throw new Error('ABORTED: Open attendance duplicates found.');
  if (obsoleteLabIndexes.length > 0) {
    console.log('INFO: Obsolete lab slot index(es) detected and will be safely replaced by migrateLabSlotIndex41d.js --apply --allow-cloud in step [2/5].');
  }

  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err?.message || 'Precheck failed');
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(1);
});
'@
  $precheckJs | node
  if ($LASTEXITCODE -ne 0) { throw 'Pre-migration check failed. No changes were applied.' }

  Write-Host "`n=== [2/5] Applying Laboratory slot capacity index migration ===" -ForegroundColor Cyan
  node backend/src/scripts/migrateLabSlotIndex41d.js --apply --allow-cloud
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'RECOVERY NOTE: Lab slot migration failed. Replacement index is created before obsolete index removal; verify index state before retrying.' -ForegroundColor Red
    throw 'Lab slot index migration failed.'
  }

  Write-Host "`n=== [3/5] Applying LedgerEntry partial unique index migration ===" -ForegroundColor Cyan
  node backend/src/scripts/migrateLedgerIndex41c.js --apply --allow-cloud
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'RECOVERY NOTE: LedgerEntry migration failed. Verify index state and backup before retrying.' -ForegroundColor Red
    throw 'LedgerEntry migration failed.'
  }

  Write-Host "`n=== [4/5] Creating remaining schema indexes (npm run db:ensure-indexes; NO --sync) ===" -ForegroundColor Cyan
  npm.cmd run db:ensure-indexes
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'RECOVERY NOTE: db:ensure-indexes failed after index migrations. Inspect the failing index error above; NO data was deleted.' -ForegroundColor Red
    throw 'db:ensure-indexes failed.'
  }

  Write-Host "`n=== [5/5] Post-migration schema vs. staging index verification (read-only) ===" -ForegroundColor Cyan
  $verifyJs = @'
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const { resolveMongoUri } = require('./backend/src/config/db');

const LedgerEntry = require('./backend/src/models/LedgerEntry');
const TestBooking = require('./backend/src/models/TestBooking');
const { AttendanceRecord } = require('./backend/src/models/HrOperations');
const AuditLog = require('./backend/src/models/AuditLog');
const Payment = require('./backend/src/models/Payment');
const Expense = require('./backend/src/models/Expense');
const Notification = require('./backend/src/models/Notification');
const Patient = require('./backend/src/models/Patient');
const { Prescription } = require('./backend/src/models/Operations');

const MODELS = [
  LedgerEntry,
  TestBooking,
  AttendanceRecord,
  AuditLog,
  Payment,
  Expense,
  Notification,
  Patient,
  Prescription
];

function stableJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableJson(value[k])).join(',') + '}';
}

function keySignature(keyObj) {
  return JSON.stringify(Object.entries(keyObj || {}));
}

function definitionsMatch(existing, expectedKey, expectedOpts) {
  if (keySignature(existing.key) !== keySignature(expectedKey)) return false;
  if (Boolean(existing.unique) !== Boolean(expectedOpts.unique)) return false;
  return stableJson(existing.partialFilterExpression || null) === stableJson(expectedOpts.partialFilterExpression || null);
}

(async () => {
  await mongoose.connect(resolveMongoUri(), {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false
  });
  const db = mongoose.connection.db;
  const dbName = mongoose.connection.name;
  if (dbName !== 'careflow_hms_staging') {
    throw new Error('ABORTED: Connected database is ' + dbName);
  }

  let totalMissing = 0;
  const summary = {};
  for (const model of MODELS) {
    const colName = model.collection.name;
    const expectedDefs = model.schema.indexes().map(([key, opts]) => ({ key, opts: opts || {} }));
    const existing = await db.collection(colName).indexes();
    const missing = expectedDefs.filter((exp) => !existing.some((ex) => definitionsMatch(ex, exp.key, exp.opts)));
    totalMissing += missing.length;
    summary[colName] = {
      existingCount: existing.length,
      expectedCount: expectedDefs.length,
      missingOrMismatchedCount: missing.length,
      missingOrMismatched: missing.map((m) => ({
        key: m.key,
        unique: Boolean(m.opts.unique),
        partialFilterExpression: m.opts.partialFilterExpression || null
      }))
    };
  }

  console.log(JSON.stringify({ connectedDatabase: dbName, totalMissingOrMismatched: totalMissing, summary }, null, 2));
  await mongoose.disconnect();
  if (totalMissing > 0) {
    process.exit(1);
  }
})().catch(async (err) => {
  console.error(err?.message || 'Post-migration verification failed');
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(1);
});
'@
  $verifyJs | node
  if ($LASTEXITCODE -ne 0) { throw 'Post-migration verification reported missing or mismatched indexes.' }

  Write-Host "`nSUCCESS: All staging indexes applied and verified on careflow_hms_staging." -ForegroundColor Green
  Write-Host 'Next: Resume staging workers/traffic and confirm /api/v1/health/ready returns 200 ready.' -ForegroundColor Green
  Write-Host 'Rollback (LedgerEntry only, if multipleAdjustmentsPerPayment === 0): node backend/src/scripts/migrateLedgerIndex41c.js --rollback --allow-cloud' -ForegroundColor DarkGray
}
finally {
  # 5. Always restore previous environment variables and directory
  foreach ($k in $envKeys) {
    [Environment]::SetEnvironmentVariable($k, $savedEnv[$k], 'Process')
  }
  Set-Location $originalLocation
  Write-Host 'Previous environment variables restored.' -ForegroundColor DarkGray
}

