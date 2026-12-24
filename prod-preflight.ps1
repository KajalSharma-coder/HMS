<#
.SYNOPSIS
  Read-only production database preflight & schema index audit for Careflow HMS.
  Strictly targets careflow_hms_prod. Never writes, drops indexes, syncs, or prints credentials.

.EXAMPLE
  .\prod-preflight.ps1
#>
[CmdletBinding()]
param(
  [string]$ExpectedDatabase = 'careflow_hms_prod',
  [string]$UriEnvVar = 'prodUri'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = $PSScriptRoot
if (-not (Test-Path (Join-Path $RepoRoot 'backend\src\models'))) {
  throw "Repository root could not be resolved from PSScriptRoot: $RepoRoot"
}

$ResolvedUri = $null
if ($UriEnvVar -eq 'prodUri' -and (Get-Variable -Name 'prodUri' -Scope Global -ErrorAction SilentlyContinue)) {
  $ResolvedUri = (Get-Variable -Name 'prodUri' -Scope Global).Value
} elseif ($UriEnvVar -and (Get-Item -Path "Env:$UriEnvVar" -ErrorAction SilentlyContinue)) {
  $ResolvedUri = (Get-Item -Path "Env:$UriEnvVar").Value
} elseif ($env:HMS_ATLAS_URI) {
  $ResolvedUri = $env:HMS_ATLAS_URI
}

if ([string]::IsNullOrWhiteSpace($ResolvedUri)) {
  throw "No production MongoDB URI found. Set `$prodUri in your PowerShell session (or env var $UriEnvVar) and retry."
}

$PrevMongoUri = $env:MONGODB_URI
$PrevAtlasUri = $env:HMS_ATLAS_URI
$PrevDeployEnv = $env:HMS_DEPLOY_ENV
$PrevNodeEnv = $env:NODE_ENV
$PrevExpectedDb = $env:CAREFLOW_EXPECTED_DB

$NodeScript = @'
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

function canonicalKey(keyObj) {
  return JSON.stringify(Object.entries(keyObj || {}));
}

function canonicalPartial(partial) {
  if (!partial || typeof partial !== 'object') return null;
  const sortObj = (o) => {
    if (Array.isArray(o)) return o.map(sortObj);
    if (o && typeof o === 'object') {
      return Object.keys(o).sort().reduce((acc, k) => {
        acc[k] = sortObj(o[k]);
        return acc;
      }, {});
    }
    return o;
  };
  return JSON.stringify(sortObj(partial));
}

async function main() {
  const expectedDb = process.env.CAREFLOW_EXPECTED_DB || 'careflow_hms_prod';
  const uri = process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '';
  if (!uri.startsWith('mongodb+srv://')) {
    throw new Error('Production preflight requires a mongodb+srv:// Atlas connection string.');
  }

  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });

  const actualDb = mongoose.connection.db.databaseName;
  if (actualDb !== expectedDb) {
    throw new Error(`ABORTED: Connected to "${actualDb}", expected strictly "${expectedDb}".`);
  }

  const modelsDir = path.resolve(process.cwd(), 'backend/src/models');
  for (const file of fs.readdirSync(modelsDir)) {
    if (file.endsWith('.js')) require(path.join(modelsDir, file));
  }

  const existingCollections = new Set((await mongoose.connection.db.listCollections().toArray()).map((c) => c.name));
  const summary = {
    database: actualDb,
    modelsChecked: 0,
    totalRequiredIndexes: 0,
    missingIndexes: [],
    mismatchedIndexes: [],
  };

  for (const modelName of mongoose.modelNames()) {
    const model = mongoose.model(modelName);
    const colName = model.collection.name;
    summary.modelsChecked += 1;
    const schemaIndexes = model.schema.indexes();
    summary.totalRequiredIndexes += schemaIndexes.length;

    let liveIndexes = [];
    if (existingCollections.has(colName)) {
      liveIndexes = await mongoose.connection.db.collection(colName).indexes();
    }

    for (const [keyObj, opts] of schemaIndexes) {
      const targetKey = canonicalKey(keyObj);
      const targetUnique = Boolean(opts?.unique);
      const targetPartial = canonicalPartial(opts?.partialFilterExpression);
      const match = liveIndexes.find((ix) => canonicalKey(ix.key) === targetKey);
      if (!match) {
        summary.missingIndexes.push({ model: modelName, collection: colName, key: keyObj, unique: targetUnique });
      } else if (Boolean(match.unique) !== targetUnique || canonicalPartial(match.partialFilterExpression) !== targetPartial) {
        summary.mismatchedIndexes.push({
          model: modelName,
          collection: colName,
          key: keyObj,
          expectedUnique: targetUnique,
          actualUnique: Boolean(match.unique),
        });
      }
    }
  }

  console.log(JSON.stringify({
    ok: summary.missingIndexes.length === 0 && summary.mismatchedIndexes.length === 0,
    ...summary,
  }, null, 2));
}

main()
  .catch((err) => {
    console.error('PROD PREFLIGHT ERROR:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
'@

try {
  $env:MONGODB_URI = $ResolvedUri
  $env:HMS_ATLAS_URI = $ResolvedUri
  $env:HMS_DEPLOY_ENV = 'production'
  $env:NODE_ENV = 'production'
  $env:CAREFLOW_EXPECTED_DB = $ExpectedDatabase

  Push-Location $RepoRoot
  try {
    Write-Host "`n--- 1. Production Configuration Check (Read-Only) ---" -ForegroundColor Cyan
    node scripts/check-prod-config.mjs

    Write-Host "`n--- 2. Production Database & Index Preflight (Read-Only) ---" -ForegroundColor Cyan
    $NodeScript | node -
    if ($LASTEXITCODE -ne 0) {
      throw "Production database preflight failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
} finally {
  $env:MONGODB_URI = $PrevMongoUri
  $env:HMS_ATLAS_URI = $PrevAtlasUri
  $env:HMS_DEPLOY_ENV = $PrevDeployEnv
  $env:NODE_ENV = $PrevNodeEnv
  $env:CAREFLOW_EXPECTED_DB = $PrevExpectedDb
}

