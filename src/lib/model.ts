// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Turns the workspace and server insights into the numbers the pages show, in the reporting currency. Pure functions.
import '../i18n/text/chart';

import { counts } from '../../shared/accounts/accountstatus.mjs';
import {
  combineChanges as combineAll,
  earnedFromStart as earnedFromAll,
  scaleChange,
} from '../../shared/accounts/combined.mjs';
import { history as valueHistory, knownValueOn } from '../../shared/accounts/valuations.mjs';
import { owned } from '../../shared/core/domain.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { DAY, localDate } from '../../shared/core/period.mjs';
import { i18n } from '../i18n';
import type { Account, Workspace } from '../types';
import type { Change, DatedRates } from './api';
import { formatNumber, roundMinor } from './numbers.mjs';

export type Convert = (amount: string, from: string, rates?: Record<string, string>) => number | null;

export const KIND_ORDER = ['Cash', 'Investments', 'Crypto', 'Property', 'Metals', 'Other'] as const;

export type Totals = {
  assets: number;
  debts: number;
  netWorth: number;
  byKind: Record<string, number>;
  /** Accounts whose value could not be converted (missing FX rate). */
  unconverted: Account[];
  /** Accounts whose balance no statement has said: left out, so the totals are incomplete. */
  unknown: Account[];
};

export function accountValue(account: Account, convert: Convert) {
  return account.balanceUnknown ? null : convert(owned(account), account.currency);
}

/** What counts today: hidden and archived accounts are left out. */
export function totals(workspace: Workspace, convert: Convert): Totals {
  const result: Totals = { assets: 0, debts: 0, netWorth: 0, byKind: {}, unconverted: [], unknown: [] };
  for (const account of workspace.accounts) {
    if (!counts(account)) continue;
    if (account.balanceUnknown) {
      result.unknown.push(account);
      continue;
    }
    const value = accountValue(account, convert);
    if (value === null) {
      result.unconverted.push(account);
      continue;
    }
    if (account.kind === 'Debt') {
      result.debts += value;
    } else {
      result.assets += value;
      result.byKind[account.kind] = (result.byKind[account.kind] || 0) + value;
    }
  }
  result.netWorth = result.assets - result.debts;
  return result;
}

/** Explained change across all connected accounts, converted and summed. */
export type CombinedChange = {
  start: number | null;
  end: number | null;
  change: number | null;
  netDeposits: number | null;
  realized: number | null;
  income: number | null;
  costs: number | null;
  adjustments: number | null;
  unrealized: number | null;
  /** What is left when a source's deposits or rates aren't all known: market movement and money moved, not split. */
  unsplit: number | null;
  startDate: string | null;
  cashMovementsComplete: boolean;
  unconverted: number;
  unknownFlows: number;
  /** Closes in the period with no result from their source: realised and market movement are unknown. */
  realizedUnknown: number;
  coverageTo: string | null;
  sources: number;
  /** Realised results and income from the start value's own day, which can be before the period: what adds up to the change. */
  parts: { realized: number | null; income: number | null };
};

export const combineChanges = (changes: Change[], convert: Convert) =>
  combineAll(changes, convert) as CombinedChange | null;
export { ownedIn } from '../../shared/core/domain.mjs';

export const ownedChange = (account: Account, change: Change) => scaleChange(account, change) as Change;

/** What these accounts gained or lost over the period: see shared/accounts/combined.mjs. */
export const earnedFromStart = (
  accounts: Account[],
  changeOf: (account: Account) => Change | null | undefined,
  convert: Convert,
  from: string | null | undefined,
) => earnedFromAll(accounts, changeOf, convert, from) as number | null;

export type Point = {
  date: string;
  value: number;
  estimated?: boolean;
  /** Each counted account's signed value that day, when asked for (`detail`); they add up to `value`. */
  accounts?: Record<string, number>;
  /**
   * With `detail`, why the day is an estimate, by account: `rebuilt` when its source rebuilt that day's value from
   * trades and saved prices, `carried` when the day comes before its first record and borrows its first value.
   */
  estimatedBy?: Record<string, 'rebuilt' | 'carried'>;
};

const dayBefore = (date: string) => new Date(Date.parse(date) - DAY).toISOString().slice(0, 10);

