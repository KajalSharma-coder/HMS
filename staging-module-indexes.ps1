<#
.SYNOPSIS
  Reusable, safe staging index migration utility for Careflow HMS modules.
  Supports DryRun (default, read-only) and Apply (creates missing schema indexes only).
  Never uses --sync, never drops unrelated indexes, never modifies documents, never prints credentials.

.EXAMPLE
  .\staging-module-indexes.ps1 -Module radiology -Mode DryRun
  .\staging-module-indexes.ps1 -Module radiology -Mode Apply
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('radiology', 'emergency', 'ot', 'bloodbank', 'insurance', 'backup', 'payments', 'payment_gateway', 'whatsapp', 'storage', 'saas_billing', 'saas_commercial', 'scheduler', 'patient_bills')]
  [string]$Module,

  [ValidateSet('DryRun', 'Apply')]
  [string]$Mode = 'DryRun',

  [string]$ExpectedDatabase = 'careflow_hms_staging',

  [string]$UriEnvVar = 'stagingUri'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = $PSScriptRoot
if (-not (Test-Path (Join-Path $RepoRoot 'backend\src\models'))) {
  throw "Repository root could not be resolved from PSScriptRoot: $RepoRoot"
}

# Explicit module allowlists (future OT, Blood Bank, Insurance modules can register here)
$ModuleRegistry = @{
  radiology = @{
    modulePath  = './backend/src/models/Radiology'
    modelNames  = @('RadiologyService', 'RadiologyEquipment', 'RadiologyRequest', 'RadiologyImageAsset')
    collections = @('radiologyservices', 'radiologyequipments', 'radiologyrequests', 'radiologyimageassets')
  }
  emergency = @{
    modulePath  = './backend/src/models/EmergencyCase'
    modelNames  = @('EmergencyCase')
    collections = @('emergencycases')
  }
  ot = @{
    modulePath  = './backend/src/models/OperationTheatre'
    modelNames  = @('OperationTheatre', 'SurgicalProcedure', 'SurgeryCase')
    collections = @('operationtheatres', 'surgicalprocedures', 'surgerycases')
  }
  bloodbank = @{
    modulePath  = './backend/src/models/BloodBank'
    modelNames  = @('BloodBankConfig', 'BloodDonor', 'BloodDonation', 'BloodUnit', 'BloodBankRequest', 'BloodTransfusion', 'BloodRecall')
    collections = @('bloodbankconfigs', 'blooddonors', 'blooddonations', 'bloodunits', 'bloodbankrequests', 'bloodtransfusions', 'bloodrecalls')
  }
  insurance = @{
    modulePath  = './backend/src/models/Insurance'
    modelNames  = @('InsuranceProvider', 'TpaProvider', 'InsuranceTariff', 'InsurancePolicy', 'InsuranceCase', 'InsuranceClaim', 'InsuranceSettlement')
    collections = @('insuranceproviders', 'tpaproviders', 'insurancetariffs', 'insurancepolicies', 'insurancecases', 'insuranceclaims', 'insurancesettlements')
  }
  backup = @{
    modulePath  = './backend/src/models/Backup'
    modelNames  = @('BackupJob', 'BackupSchedule', 'RestoreVerification', 'RestoreRequest', 'ExportJob')
    collections = @('backupjobs', 'backupschedules', 'restoreverifications', 'restorerequests', 'exportjobs')
  }
  payments = @{
    modulePath  = './backend/src/models/Payment'
    modelNames  = @('Payment')
    collections = @('payments')
  }
  payment_gateway = @{
    modulePath  = './backend/src/models/HospitalPaymentGateway'
    modelNames  = @('HospitalPaymentGateway')
    collections = @('hospitalpaymentgateways')
  }
  whatsapp = @{
    models = @(
      @{ modulePath = './backend/src/models/Hospital'; modelName = 'Hospital'; collection = 'hospitals'; onlyIndexKeys = @(@{ 'settings.notifications.whatsappBusiness.phoneNumberId' = 1 }) },
      @{ modulePath = './backend/src/models/NotificationWebhookEvent'; modelName = 'NotificationWebhookEvent'; collection = 'notificationwebhookevents'; onlyIndexKeys = @(@{ hospital = 1 }) }
    )
    collections = @('hospitals', 'notificationwebhookevents')
  }
  storage = @{
    modulePath  = './backend/src/models/StoredFile'
    modelNames  = @('StoredFile')
    collections = @('storedfiles')
  }
  saas_billing = @{
    modulePath  = './backend/src/models/SaasBilling'
    modelNames  = @('SubscriptionPlan', 'HospitalSubscription', 'SaasInvoice', 'SaasPayment', 'SaasRefund', 'SaasLifecycleEvent', 'SaasWebhookEvent')
    collections = @('subscriptionplans', 'hospitalsubscriptions', 'saasinvoices', 'saaspayments', 'saasrefunds', 'saaslifecycleevents', 'saaswebhookevents')
  }
  saas_commercial = @{
    modulePath  = './backend/src/models/SaasCommercial'
    modelNames  = @('SaasOnboardingSession', 'EnterpriseInquiry', 'SaasQuotation', 'SaasAgreement', 'SaasServiceAgreement')
    collections = @('saasonboardingsessions', 'enterpriseinquiries', 'saasquotations', 'saasagreements', 'saasserviceagreements')
  }
  scheduler = @{
    modulePath  = './backend/src/models/SchedulerLock'
    modelNames  = @('SchedulerLock')
    collections = @('schedulerlocks')
  }
  patient_bills = @{
    modulePath  = './backend/src/models/PatientBill'
    modelNames  = @('PatientBill')
    collections = @('patientbills')
  }
}

