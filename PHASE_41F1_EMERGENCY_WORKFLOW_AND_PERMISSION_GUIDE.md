# Phase 41F.1 — Emergency Workflow and Permission Guide

## Role Permission Matrix

| Permission | Super/Hospital Admin | Doctor | Nursing Staff | Receptionist | Ward Manager | Lab Staff | Pharmacist | Accountant |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `emergency:view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `emergency:create` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `emergency:triage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `emergency:clinical` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `emergency:beds` | ✓ | ✓ | ✓ | — | ✓ | — | — | — |
| `emergency:dispose` | ✓ | ✓ | — | — | — | — | — | — |
| `emergency:mlc` | ✓ | ✓ | — | — | — | — | — | — |
| `emergency:reports` | ✓ | ✓ | — | — | ✓ | — | — | ✓ |
| `emergency:manage` | ✓ | — | — | — | — | — | — | — |

## Validated Emergency Case State Machine

- `arrived` → `awaiting_triage`, `triaged`, `under_treatment`, `transferred`, `closed`
- `awaiting_triage` → `triaged`, `under_treatment`, `transferred`, `closed`
- `triaged` / `awaiting_assessment` / `under_treatment` / `under_observation` / `disposition_planned` → forward/observation transitions, `admitted`, `transferred`, `discharged`
- `admitted` / `transferred` / `discharged` → `closed`
- `closed` → terminal

Finalizing clinical outcomes (`admitted`, `transferred`, `discharged`, `closed`) requires `emergency:dispose`. Administrative roles cannot finalize clinical outcomes.

## Data Visibility & Field Stripping

- Users without `emergency:mlc`: `mlc` subdocument is stripped from API responses and `PATCH /mlc` returns `403`.
- Users without `emergency:clinical` / `emergency:triage` / `emergency:dispose`: `clinicalNotes`, `diagnosis`, `treatmentPlan`, `medicalHistory`, and clinical disposition summaries are stripped from API responses.

