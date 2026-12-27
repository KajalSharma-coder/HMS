# Phase 41E — Design System Guide

**Scope:** Internal hospital workspace, dashboards, drawers, forms, tables, and Patient Portal (preserving the luxury dark navbar/footer public website untouched).

## 1. Color & Semantic Tokens (`frontend/src/index.css`)

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--cf-primary` | `#087E8B` | Primary actions, active indicators, focus rings |
| `--cf-primary-hover` | `#066772` | Hover state for primary controls |
| `--cf-primary-soft` | `#E6F4F5` | Subtle active pill / highlight backgrounds |
| `--cf-bg` | `#F7F9FC` | Application canvas background |
| `--cf-surface` | `#FFFFFF` | Cards, tables, modals, drawers |
| `--cf-surface-muted` | `#F1F5F9` | Secondary headers, subtle table stripes, inputs |
| `--cf-border` | `#E2E8F0` | Hairline dividers and card outlines |
| `--cf-text` | `#182230` | Primary high-contrast body text |
| `--cf-text-muted` | `#526071` | Secondary labels, helper text, timestamps |
| `--cf-success` | `#1B7A4B` | Completed, verified, active, paid states |
| `--cf-warning` | `#9A6700` | Pending, awaiting review, low stock |
| `--cf-danger` | `#B42318` | Errors, rejected, cancelled, critical alerts |

## 2. Radius & Focus Tokens

- `--cf-radius-sm`: `6px` (badges, inputs, small buttons)
- `--cf-radius-md`: `10px` (cards, dropdowns, panels)
- `--cf-radius-lg`: `14px` (modals, drawers, hero containers)
- `--cf-focus-ring`: `2px solid #087E8B` with `outline-offset: 2px` applied globally on `a`, `button`, `input`, `select`, `textarea`, and `[tabindex]`.

## 3. Currency & Localization Rules (`CF-AUDIT-036`)

- All monetary values in hospital admin modules (`AdmissionDischargePage.jsx`, `AccountsPage.jsx`, `Phase4AdminPage.jsx`) read `const currency = user?.hospital?.settings?.currency || 'INR'` and format via `formatCurrency(amount, language, currency)`.
- No hardcoded `'INR'` or `'₹'` literals remain in those three modules.
- Bilingual EN/HI keys added to `frontend/src/i18n/messages.js` (`Daily charges`, `Free`), passing all 13/13 frontend i18n tests.

## 4. Print Styles

`@media print` hides `.sidebar`, `.topbar`, `.mobile-bottom-nav`, `.no-print`, `.modal-actions`, `.drawer-actions`, and `.portal-bottom-nav`, resets backgrounds to white/black, and expands `.main-shell` / `.portal-shell` to `max-width: 100%` for clean receipt, lab report, and discharge summary printing.

## 5. Motion Preferences

`@media (prefers-reduced-motion: reduce)` collapses animation and transition durations across the app for motion-sensitive users.