$Spec = $ModuleRegistry[$Module]
if (-not $Spec) {
  throw "Unsupported module: $Module"
}

# Resolve URI safely from caller's PowerShell variable $stagingUri or named env var
$ResolvedUri = $null
if ($UriEnvVar -eq 'stagingUri' -and (Get-Variable -Name 'stagingUri' -Scope Global -ErrorAction SilentlyContinue)) {
  $ResolvedUri = (Get-Variable -Name 'stagingUri' -Scope Global).Value
} elseif ($UriEnvVar -and (Get-Item -Path "Env:$UriEnvVar" -ErrorAction SilentlyContinue)) {
  $ResolvedUri = (Get-Item -Path "Env:$UriEnvVar").Value
} elseif ($env:MONGODB_URI) {
  $ResolvedUri = $env:MONGODB_URI
}

if ([string]::IsNullOrWhiteSpace($ResolvedUri)) {
  throw "No staging MongoDB URI found. Set `$stagingUri in your PowerShell session (or env var $UriEnvVar) and retry."
}

$PrevMongoUri = $env:MONGODB_URI
$PrevDeployEnv = $env:HMS_DEPLOY_ENV
$PrevNodeEnv = $env:NODE_ENV
$PrevModuleSpec = $env:CAREFLOW_INDEX_SPEC
$PrevExpectedDb = $env:CAREFLOW_EXPECTED_DB
$PrevMode = $env:CAREFLOW_INDEX_MODE

$NodeScript = @'
const dns = require('node:dns');
if (process.env.HMS_DNS_SERVERS) {
  dns.setServers(process.env.HMS_DNS_SERVERS.split(',').map((s) => s.trim()).filter(Boolean));
}
const mongoose = require('mongoose');

const spec = JSON.parse(process.env.CAREFLOW_INDEX_SPEC);
const expectedDb = process.env.CAREFLOW_EXPECTED_DB;
const mode = process.env.CAREFLOW_INDEX_MODE;

function canonicalize(obj) {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(canonicalize);
  if (typeof obj === 'object') {
    const out = {};
    for (const k of Object.keys(obj).sort()) out[k] = canonicalize(obj[k]);
    return out;
  }
  return obj;
}

