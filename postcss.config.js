// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tailwind v4 through PostCSS, so the Vite config stays untouched. Preflight is not imported: app.css owns the base.
export default { plugins: { '@tailwindcss/postcss': {} } };
