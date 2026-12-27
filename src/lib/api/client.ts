// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The request core: sessions, the household view, the read cache and `api()`, the only place the browser makes requests.
import { i18n } from '../../i18n';
import { native } from '../native';
import { APP, authHeader, serverAddress, serverUrl, setAppToken } from '../server';

// Who this page is for (the server and the person signed in there), from the last look at the sign-in state.
let identity: string | null = null;
let person: string | null = null;
/** Notes who is signed in. True when this page is someone else's: nothing it holds may be shown to them. */
export function signedInAs(id: string) {
  const now = `${serverAddress()}\n${id}`;
  if (identity !== null && identity !== now) return true;
  identity = now;
  person = id;
  return false;
}
/**
 * Who a request is meant for, so that one from a tab still open for the last person is refused, read or write, once
 * someone else is signed in. The phone app's session is this page's own, and no other tab can change it.
 */
export const personHeader = (): Record<string, string> => (!APP && person ? { 'X-Olvos-Person': person } : {});
/** Someone else is signed in since this page read who is: look again. */
export function personChanged(data: { data?: { reason?: string } }) {
  if (data?.data?.reason === 'person') window.dispatchEvent(new Event('olvos:person-changed'));
}

/** A request found no valid session (expired, or signed out on another device): show the sign-in screen. */
export function signedOut(response: Response, data: { signIn?: boolean }) {
  if (response.status === 401 && data?.signIn) window.dispatchEvent(new Event('olvos:signed-out'));
}

/*
 * Read cache, so a revisited page shows its last figures instead of a skeleton. Reads live five minutes; one over
 * 30 seconds old is shown and refetched quietly. Any non-read request starts a new epoch, so nothing shown predates it.
 */
const READS = new Set([
  'investment-history/derived',
  'lots',
  'transactions',
  'cashflow',
  'cashflow/months',
  'cashflow/explain',
  'spending',
  'spending/months',
  'spending/places',
  'recurring',
  'recurring/candidates',
  'forecast',
  'runway',
  'paydays',
  'fx/series',
  'categories',
  'categories/groups',
  'oneoffs',
  'paybacks',
  'review',
  'inbox',
  'changes',
  'matches',
  'budgets',
  'events',
  'goals',
  'goals/likely',
  'plan',
  'plan/actual',
  'holdings/entries',
  'holdings/feeds',
  'insights',
  'networth/changes',
  'history',
  'returns',
  'contributions',
  'benchmark',
  'dividends',
  'risk',
  'fees',
  'journal',
  'reports/run',
  'reports/flow',
  'reports/year',
  'reports/months',
  'reports/saved',
  'planning/projection',
  'planning/events',
  'planning/past-markets',
  'timeline/notes',
  'review/month',
  // Read with a body but changing nothing: kept, so opening Markets doesn't forget them.
  'markets/news',
  'markets/signals',
  // A listing's public facts: the same answer for every card on a page that shows them.
  'markets/facts',
  'markets/signals/followed',
  'journal/after',
  'instruments',
  'funds/overlap',
  'markets/chart',
  'markets/details',
  'markets/calendar',
  'markets/held',
  'markets/spark',
  'holdings/prices',
  'plan/followed',
  'reports/tax',
  'transactions/payback/options',
  'categories/similar',
  'categories/auto',
  'assistant/providers',
  'assistant/models',
  'classifications',
  'allocation',
  'allocation/strategies',
  'limits',
  'fx',
  'settings',
  'reconciliation',
  // Not cached: sources (live sync status), alerts, the workspace itself.
]);
/** Questions with a body whose answer isn't kept (each is its own), and which change nothing: no read is forgotten. */
const ASKS = new Set([
  // Conversations change as an answer streams in, outside this cache's sight: always asked afresh.
  'assistant/threads',
  'assistant/thread',
  'markets/search',
  // A person's chart drawings: no figure is worked out from them.
  'markets/drawings',
  'markets/drawings/save',
  'fx/quote',
  'categories/rules/preview',
  'import/preview',
  'import/compare',
  'export/all',
  'export/tax',
  'export/transactions',
  'holdings/feed/test',
  // Interface choices saved for the person: no figure is worked out from them, and a save lands at any moment (shortly
  // after a choice), so forgetting the reads would drop an answer being renewed behind the page.
  'preferences',
]);
const KEEP_MS = 5 * 60_000;
const FRESH_MS = 30_000;
const KEEP_MOST = 100;
const cache = new Map<string, { at: number; epoch: number; data: unknown }>();
/** Keeps an answer as the newest, and drops those no longer usable, then the oldest beyond `KEEP_MOST`. */
function keep(key: string, data: unknown) {
  const now = Date.now();
  cache.delete(key);
  cache.set(key, { at: now, epoch, data });
  for (const [other, entry] of cache) {
    if (entry.epoch !== epoch || now - entry.at >= KEEP_MS || cache.size > KEEP_MOST) cache.delete(other);
  }
}
/** How many answers are held in memory. */
export const keptReads = () => cache.size;
const pending = new Map<string, Promise<unknown>>();
const asking = new Map<string, Promise<unknown>>();
let epoch = 0;
/** What an answer belongs to: a server and a household view. A page is only ever one person's (`signedInAs`). */
const scope = () => `${serverAddress()}\n${householdView}`;
const readKey = (path: string, body: unknown) =>
  READS.has(path.split('?')[0]) ? `${scope()}\n${path}\n${JSON.stringify(body ?? null)}` : null;

