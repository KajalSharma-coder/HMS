# Testing guide

## Local frontend

```powershell
cd frontend
npm run lint
npm run build
```

## Backend integration suite

The test guard refuses to connect unless `MONGODB_URI` exactly names the isolated local replica set at `127.0.0.1:27018`, database `careflow_hms_phase7_test`, replica set `hmsP7`, with no credentials. Start that disposable test replica set, then:

```powershell
cd backend
$env:MONGODB_URI = 'mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7'
npm test
```

The guard validates the server replica-set identity before the suite. Never point tests at production, Atlas, or the local development database. Payment and notification provider calls are expected to use mock/test mode. `npm run test:phase7` runs only the Phase 7 suite after the same guard.

## Phase 8 coverage notes

The repository has Node integration/unit tests for existing backend phases. It does not currently include browser automation, frontend component tests, security regression tests for every route, or responsive-device automation. The theme and layout presets are configuration-driven but have no dedicated automated UI tests yet. Manual acceptance should cover all roles, two separate synthetic hospitals, mobile viewport navigation, keyboard focus, light/dark/system modes, and portal branding.

## Workflow coverage

Use synthetic patient and hospital records only. Verify both allowed and rejected operations, invalid/expired OTPs, tenant-crossing identifiers, duplicate webhook IDs, refund transitions, notification consent/retry behavior, inventory stock invariants, date-boundary reports, CSV exports, and audit access. Capture test counts and skipped/blocked prerequisites in the release record; a build alone is not regression evidence.
