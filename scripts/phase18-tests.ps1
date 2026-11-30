param(
  [ValidateSet('all', 'backend', 'phase18')]
  [string]$Suite = 'all'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$backendRoot = Join-Path $repoRoot 'backend'
$frontendRoot = Join-Path $repoRoot 'frontend'
$mongoUri = 'mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7'
$dataRoot = Join-Path $env:TEMP 'careflow-hms-phase18-mongodb'
$logPath = Join-Path $dataRoot 'mongod.log'
$startedProcessId = $null
$mongoExe = (Get-Command mongod.exe -ErrorAction SilentlyContinue).Source

if (-not $mongoExe) {
  $mongoExe = Get-ChildItem 'C:\Program Files\MongoDB\Server\*\bin\mongod.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $mongoExe -or -not (Test-Path -LiteralPath $mongoExe -PathType Leaf)) {
  throw 'MongoDB prerequisite missing: mongod.exe was not found in PATH or C:\Program Files\MongoDB\Server\<version>\bin.'
}

New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
$oldEnvironment = @{}
foreach ($name in @('MONGODB_URI', 'HMS_PHASE18_DBPATH', 'NODE_ENV', 'RAZORPAY_MODE', 'NOTIFICATION_DELIVERY_MODE', 'JWT_SECRET', 'PORT', 'FRONTEND_URL')) {
  $oldEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
try {
  $env:MONGODB_URI = $mongoUri
  $env:HMS_PHASE18_DBPATH = (Resolve-Path -LiteralPath $dataRoot).Path
  $env:NODE_ENV = 'test'
  $env:RAZORPAY_MODE = 'test'
  $env:NOTIFICATION_DELIVERY_MODE = 'mock'
  $env:JWT_SECRET = 'phase18-isolated-synthetic-test-secret-not-for-production'
  $env:PORT = '5100'
  $env:FRONTEND_URL = 'http://127.0.0.1:5173'

  $socket = [System.Net.Sockets.TcpClient]::new()
  try {
    try { $socket.Connect('127.0.0.1', 27018); $listenerExists = $true }
    catch [System.Net.Sockets.SocketException] { $listenerExists = $false }
  } finally { $socket.Dispose() }

  Push-Location $backendRoot
  try {
    if ($listenerExists) {
      & node test/phase18-mongodb.js verify
      if ($LASTEXITCODE -ne 0) { throw 'Port 27018 is occupied by a MongoDB instance that failed isolated dbPath/replica-set verification; it was left untouched.' }
    } else {
      $arguments = @('--dbpath', ('"{0}"' -f $env:HMS_PHASE18_DBPATH), '--replSet', 'hmsP7', '--bind_ip', '127.0.0.1', '--port', '27018', '--logpath', ('"{0}"' -f $logPath), '--logappend')
      $process = Start-Process -FilePath $mongoExe -ArgumentList $arguments -WindowStyle Hidden -PassThru
      $startedProcessId = $process.Id
      & node test/phase18-mongodb.js initialize
      if ($LASTEXITCODE -ne 0) { throw 'Isolated MongoDB did not initialize as the expected writable hmsP7 primary.' }
      & node test/phase18-mongodb.js verify
      if ($LASTEXITCODE -ne 0) { throw 'Isolated MongoDB failed final dbPath/replica-set verification.' }
    }

    if ($Suite -in @('all', 'phase18')) {
      npm.cmd run test:phase18
      if ($LASTEXITCODE -ne 0) { throw 'Phase 18 backend integration tests failed.' }
    }
    if ($Suite -in @('all', 'backend')) {
      npm.cmd test
      if ($LASTEXITCODE -ne 0) { throw 'Full backend regression failed.' }
    }
  } finally { Pop-Location }

  if ($Suite -eq 'all') {
    Push-Location $frontendRoot
    try {
      npm.cmd run test:super-admin
      if ($LASTEXITCODE -ne 0) { throw 'Super Admin browser test failed.' }
      npm.cmd test
      if ($LASTEXITCODE -ne 0) { throw 'Frontend tests failed.' }
      npm.cmd run build
      if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    } finally { Pop-Location }
    git -C $repoRoot diff --check
    if ($LASTEXITCODE -ne 0) { throw 'git diff --check failed.' }
  }
} finally {
  if ($startedProcessId) {
    $owned = Get-Process -Id $startedProcessId -ErrorAction SilentlyContinue
    if ($owned -and $owned.Path -eq $mongoExe) {
      Stop-Process -Id $startedProcessId -Force
      Wait-Process -Id $startedProcessId -Timeout 10 -ErrorAction SilentlyContinue
    }
  }
  foreach ($name in $oldEnvironment.Keys) {
    [Environment]::SetEnvironmentVariable($name, $oldEnvironment[$name], 'Process')
  }
}