function indexMatches(actual, expectedKey, expectedOpts) {
  if (JSON.stringify(actual.key) !== JSON.stringify(expectedKey)) return false;
  if (Boolean(actual.unique) !== Boolean(expectedOpts.unique)) return false;
  if (Boolean(actual.sparse) !== Boolean(expectedOpts.sparse)) return false;
  const ap = canonicalize(actual.partialFilterExpression || null);
  const ep = canonicalize(expectedOpts.partialFilterExpression || null);
  if (JSON.stringify(ap) !== JSON.stringify(ep)) return false;
  const ac = canonicalize(actual.collation || null);
  const ec = canonicalize(expectedOpts.collation || null);
  if (ec && JSON.stringify(ac) !== JSON.stringify(ec)) return false;
  return true;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 30000,
  });

  try {
    if (mongoose.connection.name !== expectedDb) {
      throw new Error(`ABORTED: Connected database "${mongoose.connection.name}" does not match expected "${expectedDb}".`);
    }
    console.log(`CONNECTED_DB=${mongoose.connection.name}`);

    const modelTargets = Array.isArray(spec.models)
      ? spec.models
      : spec.modelNames.map((modelName) => ({ modulePath: spec.modulePath, modelName, onlyIndexKeys: null }));
    let anyConflict = false;
    let totalMissing = 0;

    for (const target of modelTargets) {
      const loaded = require(target.modulePath);
      const modelName = target.modelName;
      const Model = loaded && loaded[modelName] ? loaded[modelName] : loaded;
      if (!Model || !Model.schema || !Model.collection) {
        throw new Error(`Model export "${modelName}" not found in ${target.modulePath}`);
      }
      const colName = Model.collection.collectionName;
      if (!spec.collections.includes(colName)) {
        throw new Error(`ABORTED: Collection "${colName}" is not in module allowlist.`);
      }

      const beforeCount = await Model.collection.countDocuments({}, { maxTimeMS: 15000 }).catch((e) => {
        if (e.codeName === 'NamespaceNotFound' || e.code === 26) return 0;
        throw e;
      });

      let existingIndexes = [];
      try {
        existingIndexes = await Model.collection.indexes();
      } catch (e) {
        if (e.codeName === 'NamespaceNotFound' || e.code === 26) {
          existingIndexes = [];
        } else {
          throw e;
        }
      }

      const allSchemaIndexes = Model.schema.indexes();
      const expectedIndexes = Array.isArray(target.onlyIndexKeys) && target.onlyIndexKeys.length
        ? allSchemaIndexes.filter(([k]) => target.onlyIndexKeys.some((ok) => JSON.stringify(k) === JSON.stringify(ok)))
        : allSchemaIndexes;
      console.log(`\n[COLLECTION] ${colName} (model=${modelName}, docsBefore=${beforeCount}, existingIndexes=${existingIndexes.length}, schemaIndexes=${expectedIndexes.length})`);

      const missing = [];
      const mismatched = [];

      for (const [key, opts = {}] of expectedIndexes) {
        const byKey = existingIndexes.find((i) => JSON.stringify(i.key) === JSON.stringify(key));
        if (!byKey) {
          missing.push({ key, opts });
          continue;
        }
        if (!indexMatches(byKey, key, opts)) {
          mismatched.push({ name: byKey.name, key, expectedOpts: opts, actual: byKey });
        }
      }

      if (mismatched.length > 0) {
        anyConflict = true;
        console.log(`  MISMATCHED (${mismatched.length}):`, JSON.stringify(mismatched.map((m) => ({ name: m.name, key: m.key }))));
      }

      if (missing.length > 0) {
        totalMissing += missing.length;
        for (const m of missing) {
          console.log(`  MISSING: key=${JSON.stringify(m.key)} unique=${Boolean(m.opts.unique)} sparse=${Boolean(m.opts.sparse)} partial=${JSON.stringify(m.opts.partialFilterExpression || null)}`);
          if (m.opts.unique && beforeCount > 0) {
            const matchStage = m.opts.partialFilterExpression ? [{ $match: m.opts.partialFilterExpression }] : [];
            const groupId = {};
            Object.keys(m.key).forEach((k, idx) => { groupId[`f${idx}`] = `$${k}`; });
            const dups = await Model.collection.aggregate([
              ...matchStage,
              { $group: { _id: groupId, count: { $sum: 1 } } },
              { $match: { count: { $gt: 1 } } },
              { $limit: 5 },
            ], { maxTimeMS: 15000 }).toArray();
            if (dups.length > 0) {
              anyConflict = true;
              console.log(`  DUPLICATE_CONFLICT (${dups.length}+ groups) for unique index ${JSON.stringify(m.key)}`);
            }
          }
        }
      } else {
        console.log('  OK: All schema indexes already exist.');
      }

      if (mode === 'Apply' && missing.length > 0 && !anyConflict) {
        if (Array.isArray(target.onlyIndexKeys) && target.onlyIndexKeys.length) {
          for (const m of missing) {
            await Model.collection.createIndex(m.key, m.opts);
          }
        } else {
          await Model.createIndexes();
        }
        const afterIndexes = await Model.collection.indexes();
        const afterCount = await Model.collection.countDocuments({}, { maxTimeMS: 15000 });
        for (const m of missing) {
          const verified = afterIndexes.find((i) => indexMatches(i, m.key, m.opts));
          if (!verified) {
            throw new Error(`POST-VERIFY FAILED: Index ${JSON.stringify(m.key)} on ${colName} missing or mismatched after createIndexes().`);
          }
        }
        console.log(`  APPLIED & VERIFIED: totalIndexes=${afterIndexes.length}, docsAfter=${afterCount}`);
      }
    }

    if (anyConflict) {
      throw new Error('CONFLICTS DETECTED: Refusing to proceed. Resolve mismatched indexes or duplicates manually.');
    }
    console.log(`\nRESULT: mode=${mode} module=${process.env.CAREFLOW_MODULE_NAME} missingBefore=${totalMissing} status=OK`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
'@

try {
  Push-Location $RepoRoot
  if ($Mode -eq 'Apply') {
    Write-Host "Target Module : $Module"
    Write-Host "Target DB     : $ExpectedDatabase"
    Write-Host "Collections   : $($Spec.collections -join ', ')"
    Write-Host "Action        : Create MISSING schema indexes only (no --sync, no drops, no doc writes)."
    $Confirm = Read-Host 'Type APPLY to confirm'
    if ($Confirm -ne 'APPLY') {
      throw 'Aborted by operator confirmation check.'
    }
  }

  $env:MONGODB_URI = $ResolvedUri
  $env:HMS_DEPLOY_ENV = 'staging'
  $env:NODE_ENV = 'production'
  $env:CAREFLOW_INDEX_SPEC = ($Spec | ConvertTo-Json -Depth 10 -Compress)
  $env:CAREFLOW_EXPECTED_DB = $ExpectedDatabase
  $env:CAREFLOW_INDEX_MODE = $Mode
  $env:CAREFLOW_MODULE_NAME = $Module

  node -e $NodeScript
  if ($LASTEXITCODE -ne 0) {
    throw "Index utility exited with code $LASTEXITCODE"
  }
} finally {
  Pop-Location
  if ($null -eq $PrevMongoUri) { Remove-Item Env:MONGODB_URI -ErrorAction SilentlyContinue } else { $env:MONGODB_URI = $PrevMongoUri }
  if ($null -eq $PrevDeployEnv) { Remove-Item Env:HMS_DEPLOY_ENV -ErrorAction SilentlyContinue } else { $env:HMS_DEPLOY_ENV = $PrevDeployEnv }
  if ($null -eq $PrevNodeEnv) { Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue } else { $env:NODE_ENV = $PrevNodeEnv }
  if ($null -eq $PrevModuleSpec) { Remove-Item Env:CAREFLOW_INDEX_SPEC -ErrorAction SilentlyContinue } else { $env:CAREFLOW_INDEX_SPEC = $PrevModuleSpec }
  if ($null -eq $PrevExpectedDb) { Remove-Item Env:CAREFLOW_EXPECTED_DB -ErrorAction SilentlyContinue } else { $env:CAREFLOW_EXPECTED_DB = $PrevExpectedDb }
  if ($null -eq $PrevMode) { Remove-Item Env:CAREFLOW_INDEX_MODE -ErrorAction SilentlyContinue } else { $env:CAREFLOW_INDEX_MODE = $PrevMode }
  Remove-Item Env:CAREFLOW_MODULE_NAME -ErrorAction SilentlyContinue
}

