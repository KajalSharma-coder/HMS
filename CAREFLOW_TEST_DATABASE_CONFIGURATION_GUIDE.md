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
Run sequentially (`--test-concurrency=1`) so DB-backed suites do not race on shared collections:
```powershell
Remove-Item Env:HMS_TEST_MONGODB_URI -ErrorAction SilentlyContinue
$env:MONGODB_URI="mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7"
$env:NODE_ENV="test"
$env:JWT_SECRET="careflow-hms-local-test-jwt-secret-min-32-chars"
node backend/test/guard.js
node --test --test-concurrency=1 backend/test/*.test.js
```

## Option B — Dedicated Atlas Test Cluster/Database (CI)
1. Create a dedicated test database (`careflow_hms_test`) with a restricted `readWrite` test user whose username includes `test`.
2. Set `HMS_TEST_MONGODB_URI` in CI secrets and ensure `MONGODB_URI` is unset.