/**
 * Net-worth history: connected accounts contribute their daily values; manual ones are held at their latest value.
 * A hidden account is left out; an archived one counts only on the days before it was archived.
 */
export function netWorthSeries(
  workspace: Workspace,
  insights: Record<string, { series: { date: string; total: string; estimated?: boolean }[] }>,
  convert: Convert,
  fx?: DatedRates,
  /** The reporting currency's decimals: each day's total is rounded to them, so float residue never draws. */
  places = 2,
  detail = false,
  /**
   * `estimate`: fill history an account has no record for (a connected account before its first reported day, a
   * hand-valued one before its first value) from its earliest value, every such day marked estimated. Without it those
   * days are unknown and not drawn: a gap, never a figure borrowed from later.
   */
  { estimate = false }: { estimate?: boolean } = {},
): Point[] {
  // An account whose balance is unknown adds nothing from the day it became unknown (its `asOf`): the totals say they
  // are incomplete instead. Its known past, kept in its values, still counts before that day.
  const shown = workspace.accounts.filter(a => a.status !== 'hidden' && !(a.balanceUnknown && !a.valuations?.length));
  const linked = shown.filter(a => insights[a.id]?.series.length);
  const manual = shown.filter(a => !linked.includes(a));
  const stepped = manual.filter(a => a.valuations?.length);
  if (!linked.length && !stepped.length) return [];
  const signed = (account: Account, value: number) => (account.kind === 'Debt' ? -value : value);
  let constant = 0;
  const closed: { account: Account; value: number }[] = [];
  const held: { account: Account; value: number }[] = [];
  for (const account of manual) {
    if (stepped.includes(account)) continue;
    const value = signed(account, accountValue(account, convert) ?? 0);
    held.push({ account, value });
    if (account.status === 'archived') closed.push({ account, value });
    else constant += value;
  }
  // A valuation that isn't known on that day (a statement balance not yet read) adds nothing.
  const steppedOn = (account: Account, date: string) => {
    const known = knownValueOn(account, date, { estimate });
    if (!counts(account, date) || known === null) return 0;
    return signed(account, convert(owned(account, known), account.currency, fx?.[date]) ?? 0);
  };
  const worthOn = (date: string) =>
    stepped.reduce(
      (sum, account) => sum + steppedOn(account, date),
      closed.reduce((sum, { account, value }) => (counts(account, date) ? sum + value : sum), constant),
    );
  const series = linked.map(a => ({ account: a, points: insights[a.id].series }));
  const reported = [...new Set(series.flatMap(s => s.points.map(p => p.date)))].sort();
  // The day before each change too, so the line holds and then jumps rather than curving through a guess.
  const steps = stepped.flatMap(a => [
    ...a.valuations!.flatMap(v => [dayBefore(v.date), v.date]),
    // Each day its balance became unknown, so the line steps there rather than drifting.
    ...(a.unknownFrom ?? (a.balanceUnknown ? [a.asOf] : [])).flatMap(d => [dayBefore(d), d]),
  ]);
  // The day before an account was closed and the day it was, so the line drops there rather than drifting down.
  const closings = shown.flatMap(a =>
    a.status === 'archived' && a.archivedOn ? [dayBefore(a.archivedOn), a.archivedOn] : [],
  );
  const firstStep = steps.reduce((first, d) => (d < first ? d : first), '9999-12-31');
  // With connected accounts their period sets the range; on its own, an asset's history does.
  const dates = reported.length
    ? [
        ...new Set([
          ...reported,
          // Within the reported range only, so a chart of a past period never runs past its end.
          ...[...steps, ...closings].filter(d => d >= reported[0] && d <= reported.at(-1)!),
        ]),
      ].sort()
    : [...new Set([...steps, ...closings.filter(d => d >= firstStep), localDate()])].sort();
  const last = new Map<string, number>();
  const estimatedAt = new Map<string, boolean>();
  const result: Point[] = [];
  // When estimating, an account counts at its first value before its first reported day, or one connected today would
  // leave a one-point line.
  const firstValue = (account: Account, points: { date: string; total: string }[], date: string) => {
    const first = points[0];
    if (!first || date >= first.date) return null;
    const value = convert(owned(account, first.total), account.currency, fx?.[first.date]);
    return value === null ? null : signed(account, value);
  };
  // Before an account's first record: unknown (a gap) unless estimating; when estimating, what that day borrows.
  const firstOf = (account: Account) => valueHistory(account)[0]?.date ?? account.asOf;
  const unrecorded = (date: string) => [
    ...held.filter(({ account }) => counts(account, date) && date < account.asOf).map(({ account }) => account.id),
    ...stepped.filter(account => counts(account, date) && date < firstOf(account)).map(account => account.id),
  ];
  for (const date of dates) {
    const borrowed = unrecorded(date);
    for (const { account, points } of series) {
      if (!counts(account, date)) {
        // Closed by now: it adds nothing from its archive date on.
        last.set(account.id, 0);
        estimatedAt.delete(account.id);
        continue;
      }
      const point = points.find(p => p.date === date);
      if (point) {
        const value = convert(owned(account, point.total), account.currency, fx?.[date]);
        if (value === null) {
          // It changed to something without a rate: unknown until a later day converts, never its older value.
          last.delete(account.id);
          estimatedAt.delete(account.id);
        } else {
          last.set(account.id, signed(account, value));
          estimatedAt.set(account.id, Boolean(point.estimated));
        }
      }
    }
    // Each account's latest value is kept up to date above even on a day not drawn, so the days after it still draw.
    if (!estimate && borrowed.length) continue;
    let standIn = 0;
    let filled = 0;
    const firsts: Record<string, number> = {};
    for (const { account, points } of series) {
      if (last.has(account.id) || !estimate) continue;
      const value = firstValue(account, points, date);
      if (value === null) continue;
      standIn += value;
      firsts[account.id] = value;
      filled++;
    }
    if (last.size + filled === series.length) {
      const value = worthOn(date) + standIn + [...last.values()].reduce((a, b) => a + b, 0);
      // An estimate is judged by what was estimated, not its size: estimates that cancel out still mark the day.
      const estimated = filled > 0 || borrowed.length > 0 || [...estimatedAt.values()].some(Boolean);
      const estimatedBy: Record<string, 'rebuilt' | 'carried'> = {
        ...Object.fromEntries([...estimatedAt].filter(([, rebuilt]) => rebuilt).map(([id]) => [id, 'rebuilt'])),
        ...Object.fromEntries([...borrowed, ...Object.keys(firsts)].map(id => [id, 'carried'])),
      };
      result.push({
        date,
        value: roundMinor(value, places),
        ...(estimated ? { estimated: true } : {}),
        ...(detail
          ? {
              accounts: {
                ...Object.fromEntries(
                  held.map(({ account, value }) => [
                    account.id,
                    account.status === 'archived' && !counts(account, date) ? 0 : value,
                  ]),
                ),
                ...Object.fromEntries(stepped.map(account => [account.id, steppedOn(account, date)])),
                ...Object.fromEntries(last),
                ...firsts,
              },
              ...(estimated ? { estimatedBy } : {}),
            }
          : {}),
      });
    }
  }
  return result;
}

