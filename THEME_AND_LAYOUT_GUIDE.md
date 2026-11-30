# Theme and layout guide

## Phase 8A server governance

The frontend and backend read the same approved catalog from `shared/appearance-presets.json`. Super Admin configuration is stored in the singleton `PlatformSettings` document through `GET/PUT /api/v1/hospitals/platform/appearance`; it controls the default theme/layout/language and enabled theme/layout IDs. Hospital configuration lives under `Hospital.settings.appearance`, through `GET/PUT /api/v1/hospitals/:id/appearance`. The API rejects IDs outside the enabled catalog, scopes Hospital Admin writes to their own hospital, falls back to platform defaults for stale configuration, and records changes in `AuditLog`.

Theme and layout selections and the hospital default language persist server side. Individual display mode and personal language persist in browser storage. Super Admin manages the platform default and allowed presets; a hospital administrator applies choices for their own hospital.

## Branding and locale status

Hospital Admin branding is managed at the Hospital Branding page. PNG/JPEG uploads are limited to 2 MB and 4 megapixels, structurally parsed (PNG CRC and decompressed scanlines; JPEG frame/scan markers), assigned UUID filenames, and stored in `UPLOAD_DIR` (default `backend/uploads/hospitals`). SVG and arbitrary URLs are not accepted by this UI/API. Keep `UPLOAD_DIR` on a private persistent volume. Replaced files are retained so invoice snapshots can continue to resolve their original logo. Invoice hospital branding fields are immutable snapshots.

English/Hindi dictionaries cover the patient portal, login, workspace navigation/home, appearance settings, and branding page. The selected portal language is persisted per hospital slug and otherwise falls back to the hospital default. The current dictionary and formatter tests verify key parity and Hindi number/date formatting. **Translation of all legacy admin module forms, tables, reports, notifications, dialogs, and validation messages is still incomplete.** Clinical/patient-entered values remain untouched.

The frontend preset catalog adapter is `frontend/src/customization/presets.js`; the canonical catalog is `shared/appearance-presets.json`. `CustomizationContext` validates local IDs before applying CSS variables and synchronizes managed theme/layout choices with the API. Components remain shared; presets do not introduce executable configuration or separate page implementations.

There are ten color themes and five layout presets. CSS variables cover primary, secondary, accent, background, surface, text, and border colors. Layout CSS controls compact, top navigation, minimal, and spacious arrangements. Server approved IDs and hospital choices persist in MongoDB. Individual display mode and language preferences persist in browser storage.

The settings gallery is available to super admins and hospital admins. Super Admin controls platform defaults and which presets hospitals can choose. Hospital branding and selected theme colors are shared with the patient portal. Language selection changes the portal, login, workspace shell/home and settings/branding pages, but does not yet translate all legacy frontend module labels. The portal persists patient language per hospital slug and falls back to the configured hospital default.

To add a preset, add a validated plain object to the catalog, then use CSS variables or layout classes. Do not store HTML, JavaScript, CSS text, or arbitrary URLs in customization values. Review color contrast and narrow-screen behavior before enabling a preset.