// A kept answer renewed in the background tells listeners (the data provider) to read again; renewals landing
// together are announced once.
const renewedListeners = new Set<() => void>();
let renewedTimer: number | undefined;
function announceRenewed() {
  window.clearTimeout(renewedTimer);
  renewedTimer = window.setTimeout(() => renewedListeners.forEach(listener => listener()), 150);
}
/** Be told when a read answered from memory has since been renewed with something different. */
export function onReadsRenewed(listener: () => void) {
  renewedListeners.add(listener);
  return () => void renewedListeners.delete(listener);
}

// A card that sums up others' figures is told when something was saved, so it reads again as they do.
const savedListeners = new Set<(path: string) => void>();
/** Be told the path of each change sent from this page, once it has answered (or failed). */
export function onSaved(listener: (path: string) => void) {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}

/** Forget every cached read: after a change made elsewhere (a sync finishing, a restore). */
export function invalidateReads() {
  epoch++;
}

/** The cached answer to a read, if one from this epoch is still kept: coming back to a page shows it at once. */
export function peek<T>(path: string, body?: unknown): T | undefined {
  const key = readKey(path, body);
  const hit = key ? cache.get(key) : undefined;
  return hit && hit.epoch === epoch && Date.now() - hit.at < KEEP_MS ? (hit.data as T) : undefined;
}

/**
 * The admin's view of a household: everyone's accounts ('household', the default) or only their own part ('me'),
 * kept per browser. Members always see their own and joint accounts; the server decides that, not this.
 */
export type HouseholdView = 'household' | 'me';
let householdView: HouseholdView = (() => {
  try {
    // Read before the first request, outside React, so it can't wait for the preferences provider.
    return localStorage.getItem('olvos-view') === 'me' ? 'me' : 'household'; // convention: allow storage
  } catch {
    return 'household';
  }
})();
export const getHouseholdView = () => householdView;
const viewListeners = new Set<() => void>();
/** Follow changes of the view (for useSyncExternalStore). */
export function onHouseholdView(listener: () => void) {
  viewListeners.add(listener);
  return () => viewListeners.delete(listener);
}
/** Switch the view; every cached read belonged to the other one. */
export function setHouseholdView(view: HouseholdView) {
  householdView = view;
  viewListeners.forEach(listener => listener());
  try {
    localStorage.setItem('olvos-view', view); // convention: allow storage (read above, before any request)
  } catch {
    // private window: the choice lasts for this visit
  }
  cache.clear();
  epoch++;
}
/** The header that carries the view with every request. */
export const viewHeader = (): Record<string, string> => (householdView === 'me' ? { 'X-Olvos-View': 'me' } : {});

/** JSON request to the local Olvos server. GET without a body, POST with one. Reads are cached (see above). */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const key = readKey(path, body);
  if (!key) {
    // Simultaneous identical reads (the sources list, the alerts) share one request in flight.
    if (body === undefined) {
      // Only within one epoch: a read begun before a save doesn't answer one begun after it.
      const asked = `${scope()}\n${path}\n${epoch}`;
      const underway = asking.get(asked);
      if (underway) return underway as Promise<T>;
      const job = request<T>(path).finally(() => asking.delete(asked));
      asking.set(asked, job);
      return job;
    }
    try {
      return await request<T>(path, body);
    } finally {
      // A change, or a failed save conflict: earlier reads may be out of date either way.
      if (body !== undefined && !ASKS.has(path.split('?')[0])) {
        epoch++;
        savedListeners.forEach(listener => listener(path));
      }
    }
  }
  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && hit.epoch === epoch && age < KEEP_MS) {
    if (age > FRESH_MS && !pending.has(underway(key))) {
      const asked = epoch;
      void load<T>(key, path, body)
        // A newer answer than the one shown is announced, unless a change meanwhile already rereads everything.
        .then(data => asked === epoch && JSON.stringify(data) !== JSON.stringify(hit.data) && announceRenewed())
        .catch(() => {});
    }
    return hit.data as T;
  }
  return load<T>(key, path, body);
}

/**
 * A read that bypasses the cache, for reads that make the server work first (news, signals). Its answer replaces the
 * kept one and nothing else is forgotten, as a POST outside the reads would forget every kept read.
 */
export function readFresh<T>(path: string, body?: unknown): Promise<T> {
  const key = readKey(path, body);
  return key ? load<T>(key, path, body) : api<T>(path, body);
}

/** A read in flight answers only those begun in the same epoch: one begun before a save predates it. */
const underway = (key: string) => `${key}\n${epoch}`;

/** A read on its own: never answered by one begun before it. */
export const readNow = <T>(path: string): Promise<T> => request<T>(path);

