<#
.SYNOPSIS
  Careflow HMS — Reusable Backup, Integrity Verification & Isolated Restore Drill Utility (Phase 41F.6)
.DESCRIPTION
  Operator-controlled PowerShell utility for Careflow HMS backups and non-destructive restore drills.
  - Mode Capability: Detects mongodump, mongorestore, encryption key configuration, and backup directory.
  - Mode Backup: Creates a gzip mongodump archive, encrypts with AES-256-GCM (CFBK1), and writes SHA-256 manifest.
  - Mode Verify: Validates SHA-256 checksum and AES-256-GCM authentication tag without restoring.
  - Mode RestoreDrill: Decrypts into a temp archive and runs mongorestore into an ISOLATED local target database
    (never overwriting dev, staging, or production databases).
  Never prints credentials, URIs, or encryption keys.
.PARAMETER Mode
  Capability | Backup | Verify | RestoreDrill
.PARAMETER DatabaseName
  Target database name for Backup (default: careflow_hms_staging).
.PARAMETER RestoreTargetDb
  Isolated target database name for RestoreDrill (must start with careflow_hms_restorecheck_).
.PARAMETER ArchivePath
  Path to an encrypted .cfbk archive for Verify or RestoreDrill.
.PARAMETER OutputDir
  Directory to store encrypted backup archives (default: $env:USERPROFILE\Careflow-Backups).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $false)]
  [ValidateSet('Capability', 'Backup', 'Verify', 'RestoreDrill')]
  [string]$Mode = 'Capability',

  [Parameter(Mandatory = $false)]
  [string]$DatabaseName = 'careflow_hms_staging',

  [Parameter(Mandatory = $false)]
  [string]$RestoreTargetDb = '',

  [Parameter(Mandatory = $false)]
  [string]$ArchivePath = '',

  [Parameter(Mandatory = $false)]
  [string]$OutputDir = (Join-Path $env:USERPROFILE 'Careflow-Backups'),

  [Parameter(Mandatory = $false)]
  [string]$LocalRestoreUri = 'mongodb://127.0.0.1:27018/?directConnection=true'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = $PSScriptRoot
$PrevBackupKey = $env:BACKUP_ENCRYPTION_KEY

function Find-MongoTool {
  param([string]$ToolName)
  $candidates = @(
    $ToolName,
    "C:\Program Files\MongoDB\Tools\100\bin\$ToolName.exe"
  )
  foreach ($candidate in $candidates) {
    try {
      $cmd = Get-Command $candidate -ErrorAction Stop
      return $cmd.Source
    } catch {
      if (Test-Path $candidate) { return $candidate }
    }
  }
  return $null
}

function Assert-IsolatedRestoreDb {
  param([string]$DbName)
  if ([string]::IsNullOrWhiteSpace($DbName)) {
    throw "RestoreTargetDb is required for RestoreDrill."
  }
  if ($DbName -notmatch '^careflow_hms_restorecheck_[a-zA-Z0-9_]+$') {
    throw "SAFETY ABORT: RestoreTargetDb must match ^careflow_hms_restorecheck_[a-zA-Z0-9_]+$ to prevent overwriting live databases."
  }
}

