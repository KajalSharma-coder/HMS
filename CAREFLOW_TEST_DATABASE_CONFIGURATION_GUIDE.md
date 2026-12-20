# Careflow HMS — Test Database Configuration Guide

## Overview

`npm test --workspace=backend` invokes `backend/test/guard.js` (`backend/src/config/testTarget.js`), which prevents destructive tests from running against `careflow_hms_dev`, `careflow_hms_staging`, or `careflow_hms_prod`. Multi-document transaction suites (`phase20`–`phase25`, `phase41c`) require a **MongoDB Replica Set**.

## Verified Local Replica Set Setup (Windows PowerShell)

`backend/src/config/testTarget.js` explicitly supports an isolated local replica set (`hmsP7`) on `127.0.0.1:27018` with database `careflow_hms_phase7_test`.

### 1. Start Isolated Local Replica Set
```powershell
New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\careflow-test-db\hmsP7" | Out-Null
& "C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe" --replSet hmsP7 --bind_ip 127.0.0.1 --port 27018 --dbpath "$env:LOCALAPPDATA\careflow-test-db\hmsP7"
```

### 2. Initialize Replica Set (First Run Only)
```powershell
node -e "const m=require('mongoose');(async()=>{await m.connect('mongodb://127.0.0.1:27018/admin?directConnection=true');console.log(await m.connection.db.admin().command({replSetInitiate:{_id:'hmsP7',members:[{_id:0,host:'127.0.0.1:27018'}]}}));await m.disconnect()})()"
```

### 3. Run Full Backend Regression Suite
Use the automated `scripts/test-backend.mjs` runner (verifies port `27018`, runs `guard.js`, sets isolated `hmsP7` env vars, and runs suites sequentially):
```powershell
node scripts/test-backend.mjs
```
Or run specific suites:
```powershell
node scripts/test-backend.mjs backend/test/phase41d.reliability.test.js
```

## Option B — Dedicated Atlas Test Cluster/Database (CI)
1. Create a dedicated test database (`careflow_hms_test`) with a restricted `readWrite` test user whose username includes `test`.
2. Set `HMS_TEST_MONGODB_URI` in CI secrets and ensure `MONGODB_URI` is unset.
