// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whether the person asked their device for less motion: scrolling then jumps, and nothing slides or counts up.
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** How a scroll the app starts should move. */
export const scrollMotion = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth');