try {
  $Mongodump = Find-MongoTool 'mongodump'
  $Mongorestore = Find-MongoTool 'mongorestore'
  $KeyConfigured = -not [string]::IsNullOrWhiteSpace($env:BACKUP_ENCRYPTION_KEY)

  Write-Host "=== Careflow HMS Backup & DR Utility (Mode: $Mode) ===" -ForegroundColor Cyan
  Write-Host "Repo Root            : $RepoRoot"
  Write-Host "mongodump available  : $([bool]$Mongodump) $(if ($Mongodump) { "($Mongodump)" })"
  Write-Host "mongorestore avail.  : $([bool]$Mongorestore) $(if ($Mongorestore) { "($Mongorestore)" })"
  Write-Host "Encryption key set   : $KeyConfigured (value never printed)"
  Write-Host "Output directory     : $OutputDir"

  if ($Mode -eq 'Capability') {
    Write-Host "External cloud storage (S3/R2): deferred_not_configured"
    Write-Host "Unattended scheduler : disabled by default until persistent storage is provisioned."
    exit 0
  }

  if (-not $KeyConfigured) {
    throw "BACKUP_ENCRYPTION_KEY must be set in your current PowerShell session (64-char hex or base64 for 32 bytes)."
  }

  $CryptoModule = Join-Path $RepoRoot 'backend\src\services\backupCrypto.js'
  if (-not (Test-Path $CryptoModule)) {
    throw "Cannot locate encryption module at $CryptoModule"
  }

  if ($Mode -eq 'Backup') {
    if (-not $Mongodump) { throw "mongodump is not installed or not in PATH." }
    if ([string]::IsNullOrWhiteSpace($stagingUri)) {
      throw "Source URI variable `$stagingUri is not set in this PowerShell session."
    }
    if ($DatabaseName -notin @('careflow_hms_staging', 'careflow_hms_dev', 'careflow_hms_prod', 'careflow_hms_backup_drill_src')) {
      throw "SAFETY ABORT: Unexpected DatabaseName '$DatabaseName'."
    }

    $Stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $JobDir = Join-Path $OutputDir $Stamp
    New-Item -ItemType Directory -Path $JobDir -Force | Out-Null

    $PlainArchive = Join-Path $JobDir "$DatabaseName.archive.gz"
    $EncryptedArchive = Join-Path $JobDir "$DatabaseName.archive.gz.cfbk"
    $ManifestPath = Join-Path $JobDir "manifest.json"

    Write-Host "Running mongodump for database '$DatabaseName' (credentials hidden)..." -ForegroundColor Yellow
    & $Mongodump --uri="$stagingUri" --db="$DatabaseName" --gzip --archive="$PlainArchive"
    if ($LASTEXITCODE -ne 0) { throw "mongodump failed with exit code $LASTEXITCODE" }

    Write-Host "Encrypting archive with AES-256-GCM (CFBK1)..." -ForegroundColor Yellow
    $EncryptScript = @"
const fs = require('node:fs');
const crypto = require('./backend/src/services/backupCrypto.js');
const plain = fs.readFileSync(process.argv[1]);
const enc = crypto.encryptBuffer(plain);
fs.writeFileSync(process.argv[2], enc.buffer);
console.log(JSON.stringify({ sha256: enc.sha256, sizeBytes: enc.sizeBytes, keyId: enc.keyId, version: enc.version }));
"@
    $EncMetaJson = node -e $EncryptScript $PlainArchive $EncryptedArchive
    if ($LASTEXITCODE -ne 0) { throw "Encryption failed with exit code $LASTEXITCODE" }
    $EncMeta = $EncMetaJson | ConvertFrom-Json

    Remove-Item -Path $PlainArchive -Force

    $Manifest = [ordered]@{
      createdAt = (Get-Date).ToUniversalTime().ToString('o')
      databaseName = $DatabaseName
      archiveFile = (Split-Path -Leaf $EncryptedArchive)
      encrypted = $true
      encryptionVersion = $EncMeta.version
      encryptionKeyId = $EncMeta.keyId
      sizeBytes = $EncMeta.sizeBytes
      sha256 = $EncMeta.sha256
    }
    $Manifest | ConvertTo-Json -Depth 4 | Set-Content -Path $ManifestPath -Encoding UTF8

    Write-Host "BACKUP COMPLETE: $EncryptedArchive" -ForegroundColor Green
    Write-Host "SHA-256        : $($EncMeta.sha256)"
    Write-Host "Manifest       : $ManifestPath"
    exit 0
  }

  if ($Mode -eq 'Verify') {
    if ([string]::IsNullOrWhiteSpace($ArchivePath) -or -not (Test-Path $ArchivePath)) {
      throw "ArchivePath is required and must exist."
    }
    $ManifestPath = Join-Path (Split-Path -Parent $ArchivePath) 'manifest.json'
    if (-not (Test-Path $ManifestPath)) {
      throw "Manifest file not found alongside archive: $ManifestPath"
    }
    $Manifest = Get-Content -Path $ManifestPath -Raw | ConvertFrom-Json
    $ActualHash = (Get-FileHash -Path $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ActualHash -ne $Manifest.sha256.ToLowerInvariant()) {
      throw "INTEGRITY FAILED: SHA-256 mismatch! Expected $($Manifest.sha256), got $ActualHash"
    }

    $VerifyScript = @"
const fs = require('node:fs');
const crypto = require('./backend/src/services/backupCrypto.js');
const packed = fs.readFileSync(process.argv[1]);
const plain = crypto.decryptBuffer(packed);
console.log(JSON.stringify({ decryptedBytes: plain.length }));
"@
    $ResJson = node -e $VerifyScript $ArchivePath
    if ($LASTEXITCODE -ne 0) { throw "AES-256-GCM authentication failed (tampered archive or wrong key)." }
    Write-Host "VERIFY PASSED: SHA-256 and AES-256-GCM authentication tag verified." -ForegroundColor Green
    Write-Host "Details: $ResJson"
    exit 0
  }

  if ($Mode -eq 'RestoreDrill') {
    if (-not $Mongorestore) { throw "mongorestore is not installed or not in PATH." }
    if ([string]::IsNullOrWhiteSpace($ArchivePath) -or -not (Test-Path $ArchivePath)) {
      throw "ArchivePath is required and must exist."
    }
    Assert-IsolatedRestoreDb -DbName $RestoreTargetDb

    $ManifestPath = Join-Path (Split-Path -Parent $ArchivePath) 'manifest.json'
    if (-not (Test-Path $ManifestPath)) {
      throw "Manifest file not found alongside archive: $ManifestPath"
    }
    $Manifest = Get-Content -Path $ManifestPath -Raw | ConvertFrom-Json
    $ActualHash = (Get-FileHash -Path $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ActualHash -ne $Manifest.sha256.ToLowerInvariant()) {
      throw "INTEGRITY FAILED: SHA-256 mismatch! Refusing to restore."
    }

    $TempPlain = Join-Path ([System.IO.Path]::GetTempPath()) ("cf_restore_" + [guid]::NewGuid().ToString('N') + ".archive.gz")
    try {
      $DecryptScript = @"
const fs = require('node:fs');
const crypto = require('./backend/src/services/backupCrypto.js');
const packed = fs.readFileSync(process.argv[1]);
const plain = crypto.decryptBuffer(packed);
fs.writeFileSync(process.argv[2], plain);
"@
      node -e $DecryptScript $ArchivePath $TempPlain
      if ($LASTEXITCODE -ne 0) { throw "Decryption failed; refusing to restore." }

      $SourceDb = $Manifest.databaseName
      Write-Host "Restoring '$SourceDb' into ISOLATED database '$RestoreTargetDb'..." -ForegroundColor Yellow
      & $Mongorestore --uri="$LocalRestoreUri" --gzip --archive="$TempPlain" --nsFrom="$SourceDb.*" --nsTo="$RestoreTargetDb.*" --drop
      if ($LASTEXITCODE -ne 0) { throw "mongorestore failed with exit code $LASTEXITCODE" }

      Write-Host "RESTORE DRILL COMPLETE into isolated DB '$RestoreTargetDb'." -ForegroundColor Green
    } finally {
      if (Test-Path $TempPlain) { Remove-Item -Path $TempPlain -Force }
    }
    exit 0
  }
} finally {
  $env:BACKUP_ENCRYPTION_KEY = $PrevBackupKey
}

