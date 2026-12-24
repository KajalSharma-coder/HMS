# Phase 45 — Frontend Build & Runtime Performance Report

**Build Tool:** Vite (Production Build)  
**Target:** `frontend/dist`

---

## 1. Bundle & Code-Splitting Metrics

- **Modules Transformed:** `2,960`
- **Production Build Time:** `3.85s`
- **Route-Level Code Splitting:** All major clinical, administrative, and commercial pages in `frontend/src/App.jsx` are lazy-loaded via `React.lazy(...)` + `Suspense`, keeping the initial public landing payload isolated from heavy internal dashboards.
- **i18n Bundle Optimization (`frontend/src/i18n/messages.js`):**
  - Removed 25 duplicate object keys flagged by `oxlint` (`eslint(no-dupe-keys)`).
  - `i18n` chunk size reduced from **`353.50 kB`** (`70.05 kB` gzip) to **`352.36 kB`** (`69.84 kB` gzip).

---

## 2. Playwright Observed Load Timings (`phase45_shots.mjs`)

| Route / View | Viewport | Before (`ms`) | After (`ms`) | Overflow |
|---|---|---:|---:|---|
| Public Landing (`public-desktop`) | `1440×900` | `4007` | `1252` | `false` |
| Public Landing (`public-mobile`) | `390×844` | `956` | `991` | `false` |
| Super Admin → AMC & Hosting | `1440×900` | — | — | `false` |
| Doctor Dashboard | `1440×900` | — | — | `false` |

---

## 3. Static Quality & Dependency Hygiene

- **`oxlint` (`npm run lint --prefix frontend`, 98 files):** `0` errors, `39` warnings (reduced from `69` warnings prior to Phase 45; zero rule suppressions added).
- **Production Dependencies (`npm audit --omit=dev`):** `0` vulnerabilities (unchanged from verified baseline `4b1e622`, no packages added or modified in Phase 45).

