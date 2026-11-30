const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { resolveTestTarget } = require('../config/testTarget')
const { sanitizeMessage } = require('../config/db')

const RESULTS_FILE = path.join(os.tmpdir(), 'careflow-isolated-test-results.json')

const UNIT_TEST_FILES = [
  'test/http.test.js',
  'test/payments.unit.test.js',
  'test/phase5.hardening.unit.test.js',
  'test/phase8a.unit.test.js',
  'test/testTarget.unit.test.js',
]

const INTEGRATION_TEST_FILES = [
  'test/phase18.test.js',
  'test/phase2.test.js',
  'test/phase3.test.js',
  'test/phase4.test.js',
  'test/phase5.test.js',
  'test/phase6.test.js',
  'test/phase7.test.js',
]

function writeResults(payload) {
  try {
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 })
  } catch {
    // Ignore internal result file write errors
  }
}

function extractBlockedIdentities(env) {
  const blockedDbs = new Set(['careflow_hms_dev'])
  const blockedUsers = new Set(['kajaldixit2105_hms_user'])
  for (const raw of [env.HMS_ATLAS_URI, env.MONGODB_URI]) {
    if (!raw || typeof raw !== 'string') continue
    try {
      const url = new URL(raw.trim())
      const dbName = decodeURIComponent(url.pathname.replace(/^\//, '').split('/')[0] || '')
      const username = url.username ? decodeURIComponent(url.username) : ''
      if (dbName) blockedDbs.add(dbName)
      if (username) blockedUsers.add(username)
    } catch {
      // Ignore malformed URI
    }
  }
  return {
    blockedDbs: [...blockedDbs].join(','),
    blockedUsers: [...blockedUsers].join(','),
  }
}

function parseTapCounts(tapOutput) {
  const readMetric = (name) => {
    const match = tapOutput.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))
    return match ? Number(match[1]) : 0
  }
  return {
    tests: readMetric('tests'),
    pass: readMetric('pass'),
    fail: readMetric('fail'),
    skipped: readMetric('skipped'),
    cancelled: readMetric('cancelled'),
  }
}

function runSubprocess(args, cwd, env, timeoutMs = 180_000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, timeoutMs)

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
      if (stdout.length > 128000) stdout = stdout.slice(-128000)
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
      if (stderr.length > 64000) stderr = stderr.slice(-64000)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        code: timedOut ? 124 : (code ?? 1),
        timedOut,
        stdout: sanitizeMessage(stdout),
        stderr: sanitizeMessage(stderr),
      })
    })
  })
}

