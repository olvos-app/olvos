// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Browser entry point: fonts, styles and the app itself.
// Manrope, served from this server (no font CDN): Latin and Greek glyphs, with tabular figures for numbers.
import '@fontsource-variable/manrope/wght.css';
import './styles/index.css';

import { createRoot } from 'react-dom/client';

import { App } from './app/App';
import { storedLanguage } from './app/preferences';
import { CrashScreen } from './components/ui/CrashScreen';
import { applyLanguage } from './i18n';
import { servedPage } from './lib/api';
import { APP, DEMO } from './lib/server';
import { followSystemTextSize } from './lib/textsize';

// A tab left open across an update asks for page files that no longer exist: reload once to get the new ones,
// never in a loop when a file is still missing after the reload.
window.addEventListener('vite:preloadError', async () => {
  // Offline the files can't come, and a reload would leave the app for the browser's error page: once back online,
  // the page asks for them again by itself.
  // The browser may not have noticed yet that the connection is gone, so the server is asked first.
  if (!navigator.onLine || !(await servedPage())) return;
  try {
    // A reload within the last 30 seconds didn't help; an older one was for another update.
    const last = Number(sessionStorage.getItem('olvos-reloaded-for-files')); // convention: allow storage (a mark for this tab)
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem('olvos-reloaded-for-files', String(Date.now())); // convention: allow storage
  } catch {
    return; // without a place to note it, staying put is safer than a loop
  }
  window.location.reload();
});

// The phone's own text size applies from the first screen on, the lock and sign-in included.
followSystemTextSize();

// The language loads before the first render so English never flashes; English is bundled and the fallback.
void applyLanguage(storedLanguage())
  .catch(() => {})
  .finally(() =>
    createRoot(document.getElementById('root')!).render(
      <CrashScreen>
        <App />
      </CrashScreen>,
    ),
  );

// The phone's Back, asked by the app shell before it goes back a page: whatever is open on top is closed first, as
// Escape does. Something that stays open after being asked once is skipped next time, so Back is never swallowed.
// Defined in every build so it can be tested in a browser.
{
  let asked: Element | null = null;
  (window as unknown as { olvosBack: () => boolean }).olvosBack = () => {
    const open = [
      ...document.querySelectorAll('[role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]'),
    ].at(-1);
    // A dialog guarding typed work always gets Back: it closes if nothing was typed, or asks (and while it asks, Back
    // waits for the answer). It's never taken as having declined, so Back can't go past it and lose the typing.
    if (open?.hasAttribute('data-guarded')) {
      if (!open.querySelector('.dialog-discard')) {
        const within = open.contains(document.activeElement) ? document.activeElement : open;
        (within ?? open).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      }
      return true;
    }
    if (!open || open === asked) {
      asked = null;
      return false;
    }
    // Still there a moment later: it declined, and the next Back goes past it.
    window.setTimeout(() => (asked = open.isConnected ? open : null), 400);
    // Dispatched from the focused element inside it, else its first field, else itself, so the key bubbles through
    // every handler that could close it (the search listens on its own field).
    const within = open.contains(document.activeElement)
      ? document.activeElement
      : open.querySelector('input, textarea');
    (within ?? open).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  };
}

// The built web app opens offline (public/sw.js keeps its own files, never data); the phone app carries its files,
// and the demo is part of the website.
// Not while developing, where files change on every save.
if (import.meta.env.PROD && !APP && !DEMO && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
