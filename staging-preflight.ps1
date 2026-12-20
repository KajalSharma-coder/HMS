# Careflow HMS - Strictly Read-Only Staging Migration Preflight (Windows PowerShell)
# Prerequisite: $stagingUri is already set in the current PowerShell session.
# Guarantees: NO --apply, NO --sync, NO autoIndex/autoCreate, NO writes, NO .env edits.

$ErrorActionPreference = 'Stop'

# 1. Locate the HMS repository
$repoCandidates = @(
  (Get-Location).Path,
  $PSScriptRoot
) | Where-Object { $_ }
$repoRoot = $repoCandidates | Where-Object {
  (Test-Path (Join-Path $_ 'backend\src\config\db.js')) -and
  (Test-Path (Join-Path $_ 'backend\src\scripts\migrateLedgerIndex41c.js')) -and
  (Test-Path (Join-Path $_ 'backend\src\scripts\cleanupOrphanBrandingAssets.js'))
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

# 3. Save previous environment variables for guaranteed restoration
$envKeys = @('HMS_ATLAS_URI', 'MONGODB_URI', 'HMS_TEST_MONGODB_URI', 'HMS_DEPLOY_ENV', 'NODE_ENV')
$savedEnv = @{}
foreach ($k in $envKeys) {
  $savedEnv[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
}

$originalLocation = Get-Location
try {
  Set-Location $repoRoot

  # Match resolveMongoUri() precedence in backend/src/config/db.js:
  # HMS_ATLAS_URI takes precedence over MONGODB_URI in non-test runtime.
  # Setting both ensures dotenv (override: false) cannot fall back to .env dev URI.
  $env:HMS_ATLAS_URI        = $stagingUri
  $env:MONGODB_URI          = $stagingUri
  $env:HMS_TEST_MONGODB_URI = $null
  $env:HMS_DEPLOY_ENV       = 'staging'
  $env:NODE_ENV             = 'production'

  Write-Host '=== [1/4] Verifying resolved target DB (no credentials printed) ===' -ForegroundColor Cyan
  $verifyTargetJs = @'
require('dotenv').config({ quiet: true });
const { resolveMongoUri } = require('./backend/src/config/db');
const resolved = resolveMongoUri();
const m = String(resolved || '').match(/\/([a-zA-Z0-9_-]+)(\?|$)/);
const dbName = m ? m[1] : '(unspecified)';
if (dbName !== 'careflow_hms_staging') {
  console.error('ABORTED: resolveMongoUri() resolved to:', dbName);
  process.exit(1);
}
console.log(JSON.stringify({
  repoVerified: true,
  deployEnv: process.env.HMS_DEPLOY_ENV,
  nodeEnv: process.env.NODE_ENV,
  resolvedDatabase: dbName
}, null, 2));
'@
  $verifyTargetJs | node
  if ($LASTEXITCODE -ne 0) { throw 'Target database verification failed.' }

  Write-Host "`n=== [2/4] LedgerEntry & Lab slot index migration DRY-RUNs (read-only) ===" -ForegroundColor Cyan
  node backend/src/scripts/migrateLabSlotIndex41d.js --dry-run --allow-cloud
  if ($LASTEXITCODE -ne 0) { throw 'Lab slot index dry-run failed.' }
  node backend/src/scripts/migrateLedgerIndex41c.js --dry-run --allow-cloud
  if ($LASTEXITCODE -ne 0) { throw 'LedgerEntry dry-run failed.' }

  Write-Host "`n=== [3/4] Schema vs. staging index definition diff & duplicate checks (read-only) ===" -ForegroundColor Cyan
  $inspectJs = @'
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
  const exPartial = existing.partialFilterExpression || null;
  const expPartial = expectedOpts.partialFilterExpression || null;
  if (stableJson(exPartial) !== stableJson(expPartial)) return false;
  return true;
}

function formatNamespaceError(err) {
  if (err && (err.code === 26 || err.codeName === 'NamespaceNotFound')) {
    return { status: 'collection_not_found' };
  }
  return {
    status: 'inspection_error',
    code: err?.code ?? null,
    codeName: err?.codeName ?? null,
    message: String(err?.message || 'Unknown inspection error')
  };
}

async function runAggCount(db, colName, pipeline) {
  try {
    const res = await db.collection(colName).aggregate(pipeline).toArray();
    return { status: 'ok', count: res[0]?.count || 0 };
  } catch (err) {
    return formatNamespaceError(err);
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

  const indexReport = {};
  for (const model of MODELS) {
    const colName = model.collection.name;
    const expectedDefs = model.schema.indexes().map(([key, opts]) => ({
      key,
      opts: opts || {},
      unique: Boolean(opts?.unique),
      partialFilterExpression: opts?.partialFilterExpression || null
    }));

    try {
      const existing = await db.collection(colName).indexes();
      const missingOrMismatched = [];
      for (const exp of expectedDefs) {
        const exactMatch = existing.find((ex) => definitionsMatch(ex, exp.key, exp.opts));
        if (!exactMatch) {
          const sameKey = existing.find((ex) => keySignature(ex.key) === keySignature(exp.key));
          missingOrMismatched.push({
            expectedKey: exp.key,
            expectedUnique: exp.unique,
            expectedPartialFilter: exp.partialFilterExpression,
            existingConflict: sameKey ? {
              name: sameKey.name,
              unique: Boolean(sameKey.unique),
              partialFilterExpression: sameKey.partialFilterExpression || null
            } : null
          });
        }
      }
      indexReport[colName] = {
        status: 'ok',
        existingCount: existing.length,
        expectedSchemaIndexes: expectedDefs.length,
        missingOrMismatched
      };
    } catch (err) {
      indexReport[colName] = formatNamespaceError(err);
    }
  }

  const ledgerNonAdjDupes = await runAggCount(db, 'ledgerentries', [
    { $match: { entryType: { $in: ['payment_received', 'refund_issued', 'expense_recorded', 'pharmacy_sale'] } } },
    { $group: { _id: { referenceId: '$referenceId', entryType: '$entryType' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' }
  ]);

  const ledgerAdjMulti = await runAggCount(db, 'ledgerentries', [
    { $match: { entryType: 'adjustment' } },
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
    {
      $match: {
        $or: [
          { checkOutAt: null },
          { checkOutAt: { $exists: false } }
        ]
      }
    },
    { $group: { _id: { hospital: '$hospital', employee: '$employee' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' }
  ]);

  const activeBedsInInactiveRooms = await runAggCount(db, 'rooms', [
    { $match: { isActive: false } },
    { $lookup: { from: 'beds', localField: '_id', foreignField: 'room', as: 'beds' } },
    { $unwind: '$beds' },
    { $match: { 'beds.isActive': true } },
    { $count: 'count' }
  ]);

  console.log(JSON.stringify({
    connectedDatabase: dbName,
    autoIndex: false,
    autoCreate: false,
    indexReport,
    duplicateAndConsistencyChecks: {
      ledgerNonAdjustmentDuplicates: ledgerNonAdjDupes,
      ledgerMultipleAdjustmentsPerPayment: ledgerAdjMulti,
      labSlotCapacityDuplicates: labSlotDupes,
      openAttendanceDuplicates: openAttendanceDupes,
      activeBedsInInactiveRooms
    }
  }, null, 2));

  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err?.message || 'Inspection failed');
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(1);
});
'@
  $inspectJs | node
  if ($LASTEXITCODE -ne 0) { throw 'Index and consistency inspection failed.' }

  Write-Host "`n=== [4/4] BrandingAsset orphan DRY-RUN (read-only) ===" -ForegroundColor Cyan
  node backend/src/scripts/cleanupOrphanBrandingAssets.js
  if ($LASTEXITCODE -ne 0) { throw 'BrandingAsset orphan dry-run failed.' }

  Write-Host "`nPreflight complete (READ-ONLY). Zero cloud mutations were executed." -ForegroundColor Green
}
finally {
  # 4. Always restore previous environment variables and directory
  foreach ($k in $envKeys) {
    [Environment]::SetEnvironmentVariable($k, $savedEnv[$k], 'Process')
  }
  Set-Location $originalLocation
  Write-Host 'Previous environment variables restored.' -ForegroundColor DarkGray
}

