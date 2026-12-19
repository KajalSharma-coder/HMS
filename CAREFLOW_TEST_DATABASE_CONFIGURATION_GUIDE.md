# Careflow HMS — Test Database Configuration Guide

## Current Blocker

Running `npm test --workspace=backend` invokes `backend/test/guard.js`, which blocks execution when no isolated test MongoDB URI is configured:

```text
Isolated test database is not configured: set HMS_TEST_MONGODB_URI (with a dedicated restricted test user and approved test database) or local hmsP7 MONGODB_URI
```

## Why This Guard Exists

The guard prevents accidental execution of destructive test fixtures (`dropDatabase`, synthetic seed/cleanup) against development (`careflow_hms_dev`), staging (`careflow_hms_staging`), or production databases. Additionally, several workflow suites (`phase20`, `phase21`, `phase22`, `phase23`, `phase24`, `phase25`) use Mongoose multi-document transactions (`session.withTransaction`), which require a **MongoDB Replica Set** (standalone `mongod` instances do not support transactions).

## Recommended Setup Options

### Option A — Dedicated Atlas Test Cluster/Database (Recommended for CI & Staging Parity)
1. Create a dedicated test database (e.g., `careflow_hms_test`) on MongoDB Atlas with a dedicated restricted user (`readWrite` on `careflow_hms_test` only).
2. Add `HMS_TEST_MONGODB_URI` to your local `.env` (never commit `.env` to Git):
   ```env
   HMS_TEST_MONGODB_URI=mongodb+srv://<test_user>:<test_password>@<cluster>.mongodb.net/careflow_hms_test?retryWrites=true&w=majority
   ```
3. Ensure your current IP is allowlisted (`npm run atlas:connect` for local dev).
4. Run the full suite:
   ```bash
   npm test --workspace=backend
   ```

### Option B — Local Single-Node Replica Set (Offline / Local CI)
1. Start local `mongod` with `--replSet rs0`:
   ```bash
   mongod --replSet rs0 --dbpath C:\data\db-test --port 27018
   ```
2. Initialize the replica set once in `mongosh`:
   ```javascript
   rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27018" }] })
   ```
3. Set `HMS_TEST_MONGODB_URI` in `.env`:
   ```env
   HMS_TEST_MONGODB_URI=mongodb://127.0.0.1:27018/careflow_hms_test?replicaSet=rs0
   ```
4. Run `npm test --workspace=backend`.

## Non-DB Unit & Security Suites (No MongoDB Required)

While `HMS_TEST_MONGODB_URI` is unconfigured, the 12 non-DB unit/HTTP/security suites (including `backend/test/phase41b.security.test.js`) can be executed directly with `NODE_ENV=test`:

```bash
node scripts/run-env.mjs NODE_ENV=test -- node --test backend/test/phase41b.security.test.js
```