/** Group values into the top N plus "Other", for legible charts. */
export function topWithOther<T>(
  rows: T[],
  value: (row: T) => number,
  label: (row: T) => string,
  limit = 6,
  gain?: (row: T) => { pnl: number | null; invested: number | null },
) {
  const sorted = [...rows].sort((a, b) => value(b) - value(a));
  // The open return of a group as a fraction of what was invested; unknown as soon as one member's gain is unknown.
  const change = (group: T[]) => {
    if (!gain) return undefined;
    let pnl: number | null = 0;
    let invested: number | null = 0;
    for (const row of group) {
      const g = gain(row);
      pnl = pnl === null || g.pnl === null ? null : pnl + g.pnl;
      invested = invested === null || g.invested === null ? null : invested + g.invested;
    }
    return pnl === null || invested === null || invested <= 0 ? null : pnl / invested;
  };
  const head: { label: string; value: number; change: number | null | undefined; other?: boolean }[] = sorted
    .slice(0, limit)
    .map(r => ({ label: label(r), value: value(r), change: change([r]) }));
  const rest = sorted.slice(limit).reduce((sum, r) => sum + value(r), 0);
  if (rest > 0) {
    head.push({
      label: i18n.t('chart:other', { count: sorted.length - limit }),
      value: rest,
      change: change(sorted.slice(limit)),
      other: true,
    });
  }
  return head;
}

