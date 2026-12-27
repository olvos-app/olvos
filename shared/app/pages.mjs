// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every page, declared once: its address, its place in the sidebar and how it behaves. Routes, the sidebar, the pages
// that can be hidden and the assistant's view of a page all come from this list. docs/extending.md: adding a page.

/**
 * @typedef {object} PageSpec
 * @property {string} slug The page's key and its address, #/<slug>: its label in common.json (pages), and how
 *   preferences name it.
 * @property {'money' | 'explore'} [group] Its group in the sidebar; none for Overview, Sources and the rest.
 * @property {boolean} [optional] Whether it can be hidden from the menu (Settings, Display, Pages).
 * @property {boolean} [sub] Whether its address takes a second part (#/<slug>/<sub>): a source, an asset, a tab.
 * @property {boolean} [tabbed] Whether that second part is one of the page's own tabs, so no way back is shown.
 * @property {boolean} [periodic] Whether the reporting period applies to it.
 * @property {string} [view] What the assistant is told is open, on pages about the person's money.
 */

/** In the sidebar's order. */
export const PAGES = /** @type {const} */ ([
  { slug: 'overview', periodic: true, view: 'overview' },
  { slug: 'cash-flow', group: 'money', optional: true, sub: true, periodic: true, view: 'cashflow' },
  { slug: 'assets', group: 'money', optional: true, sub: true, view: 'assets' },
  { slug: 'investments', group: 'money', optional: true, sub: true, periodic: true, view: 'investments' },
  { slug: 'planning', group: 'money', optional: true, sub: true, tabbed: true, view: 'planning' },
  { slug: 'markets', group: 'explore', optional: true, sub: true, view: 'markets' },
  { slug: 'tools', group: 'explore', optional: true, sub: true, tabbed: true },
  { slug: 'sources' },
  { slug: 'assistant' },
  { slug: 'settings', sub: true },
]);

/**
 * The page at `slug`, or undefined.
 * @param {string} slug
 * @returns {PageSpec | undefined}
 */
export const pageSpec = slug => PAGES.find(page => page.slug === slug);

// Saved preferences may name a page by its English label.
const FORMER_NAMES = {
  Overview: 'overview',
  Investments: 'investments',
  Markets: 'markets',
  'Cash flow': 'cash-flow',
  'Accounts & assets': 'assets',
  Planning: 'planning',
  Tools: 'tools',
  Sources: 'sources',
  Assistant: 'assistant',
  Settings: 'settings',
};

/**
 * A saved page choice as a page's slug: a slug stays, a former name becomes its slug, anything else is ''.
 * @param {unknown} value
 * @returns {string}
 */
export function pageKey(value) {
  if (typeof value !== 'string') return '';
  if (pageSpec(value)) return value;
  return Object.hasOwn(FORMER_NAMES, value) ? FORMER_NAMES[value] : '';
}

/** Pages that can be hidden from the menu, in their usual order. */
export const OPTIONAL_PAGES = PAGES.filter(page => page.optional).map(page => page.slug);

/**
 * `order` as a clean order over `pages`: former names read as slugs, unknown ones dropped, each once, the rest
 * appended in their usual order.
 */
export function orderPages(order, pages) {
  const seen = new Set();
  const result = [];
  for (const saved of Array.isArray(order) ? order : []) {
    const name = pageKey(saved);
    if (pages.includes(name) && !seen.has(name)) {
      seen.add(name);
      result.push(name);
    }
  }
  for (const name of pages) if (!seen.has(name)) result.push(name);
  return result;
}

/**
 * The sidebar's groups: the person's own money, then the rest of the world. Overview leads and Sources closes, outside
 * any group.
 */
export const PAGE_GROUPS = ['money', 'explore'].map(id => ({
  id,
  pages: PAGES.filter(page => page.group === id).map(page => page.slug),
}));

/**
 * The groups with their pages in the person's `order`; pages not in `order` are left out.
 * @param {string[]} order
 * @returns {{ id: string, pages: string[] }[]}
 */
export function groupPages(order) {
  return PAGE_GROUPS.map(group => ({ id: group.id, pages: order.filter(name => group.pages.includes(name)) }));
}

/**
 * The pages in sidebar order: group by group, each group in the person's order.
 * @param {string[]} order
 * @returns {string[]}
 */
export function sidebarOrder(order) {
  return groupPages(order).flatMap(group => group.pages);
}

/**
 * `name` swapped with its neighbour in the same group, one step up (-1) or down (1); at a group's edge, unchanged.
 * @param {string[]} order
 * @param {string} name
 * @param {number} step
 * @returns {string[]}
 */
export function moveInGroup(order, name, step) {
  const group = PAGE_GROUPS.find(g => g.pages.includes(name));
  if (!group) return order;
  const members = order.filter(page => group.pages.includes(page));
  const other = members[members.indexOf(name) + step];
  if (!other || step === 0) return order;
  return order.map(page => (page === name ? other : page === other ? name : page));
}