function load<T>(key: string, path: string, body: unknown): Promise<T> {
  const asked = underway(key);
  const running = pending.get(asked);
  if (running) return running as Promise<T>;
  const started = epoch;
  const job = request<T>(path, body)
    .then(data => {
      // A `{ status: 'loading' }` answer isn't kept, or it would read "loading" until the entry expired.
      const preparing = (data as { status?: unknown } | null)?.status === 'loading';
      if (started === epoch && !preparing) keep(key, data);
      else if (preparing) cache.delete(key);
      return data;
    })
    .finally(() => pending.delete(asked));
  pending.set(asked, job);
  return job;
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  // An answer arriving after the phone app switched servers must not leave the first server's session behind.
  const asked = serverAddress();
  let response: Response;
  try {
    response = await fetch(serverUrl(`/api/${path}`), {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...authHeader(),
        ...viewHeader(),
        ...personHeader(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    // No answer at all: the device is offline or the server is down. Said plainly, not as the browser's own words.
    throw Object.assign(Error(i18n.t(navigator.onLine ? 'errors.unreachable' : 'errors.offline')), { status: 0 });
  }
  const data = await response.json().catch(() => ({}));
  // The phone app's session: each sign-in step hands over the token to send from now on, and signing out drops it.
  if (APP && path.startsWith('auth/') && serverAddress() === asked) {
    if (typeof data.token === 'string') setAppToken(data.token);
    else if (response.ok && path.startsWith('auth/logout')) setAppToken(null);
  }
  signedOut(response, data);
  personChanged(data);
  if (!response.ok) {
    // An unknown address means the server is older than this page: say what fixes it instead of a bare failure.
    const lost = UNREADABLE[reasonOf(data.data) as keyof typeof UNREADABLE];
    const message = lost
      ? i18n.t(lost)
      : data.error || (response.status === 404 ? i18n.t('errors.restart') : i18n.t('errors.failed'));
    throw Object.assign(Error(message), { data: data.data, status: response.status });
  }
  return data as T;
}

/** Why a read failed: true, or the sentence to show when what is saved is there but can't be read (never none). */
export type ReadFailure = boolean | string;
const UNREADABLE = { unreadable: 'errors.unreadable', 'unreadable-apart': 'errors.unreadableApart' } as const;
const reasonOf = (data: unknown) => (data as { reason?: string } | undefined)?.reason;
/** The failure for a page to keep: the words for a saved value that can't be read, else `fallback`. */
export const readFailure = <T = true>(error: unknown, fallback: T = true as T): string | T =>
  Object.hasOwn(UNREADABLE, reasonOf((error as { data?: unknown } | null)?.data) ?? '')
    ? (error as Error).message
    : fallback;

/** How long the phone app waits for an address it is asked to connect to: a host that never answers isn't waited on. */
const ASK_SERVER_MS = 12_000;
/** What an address said when asked: its status and body; `slow` when it didn't answer in time, null for no answer. */
type ServerAnswer = { ok: boolean; status: number; data: unknown } | 'slow' | null;
/**
 * The phone app asking an address whether an Olvos is there, before any server is kept. Bounded in time, the body
 * included, and stopped early by `cancel`.
 */
export async function askServer(address: string, cancel?: AbortSignal): Promise<ServerAnswer> {
  const stop = new AbortController();
  let slow = false;
  const timer = window.setTimeout(() => {
    slow = true;
    stop.abort();
  }, ASK_SERVER_MS);
  const quit = () => stop.abort();
  cancel?.addEventListener('abort', quit);
  try {
    const response = await fetch(`${address}/api/auth/status`, { signal: stop.signal });
    const data: unknown = await response.json().catch(() => (stop.signal.aborted ? Promise.reject() : null));
    return { ok: response.ok, status: response.status, data };
  } catch {
    return slow ? 'slow' : null;
  } finally {
    window.clearTimeout(timer);
    cancel?.removeEventListener('abort', quit);
  }
}
/** The app page as the server serves it now (to tell whether an open tab runs an older app); null when unreachable. */
export async function servedPage(): Promise<string | null> {
  try {
    const response = await fetch('/', { cache: 'no-store', headers: { accept: 'text/html' } });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

/** A logo for the phone app, which can't put its session on an image's address: fetched, and shown from memory. */
export async function fetchImage(address: string) {
  const response = await fetch(address, { headers: authHeader() });
  if (!response.ok) throw Error('no image'); // convention: allow text
  return URL.createObjectURL(await response.blob());
}

/** A last write as the page goes away: the browser finishes sending it even after the page has closed. */
export function sendOnLeave(path: string, body: unknown) {
  void fetch(serverUrl(`/api/${path}`), {
    method: 'POST',
    keepalive: true,
    headers: { ...authHeader(), ...viewHeader(), ...personHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

/** Hands the person a file: a browser download, or in the phone app a file in Downloads (rejects if not written). */
export async function saveFile(name: string, text: string, type: string): Promise<void> {
  // The phone app's shell writes to Downloads; a file it couldn't write fails here too, so nothing is falsely saved.
  const shell = native();
  if (shell) {
    try {
      await shell('Files', 'save', { name, type, text });
    } catch {
      throw Error(i18n.t('errors.notSaved'));
    }
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
