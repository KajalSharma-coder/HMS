# Phase 41F.5 — External Insurance Integration Guide

## Current Status
Careflow HMS currently operates in **manual tracking mode** (`externalInsurerIntegrationStatus: 'manual_mode_no_external_api_configured'`). No real patient data is transmitted externally, and no PM-JAY, government portal, TPA, or insurer API interoperability is claimed.

## Future Adapter Interface
When authorized credentials and partner contracts are executed, implement an adapter behind the existing Insurance routes covering:
1. Policy verification (`POST /policies/:id/verify` source callback).
2. Pre-authorization & enhancement submission.
3. Electronic claim submission & status polling.
4. Signed webhook ingestion for queries, adjudication, and remittance advice.