async function runIsolatedTestsFromManagedRuntime(suite = process.env.HMS_RUN_ISOLATED_TESTS) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Isolated test runner is disabled in production')
  }
  const normalized = String(suite || '').trim().toLowerCase()
  if (!['phase18', 'phase3', 'all'].includes(normalized)) return null

  const { blockedDbs, blockedUsers } = extractBlockedIdentities(process.env)
  const precheckEnv = {
    HMS_TEST_MONGODB_URI: process.env.HMS_TEST_MONGODB_URI || '',
    HMS_BLOCKED_DB_NAMES: blockedDbs,
    HMS_BLOCKED_USERNAMES: blockedUsers,
  }

  let target
  try {
    target = resolveTestTarget(precheckEnv)
  } catch (err) {
    const failure = {
      status: 'BLOCKED',
      suite: normalized,
      reason: sanitizeMessage(err.message),
      timestamp: new Date().toISOString(),
    }
    writeResults(failure)
    console.warn(`[AI Studio] Isolated test runner blocked: ${failure.reason}`)
    return failure
  }

  // Construct an isolated child environment that does NOT contain HMS_ATLAS_URI, MONGODB_URI, or seed passwords
  const childEnv = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || os.tmpdir(),
    TMPDIR: process.env.TMPDIR || os.tmpdir(),
    NODE_ENV: 'test',
    HMS_TEST_MONGODB_URI: target.uri,
    HMS_BLOCKED_DB_NAMES: blockedDbs,
    HMS_BLOCKED_USERNAMES: blockedUsers,
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    NOTIFICATION_DELIVERY_MODE: 'mock',
    RAZORPAY_MODE: 'test',
    COOKIE_NAME: 'hms_test_token',
  }

  const backendDir = path.resolve(__dirname, '../..')
  writeResults({
    status: 'RUNNING',
    suite: normalized,
    targetDb: target.dbName,
    mode: target.mode,
    startedAt: new Date().toISOString(),
    files: [],
  })

  const guardRun = await runSubprocess(['test/guard.js'], backendDir, childEnv, 30_000)
  if (guardRun.code !== 0) {
    const guardFailure = {
      status: 'GUARD_FAILED',
      suite: normalized,
      targetDb: target.dbName,
      exitCode: guardRun.code,
      output: (guardRun.stderr || guardRun.stdout).trim(),
      timestamp: new Date().toISOString(),
    }
    writeResults(guardFailure)
    console.warn(`[AI Studio] Isolated test guard failed: ${guardFailure.output}`)
    return guardFailure
  }

  const filesToRun = normalized === 'phase18'
    ? ['test/phase18.test.js']
    : normalized === 'phase3'
      ? ['test/phase3.test.js']
      : [...UNIT_TEST_FILES, ...INTEGRATION_TEST_FILES]

  const fileResults = []
  let totalTests = 0
  let totalPass = 0
  let totalFail = 0
  let totalSkipped = 0
  let anyFailed = false

  for (const file of filesToRun) {
    const start = Date.now()
    const run = await runSubprocess(['--test', file], backendDir, childEnv, 180_000)
    const counts = parseTapCounts(run.stdout)
    const passed = run.code === 0 && counts.fail === 0
    if (!passed) anyFailed = true

    totalTests += counts.tests
    totalPass += counts.pass
    totalFail += counts.fail
    totalSkipped += counts.skipped

    const failureLines = passed
      ? ''
      : `${run.stdout}\n${run.stderr}`
          .split('\n')
          .filter((line) => /not ok|Error|AssertionError|ERR_|FAIL|at /i.test(line))
          .slice(0, 40)
          .join('\n')

    fileResults.push({
      file,
      status: passed ? 'PASS' : 'FAIL',
      exitCode: run.code,
      timedOut: run.timedOut,
      durationMs: Date.now() - start,
      ...counts,
      failureExcerpt: failureLines,
    })

    writeResults({
      status: 'RUNNING',
      suite: normalized,
      targetDb: target.dbName,
      mode: target.mode,
      guardOutput: guardRun.stdout.trim(),
      totals: { tests: totalTests, pass: totalPass, fail: totalFail, skipped: totalSkipped },
      files: fileResults,
      updatedAt: new Date().toISOString(),
    })
  }

  const summary = {
    status: anyFailed ? 'FAILED' : 'PASSED',
    suite: normalized,
    targetDb: target.dbName,
    mode: target.mode,
    guardOutput: guardRun.stdout.trim(),
    totals: {
      filesTotal: filesToRun.length,
      filesPassed: fileResults.filter((f) => f.status === 'PASS').length,
      filesFailed: fileResults.filter((f) => f.status === 'FAIL').length,
      tests: totalTests,
      pass: totalPass,
      fail: totalFail,
      skipped: totalSkipped,
    },
    files: fileResults,
    completedAt: new Date().toISOString(),
  }
  writeResults(summary)
  console.log(`[AI Studio] Isolated test run (${normalized}) finished: status=${summary.status}, pass=${totalPass}/${totalTests}, db=${target.dbName}`)
  return summary
}

if (require.main === module) {
  runIsolatedTestsFromManagedRuntime(process.argv[2] || process.env.HMS_RUN_ISOLATED_TESTS || 'all')
    .then((res) => {
      if (!res || res.status !== 'PASSED') process.exitCode = 1
    })
    .catch((err) => {
      console.error(sanitizeMessage(err?.message || 'Isolated test runner failed'))
      process.exitCode = 1
    })
}

module.exports = { runIsolatedTestsFromManagedRuntime, RESULTS_FILE }
