# Phase 41F.5 — Financial Reconciliation Guide

## 1. Integer-Paise Co-Payment & Deductible Precedence
1. Subtract `nonCoveredPaise` from `grossPaise` → `eligible`.
2. Subtract `deductiblePaise` (applied once) → `afterDeductible`.
3. Subtract `fixed` or `percent` co-payment → `netBeforeCap`.
4. Cap insurer share at `policy.availableCoveragePaise` → `estimatedInsurerPaise`.
5. `estimatedPatientPaise = grossPaise - estimatedInsurerPaise`.

## 2. Separation of Financial States
Estimated coverage, authorized coverage (`approvedCoveragePaise`), approved claim amount (`approvedPaise`), actual funds received (`settledPaise`), outstanding insurance receivable (`approvedPaise - settledPaise`), and patient responsibility (`patientResponsibilityPaise`) are strictly separated.

## 3. Remittance Allocation & Ledger Posting
`POST /api/v1/insurance/settlements/:id/allocate` locks both `InsuranceSettlement` and `InsuranceClaim` inside a MongoDB transaction, rejects over-allocation against either available remittance funds or unpaid approved balance (`409`), and writes a single immutable `LedgerEntry` with a deterministic `adjustmentReference`.

