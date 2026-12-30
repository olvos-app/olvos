// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The sample can't convert money once its built-in exchange rates are too old. The website is rebuilt daily, so a
// reload brings a newer one; when it doesn't, the demo says so instead of showing broken figures.
import '@fontsource-variable/manrope/wght.css';
import '../src/styles/index.css';

import { buttonVariants } from '../src/components/ui/primitives/button';
import { cn } from '../src/lib/cn';

/** When the built-in rates stop being usable; null in a build without any (demo/vite.config.ts). */
declare const DEMO_EXPIRES: number | null;
const LOOK_EVERY = 10 * 60_000;

const expired = () => DEMO_EXPIRES !== null && Date.now() > DEMO_EXPIRES;

const SCREEN = `
  <div class="auth-screen">
    <main class="auth-card">
      <h1>This sample is out of date</h1>
      <p>Its exchange rates are more than a week old, so its figures would be wrong. Reload to look for a newer one.</p>
      <button type="button" class="${cn(buttonVariants({ variant: 'primary', size: 'lg' }))}">Reload</button>
      <a class="${cn(buttonVariants({ variant: 'link' }))}" href="/#run" target="_top">Install Olvos</a>
    </main>
  </div>`;

/** Shows the notice and returns true when this build is too old; else watches a tab that is left open. */
export function stopIfExpired() {
  if (expired()) {
    document.getElementById('root')!.innerHTML = SCREEN;
    document.querySelector('#root button')!.addEventListener('click', () => window.location.reload());
    return true;
  }
  const look = () => {
    if (expired()) window.location.reload();
  };
  window.setInterval(look, LOOK_EVERY);
  document.addEventListener('visibilitychange', look);
  return false;
}
