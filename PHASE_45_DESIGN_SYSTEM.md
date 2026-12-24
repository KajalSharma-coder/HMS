# Phase 45 — Global Design System & UI Standards

**Scope:** `frontend/src/index.css`, `frontend/src/components/admin/SaasBillingPage.css`, and shared UI patterns across Careflow HMS.

---

## 1. Core Design Tokens (`frontend/src/index.css`)
- **Typography:** Clean enterprise sans-serif hierarchy with tabular numeric alignment for INR (`₹`) financial figures, invoice totals, and resource quotas.
- **Color System (`--cf-*` CSS variables):**
  - Primary brand teal (`#0d9488` / `#0f766e`) for primary actions, active navigation states, and clinical highlights.
  - Deep slate/navy (`#0f172a` / `#1e293b`) for headings, dark topbars, and high-contrast text.
  - Neutral surfaces (`#ffffff`, `#f8fafc`, `#f1f5f9`) with subtle `1px solid #e2e8f0` card borders.
  - Semantic status tones: Success (green), Warning (amber), Danger (red), Info (blue/slate).
- **Accessibility & Motion:**
  - Consistent `:focus-visible` outline for keyboard navigation across buttons, links, inputs, and selects.
  - `@media (prefers-reduced-motion: reduce)` disables non-essential transitions and animations.
  - `@media print` hides navigation chrome for clean document printing.

---

## 2. Enterprise SaaS & Table Component Standards (`SaasBillingPage.css`)
- **Form Controls (`.saas-input`, `.saas-select`):** Standardized `42px` control height, consistent border radius, above-input labels, and full-width grid alignment inside 2-column and 3-column form layouts.
- **Status Badges (`.saas-badge`):**
  - Compact pill geometry enforced via `width: fit-content; align-self: flex-start;` so badges never stretch inside flex table cells.
- **Dense Data Tables (`.saas-table`):**
  - Compact enterprise density (`padding: 9px 10px` headers, `padding: 10px` cells, `12.5px` font size) to fit 9-column commercial tables cleanly at `1440px` without clipping right-aligned `ACTIONS` columns.
  - Multi-attribute grouping (e.g., `Frequency & Validity`, `Base / GST / Total`, `Paid / Balance`, `Payment / Status`) keeps row heights balanced and scannable.
- **Cards & KPIs:** Equal-height KPI cards with clear primary value (`₹0.00`, `1 / 0`) and muted secondary breakdown caption.