/** A share in percent as text, without the sign; a part too small to round reads "<0.1" (or "<1"), never "0.0". */
export function shareText(percent: number, digits = 1) {
  const least = 10 ** -digits;
  if (percent > 0 && percent < least / 2) return `<${formatNumber(least, digits)}`;
  return formatNumber(percent, digits);
}

/**
 * Text that continues a line after a comma: in English the opening capital goes ("…, synced Nov 19"); a name or code
 * (FIFO, ISIN) keeps its capitals, and other languages keep theirs (German nouns).
 */
export function continued(text: string) {
  return i18n.language?.startsWith('en') && /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}

/** Names or facts first, then a sentence that continues the line after them: "Sample Bank, value from Oct 20". */
export function lineOf(lead: (string | null | undefined | false)[], text: string) {
  const first = lead.filter((part): part is string => Boolean(part));
  return first.length ? `${first.join(', ')}, ${continued(text)}` : text;
}

/** The day a synced account was last read (on this device's calendar), or the day its value is from: what
 *  "Synced {date}" names. */
export const readOn = (account: { asOf: string; source?: { syncedAt?: string } }) =>
  account.source?.syncedAt ? localDate(new Date(account.source.syncedAt)) : account.asOf;

/** An account kept by hand through the hand-added source: it has a source, but nothing syncs it. */
export const handKept = (account: { source?: { providerId: string } }) => account.source?.providerId === 'manual';
/** A card, as its bank says or as set up here (repaid from an account, purchases read as money in). The bank's word
 *  wins; a repayment day says nothing, since loans have one too. */
export const isCard = (account: Pick<Account, 'type' | 'paidFrom' | 'purchasesAsCredits'>) =>
  account.type ? account.type === 'credit_card' : Boolean(account.paidFrom || account.purchasesAsCredits);

/** A date (YYYY-MM-DD or ISO) in the reader's locale, e.g. "29 Oct" (the year only when it isn't this year). */
export function shortDate(iso: string) {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(appLocale(), {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

// Each category keeps one colour. There are more categories than colours, so the rarer ones share.
const CATEGORY_COLOURS: Record<string, string> = {
  Groceries: 'green',
  'Food & drink': 'orange',
  Transport: 'sky',
  Fuel: 'brown',
  Housing: 'indigo',
  Utilities: 'cyan',
  Shopping: 'pink',
  Health: 'red',
  'Personal care': 'rose',
  Travel: 'teal',
  Subscriptions: 'violet',
  Entertainment: 'amber',
  Education: 'blue',
  Insurance: 'olive',
  'Fees & charges': 'slate',
  Taxes: 'brown',
  'Cash withdrawal': 'lime',
  'Gifts & donations': 'rose',
  'Payments to people': 'amber',
  Salary: 'green',
  'Money from people': 'teal',
  'Other income': 'lime',
};

/** A stable colour for a label: categories have their own, any other name always gets the same one. */
export function colorFor(label: string) {
  const colour = CATEGORY_COLOURS[label];
  if (colour) return `var(--cat-${colour})`;
  if (label === 'Uncategorized') return 'var(--chart-other)';
  return chartColour(label);
}

/** One of the eight chart colours for a name, always the same one for the same name. */
export function chartColour(label: string) {
  let h = 0;
  for (const c of label) h = (h * 31 + c.charCodeAt(0)) | 0;
  return `var(--chart-${(Math.abs(h) % 8) + 1})`;
}

/**
 * The institution behind a source when all its accounts share one (your bank, reached through an open-banking
 * provider): shown in its place, since the provider's name and logo mean little to a person. Null otherwise.
 */
export function institutionOf(accounts: Account[]): Account | null {
  const institution = accounts.find(a => a.logo);
  if (!institution) return null;
  return accounts.every(a => a.institution === institution.institution && (!a.logo || a.logo === institution.logo))
    ? institution
    : null;
}
