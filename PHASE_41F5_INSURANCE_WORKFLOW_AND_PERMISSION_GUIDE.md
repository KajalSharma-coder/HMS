# Phase 41F.5 — Insurance Workflow & Permission Guide

## 1. Claim Lifecycle
`draft -> documentation_pending -> ready_for_submission -> submitted -> under_review -> query_raised -> response_submitted -> approved / partially_approved / rejected -> appeal_pending -> settlement_pending -> partially_settled -> settled -> closed`
- Approval **never** marks a claim `settled`. Actual fund receipt via `POST /settlements/:id/allocate` is required.

## 2. Permissions Matrix
| Permission | Purpose | Default Predefined Roles |
| --- | --- | --- |
| `insurance:view` | View insurers, policies, cases, claims | `super_admin`, `hospital_admin`, `doctor`, `accountant` |
| `insurance:providers` | Manage insurer & TPA masters | `super_admin`, `hospital_admin` |
| `insurance:policies` | Register patient policies | `super_admin`, `hospital_admin` |
| `insurance:verify` | Record policy verification decisions | `super_admin`, `hospital_admin` |
| `insurance:create` | Register insurance cases | `super_admin`, `hospital_admin` |
| `insurance:preauth` | Pre-auth & enhancement tracking | `super_admin`, `hospital_admin` |
| `insurance:claims` | Create, submit & query claims | `super_admin`, `hospital_admin`, `accountant` |
| `insurance:adjudicate` | Record insurer adjudication & deductions | `super_admin`, `hospital_admin`, `accountant` |
| `insurance:settle` | Record insurer/TPA remittance settlements | `super_admin`, `hospital_admin`, `accountant` |
| `insurance:reconcile` | Allocate remittances to claims & ledger | `super_admin`, `hospital_admin`, `accountant` |
| `insurance:documents` | Manage claim document references | `super_admin`, `hospital_admin` |
| `insurance:reports` | Run unbounded financial reports | `super_admin`, `hospital_admin`, `accountant` |
| `insurance:manage` | Manage tariffs & payer agreements | `super_admin`, `hospital_admin` |

