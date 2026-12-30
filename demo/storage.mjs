// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The browser's storage for the demo: in memory, so what a visitor types or chooses is gone when the page closes.
class MemoryStorage {
  getItem(key) {
    return Object.hasOwn(this, key) ? this[key] : null;
  }
  setItem(key, value) {
    this[key] = String(value);
  }
  removeItem(key) {
    delete this[key];
  }
  clear() {
    for (const key of Object.keys(this)) delete this[key];
  }
  key(index) {
    return Object.keys(this)[index] ?? null;
  }
  get length() {
    return Object.keys(this).length;
  }
}

for (const name of ['localStorage', 'sessionStorage']) {
  Object.defineProperty(window, name, { configurable: true, value: new MemoryStorage() });
}

// A visitor sees all of it: Advanced, with every page on its Everything view. A new install starts Simple.
const PAGES = ['accounts', 'cash-flow', 'investments', 'planning'];
localStorage.setItem('olvos-detail', 'advanced');
localStorage.setItem('olvos-overview-preset', 'all');
localStorage.setItem('olvos-page-layouts', JSON.stringify(Object.fromEntries(PAGES.map(p => [p, { preset: 'all' }]))));
