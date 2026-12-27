# PHASE 44B.1A — Unified Persistent Medical File Storage Report

## 1. Architecture Overview
Careflow HMS now routes persistent file storage through the unified, provider-independent [persistentStorage.js](file:///c:/Users/amitk/Downloads/hms/backend/src/services/persistentStorage.js) service and [StoredFile.js](file:///c:/Users/amitk/Downloads/hms/backend/src/models/StoredFile.js) model, with [radiologyStorage.js](file:///c:/Users/amitk/Downloads/hms/backend/src/services/radiologyStorage.js) preserved as a backward-compatible wrapper.

### Supported Providers & Fail-Closed Behavior
- **`local`:** Permitted only in isolated local development/testing (`NODE_ENV !== 'production'` and non-cloud `HMS_DEPLOY_ENV`).
- **`s3` / `r2`:** Zero-dependency AWS Signature V4 client supporting Amazon S3, Cloudflare R2 (`https://<accountid>.r2.cloudflarestorage.com`), MinIO, and S3-compatible object stores.
- **Fail-Closed Cloud Guard:** In staging/production (`isCloudRuntime()`), `resolveStorageMode()` throws HTTP `503 STORAGE_NOT_CONFIGURED` if object storage is unconfigured—never silently falling back to ephemeral local disk.

## 2. Security Controls
- **Tenant & Patient Isolation:** Every `StoredFile` is scoped by `hospital`, `module`, and optional `patient`; all reads/deletes filter by `hospitalFilter(req)` and role-based module permissions (`MODULE_READ_PERMS` / `MODULE_WRITE_PERMS`), with Patient Portal downloads (`/api/v1/storage/portal/:slug/files/:fileId/download`) restricted to the authenticated patient's own documents.
- **Validation & Integrity:** Magic-byte signature detection (`%PDF-`, PNG, JPEG, WebP, DICOM), MIME matching, 15 MiB per-file limit, configurable per-hospital storage quota (`FILE_STORAGE_HOSPITAL_QUOTA_BYTES`, default 5 GiB), path traversal prevention, randomized UUID object keys, SHA-256 verification on upload & download, and orphan object cleanup if DB persistence fails.
- **Audit Events:** `storage.file.upload`, `storage.file.download`, `storage.file.presign`, `storage.file.delete`, `storage.portal_file.download`.

## 3. Required Environment Variables
```env
FILE_STORAGE_PROVIDER=s3          # or 'r2' for Cloudflare R2, 'local' for dev/test only
FILE_STORAGE_BUCKET=<bucket-name>
FILE_STORAGE_ENDPOINT=            # required for R2: https://<accountid>.r2.cloudflarestorage.com
FILE_STORAGE_REGION=us-east-1     # 'auto' for Cloudflare R2
FILE_STORAGE_ACCESS_KEY_ID=
FILE_STORAGE_SECRET_ACCESS_KEY=
FILE_STORAGE_FORCE_PATH_STYLE=true
FILE_STORAGE_HOSPITAL_QUOTA_BYTES=5368709120
```

## 4. Required Database Indexes (`StoredFile` / `storedfiles`)
- `{ fileId: 1 }` (unique)
- `{ storageKey: 1 }` (unique)
- `{ hospital: 1, module: 1, createdAt: -1 }`
- `{ hospital: 1, patient: 1, status: 1 }`
- `{ hospital: 1, status: 1, sizeBytes: 1 }`

Apply safely to staging:
```powershell
.\staging-module-indexes.ps1 -Module storage -Mode DryRun
.\staging-module-indexes.ps1 -Module storage -Mode Apply
```

## 5. Legacy File Migration (`migrateFilesToPersistentStorage.js`)
```powershell
node backend/src/scripts/migrateFilesToPersistentStorage.js --dry-run --allow-cloud
node backend/src/scripts/migrateFilesToPersistentStorage.js --apply --allow-cloud
node backend/src/scripts/migrateFilesToPersistentStorage.js --rollback --allow-cloud
```
Legacy source files (`BrandingAsset` documents) are preserved and never deleted automatically.

