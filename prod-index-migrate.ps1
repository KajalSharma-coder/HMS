<#
.SYNOPSIS
  Guarded production schema index creation utility for Careflow HMS.
  Supports DryRun (default, read-only) and Apply (creates missing schema indexes only after explicit confirmation).
  Never uses --sync, never drops indexes, never modifies documents, never prints credentials.

.EXAMPLE
  .\prod-index-migrate.ps1 -Mode DryRun
  .\prod-index-migrate.ps1 -Mode Apply
#>
[CmdletBinding()]
param(
  [ValidateSet('DryRun', 'Apply')]
  [string]$Mode = 'DryRun',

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

if ($Mode -eq 'Apply') {
  Write-Host "WARNING: You are about to create missing schema indexes on production database '$ExpectedDatabase'." -ForegroundColor Yellow
  Write-Host "Existing indexes will NOT be dropped (--sync is never used), and no documents will be modified." -ForegroundColor Yellow
  $confirm = Read-Host "Type 'YES, APPLY INDEXES TO $ExpectedDatabase' to proceed"
  if ($confirm -ne "YES, APPLY INDEXES TO $ExpectedDatabase") {
    throw "Aborted by operator: confirmation text did not match."
  }
}

$PrevMongoUri = $env:MONGODB_URI
$PrevAtlasUri = $env:HMS_ATLAS_URI
$PrevDeployEnv = $env:HMS_DEPLOY_ENV
$PrevNodeEnv = $env:NODE_ENV
$PrevExpectedDb = $env:CAREFLOW_EXPECTED_DB
$PrevMode = $env:CAREFLOW_INDEX_MODE

$NodeScript = @'
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

function canonicalKey(keyObj) {
  return JSON.stringify(Object.entries(keyObj || {}));
}

async function main() {
  const expectedDb = process.env.CAREFLOW_EXPECTED_DB || 'careflow_hms_prod';
  const mode = process.env.CAREFLOW_INDEX_MODE || 'DryRun';
  const uri = process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '';
  if (!uri.startsWith('mongodb+srv://')) {
    throw new Error('Production index migration requires a mongodb+srv:// Atlas connection string.');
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
  const created = [];
  const missing = [];

  for (const modelName of mongoose.modelNames()) {
    const model = mongoose.model(modelName);
    const colName = model.collection.name;
    const schemaIndexes = model.schema.indexes();
    const liveIndexes = existingCollections.has(colName)
      ? await mongoose.connection.db.collection(colName).indexes()
      : [];

    let modelMissing = 0;
    for (const [keyObj] of schemaIndexes) {
      if (!liveIndexes.some((ix) => canonicalKey(ix.key) === canonicalKey(keyObj))) {
        modelMissing += 1;
        missing.push({ model: modelName, collection: colName, key: keyObj });
      }
    }

    if (mode === 'Apply' && modelMissing > 0) {
      await model.createIndexes();
      created.push({ model: modelName, collection: colName, count: modelMissing });
    }
  }

  console.log(JSON.stringify({
    ok: true,
    mode,
    database: actualDb,
    missingBeforeCount: missing.length,
    createdModels: created,
  }, null, 2));
}

main()
  .catch((err) => {
    console.error('PROD INDEX MIGRATION ERROR:', err?.message || err);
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
  $env:CAREFLOW_INDEX_MODE = $Mode

  Push-Location $RepoRoot
  try {
    $NodeScript | node -
    if ($LASTEXITCODE -ne 0) {
      throw "Production index migration failed with exit code $LASTEXITCODE"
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
  $env:CAREFLOW_INDEX_MODE = $PrevMode
}

