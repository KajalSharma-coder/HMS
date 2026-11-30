# Backup and recovery

No backup job is scheduled or activated by this project. Use an isolated local database for rehearsal; never point rehearsal commands at an existing or production database.

## Recommended policy

For a production system, configure encrypted daily full backups plus point-in-time recovery where the MongoDB provider supports it. Retain daily recovery points for at least 30 days and monthly copies for 6–12 months, subject to legal, privacy, and cost review. Keep an encrypted off-account copy for critical deployments. Record an owner and recovery objectives (RPO/RTO) before launch.

## Backup

Use a dedicated backup identity and a restricted network path. Example with an explicitly isolated local source:

```powershell
mongodump --uri="mongodb://127.0.0.1:27017/careflow_hms_backup_source" --archive="careflow-hms.archive.gz" --gzip
```

Store the archive outside the repository in encrypted storage. Back up deployment configuration templates and versioned infrastructure configuration, but never `.env`, provider secrets, cookies, JWT keys, or unredacted logs. Store secrets separately in a secret manager and record only the secret references/version identifiers.

## Restore rehearsal (isolated target only)

Start a local MongoDB instance on a distinct test port and create a disposable target database, for example `careflow_hms_restore_drill`. Inspect the URI host and database before every restore. Restore to the target database name, never the source name:

```powershell
mongorestore --uri="mongodb://127.0.0.1:27018/careflow_hms_restore_drill" --archive="careflow-hms.archive.gz" --gzip --nsFrom="careflow_hms_backup_source.*" --nsTo="careflow_hms_restore_drill.*"
```

Verify collections and counts, required indexes, representative synthetic records, application read paths, and transaction capability against the isolated target. Record archive checksum, source timestamp, target URI/database, validation results, and elapsed recovery time. Remove the disposable target only after checking its exact local name and confirming it contains no other data.

## Recovery checklist

1. Declare incident owner and target recovery point; isolate compromised credentials if needed.
2. Identify the approved archive and verify its checksum and encryption key access.
3. Provision a new isolated MongoDB target with the required replica-set capability.
4. Restore into a new database/cluster; preserve the original source unchanged.
5. Verify indexes, document counts, tenant references, transactions, and application health.
6. Review privacy and integrity checks, then plan a controlled cutover with explicit approval.
7. Preserve incident and restore logs without secrets or patient payloads.

## Rehearsal status

No restore rehearsal was run in this phase because an isolated restore source/archive and disposable local MongoDB target were not provisioned. The commands above are a documented procedure, not evidence of a successful rehearsal.
