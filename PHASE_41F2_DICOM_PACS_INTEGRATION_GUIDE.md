# Phase 41F.2 — DICOM & PACS Integration Guide

## 1. Current Implementation (Phase 41F.2)
- **Storage Architecture:** Binary files are **never** stored inside MongoDB documents. Metadata lives in `RadiologyImageAsset`; files are stored in a private directory (`RADIOLOGY_STORAGE_DIR`, defaulting to `.private_radiology_assets/<hospitalId>/<storageKey>`).
- **Accepted Formats (Magic-Byte Verified):**
  - `application/dicom` — 128-byte preamble + ASCII `DICM` at offset 128.
  - `image/jpeg` — `FF D8 FF`
  - `image/png` — `89 50 4E 47 0D 0A 1A 0A`
  - `application/pdf` — `%PDF-`
- **Security Controls:**
  - 25 MB maximum upload size per file.
  - SHA-256 content hash recorded in `RadiologyImageAsset.sha256`.
  - Authenticated streaming endpoint (`GET /api/v1/radiology/images/:assetId/stream`) enforces tenant isolation (`404` on cross-hospital access) and sets `X-Content-Type-Options: nosniff`.
  - Path traversal prevention via server-generated UUID storage keys.

## 2. Production Storage & Cloud Ephemeral Filesystem Notice
On ephemeral PaaS hosts (such as Render Free/Standard without a persistent disk), local `.private_radiology_assets` storage does **not** survive container restarts/redeploys. For production deployment, configure an object storage adapter (e.g., S3-compatible bucket with private ACL, SSE encryption, and short-lived pre-signed URLs) behind the same `RadiologyImageAsset.storageKey` contract.

## 3. Future External PACS / DICOMweb Roadmap
To connect live hospital imaging modalities and PACS viewers in a subsequent phase:
1. **STOW-RS (Store Over the Web):** Receive incoming studies from CT/MRI/X-ray modalities and register `RadiologyImageAsset` metadata with `dicomMeta.studyInstanceUidHash`.
2. **QIDO-RS (Query):** Match studies to `RadiologyRequest.requestNumber` / Accession Number.
3. **WADO-RS (Retrieve):** Stream rendered frames or full instances into an embedded OHIF/Cornerstone viewer.
4. **HL7 v2 / FHIR `ImagingStudy`:** Bidirectional order (ORM^O01) and finalized report (ORU^R01) sync.

> **Disclaimer:** Phase 41F.2 does **not** claim live external PACS interoperability or clinical diagnostic certification of the browser file viewer.

