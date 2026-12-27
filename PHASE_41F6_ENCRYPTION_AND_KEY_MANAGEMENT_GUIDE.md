# PHASE 41F.6 — Encryption & Key Management Guide

## 1. Archive Format (`CFBK1` — AES-256-GCM)
Implemented in `backend/src/services/backupCrypto.js` using Node.js `node:crypto`:
- **Header:** 5-byte magic `CFBK1`
- **IV:** 12-byte (`96-bit`) cryptographically random `crypto.randomBytes(12)` per archive
- **Auth Tag:** 16-byte (`128-bit`) GCM authentication tag
- **Ciphertext:** AES-256-GCM encrypted `.archive.gz` payload
- **Integrity Hash:** SHA-256 computed over the complete encrypted `CFBK1` buffer

Any bit flip, truncation, or wrong key causes `decryptBuffer()` to throw `BACKUP_TAMPERED` or `BACKUP_CORRUPTED`.

## 2. Key Requirements & Fail-Closed Behavior
- **`BACKUP_ENCRYPTION_KEY`:** Must decode to **exactly 32 bytes (256 bits)** — provided either as 64 hex characters or 44-character base64.
- **`BACKUP_ENCRYPTION_KEY_ID`:** Optional operator label (defaults to first 12 hex chars of SHA-256 of the key).
- **Fail-Closed:** Missing or malformed `BACKUP_ENCRYPTION_KEY` throws HTTP `503` (`BACKUP_ENCRYPTION_KEY_MISSING` / `BACKUP_ENCRYPTION_KEY_INVALID`). No fallback or hardcoded key exists.
- **Key Storage:** Store `BACKUP_ENCRYPTION_KEY` in a separate password manager / KMS secret store from the database host and backup archive destination. Never commit `.env` or keys to Git.

