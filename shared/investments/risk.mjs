// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Risk in plain numbers from a growth index (deposits removed) and the holdings. Descriptions, never advice.
import { DAY } from '../core/period.mjs';

const YEAR_DAYS = 365;
const MIN_POINTS = 60; // less than this and volatility says more about chance than about the portfolio

/** The largest fall from a high, when it happened, whether it recovered, and how far below the high it is now. */
export function drawdown(series) {
  if (series.length < 2) return null;
  let peak = series[0];
  let worst = { percent: 0, from: series[0].date, to: series[0].date, recovered: null };
  const underwater = [];
  for (const point of series) {
    if (point.value > peak.value) peak = point;
    const fall = (point.value / peak.value - 1) * 100;
    if (fall < worst.percent) worst = { percent: fall, from: peak.date, to: point.date, recovered: null };
    underwater.push({ date: point.date, percent: Math.round(fall * 10) / 10 });
  }
  if (worst.percent < 0) {
    const high = series.find(p => p.date === worst.from).value;
    worst.recovered = series.find(p => p.date > worst.to && p.value >= high)?.date ?? null;
  }
  return { ...worst, current: (series.at(-1).value / peak.value - 1) * 100, series: underwater };
}

/** Yearly volatility and return per unit of it; points per year come from the data (daily or trading days). */
export function volatility(series, { riskFreePercent = 2 } = {}) {
  if (series.length < MIN_POINTS) return null;
  const changes = series.slice(1).map((p, i) => Math.log(p.value / series[i].value));
  const mean = changes.reduce((s, c) => s + c, 0) / changes.length;
  const variance = changes.reduce((s, c) => s + (c - mean) ** 2, 0) / (changes.length - 1);
  const span = (Date.parse(series.at(-1).date) - Date.parse(series[0].date)) / DAY;
  const perYear = (changes.length / span) * YEAR_DAYS;
  const yearly = Math.sqrt(variance * perYear) * 100;
  const growth = ((series.at(-1).value / series[0].value) ** (YEAR_DAYS / span) - 1) * 100;
  return { percent: yearly, sharpe: yearly > 0 ? (growth - riskFreePercent) / yearly : null, riskFreePercent };
}

/** Portfolio rules with user-set thresholds and an off switch; a rule with unknown inputs says so, never guesses. */
export const RULES = {
  concentration: { threshold: 20, min: 5, max: 100, unit: '%', label: 'Largest single holding' },
  cash: { threshold: 20, min: 1, max: 100, unit: '%', label: 'Idle cash' },
  currency: { threshold: 80, min: 50, max: 100, unit: '%', label: 'One foreign currency' },
  account: { threshold: 50, min: 20, max: 100, unit: '%', label: 'One account' },
  emergency: { threshold: 3, min: 1, max: 24, unit: 'months', label: 'Emergency fund' },
  fees: { threshold: 0.5, min: 0.05, max: 5, unit: '%', label: 'Fund costs' },
};
export const RULE_DEFAULTS = Object.fromEntries(
  Object.entries(RULES).map(([id, rule]) => [id, { enabled: true, threshold: rule.threshold }]),
);

/** Saved rule settings merged over the defaults; anything outside the bounds or of the wrong shape is refused. */
export function normalizeRules(input) {
  if (input === undefined || input === null) return structuredClone(RULE_DEFAULTS);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid rule settings.');
  const result = structuredClone(RULE_DEFAULTS);
  for (const [id, value] of Object.entries(input)) {
    const rule = Object.hasOwn(RULES, id) && RULES[id];
    if (!rule || !value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid rule settings.');
    for (const key of Object.keys(value)) {
      if (!['enabled', 'threshold'].includes(key)) throw Error('Invalid rule settings.');
    }
    if (value.enabled !== undefined) {
      if (typeof value.enabled !== 'boolean') throw Error('Invalid rule settings.');
      result[id].enabled = value.enabled;
    }
    if (value.threshold !== undefined) {
      const threshold = Number(value.threshold);
      if (!Number.isFinite(threshold) || threshold < rule.min || threshold > rule.max) {
        throw Error(`${rule.label}: choose a threshold from ${rule.min} to ${rule.max} ${rule.unit}.`);
      }
      result[id].threshold = Math.round(threshold * 100) / 100;
    }
  }
  return result;
}

const show = (n, unit) => (unit === '%' ? `${n.toFixed(n < 1 ? 2 : 0)}%` : `${n.toFixed(1)} ${unit}`);

/** Facts worth a look in what's held; only single holdings count towards concentration, as funds spread risk. */
export function portfolioChecks({
  holdings,
  cash = 0,
  unvalued = 0,
  noHoldings = [],
  noRate = [],
  total,
  byCurrency = {},
  reporting,
  byAccount = {},
  emergency = null,
  fees = null,
  rules = RULE_DEFAULTS,
}) {
  if (!(total > 0)) return [];
  const checks = [];
  const share = v => (v / total) * 100;
  // An account no exchange rate converts isn't in the total, so no share of it can be told.
  const unshared = title =>
    noRate.length ? { look: false, unknown: true, title, detail: `No exchange rate for ${noRate.join(', ')}.` } : null;
  const push = (id, make) => {
    const rule = { ...RULES[id], ...rules[id] };
    const base = { id, threshold: rule.threshold, unit: rule.unit, min: rule.min, max: rule.max, label: rule.label };
    if (!rule.enabled) {
      return checks.push({ ...base, off: true, look: false, title: `${rule.label}: rule is off`, detail: '' });
    }
    const made = make(rule.threshold);
    if (made) checks.push({ ...base, ...made });
  };
  push('concentration', threshold => {
    const untold = unshared('Not known whether one company dominates');
    if (untold) return untold;
    const single = holdings
      .filter(h => !['ETF', 'Fund', 'Copy'].includes(h.assetClass))
      .sort((a, b) => b.value - a.value);
    const top = single[0];
    const percent = top ? Math.round(share(top.value)) : 0;
    if (top && share(top.value) > threshold) {
      return {
        look: true,
        title: `${top.name} is ${share(top.value).toFixed(0)}% of your investments`,
        detail: 'A single holding can move a lot on its own news.',
        percent,
      };
    }
    // A holding without a value could be the largest, so "none dominates" can't be said.
    if (unvalued) {
      return {
        look: false,
        unknown: true,
        title: 'Not known whether one company dominates',
        detail: `${unvalued} ${unvalued === 1 ? 'holding has' : 'holdings have'} no value today.`,
      };
    }
    if (noHoldings.length) {
      return {
        look: false,
        unknown: true,
        title: 'Not known whether one company dominates',
        detail: `What ${noHoldings.join(', ')} holds isn’t known.`,
      };
    }
    return {
      look: false,
      title: 'No single company dominates',
      detail: 'Funds aren’t counted, since they already spread their risk.',
      percent,
    };
  });
  push('cash', threshold => {
    const untold = unshared('Idle cash not known');
    if (untold) return untold;
    if (cash === null) {
      return {
        look: false,
        unknown: true,
        title: 'Idle cash not known',
        detail: unvalued
          ? `${unvalued} ${unvalued === 1 ? 'holding has' : 'holdings have'} no value today, so what is left isn't known to be cash.`
          : `What ${noHoldings.join(', ')} holds isn’t known, so it may not be cash.`,
      };
    }
    const idle = share(Math.max(0, cash));
    return idle > threshold
      ? {
          look: true,
          title: `${idle.toFixed(0)}% is sitting in cash`,
          detail: 'Cash is safe from markets, but it doesn’t grow and inflation slowly erodes it.',
          percent: Math.round(idle),
        }
      : {
          look: false,
          title: 'Little idle cash',
          detail: `${idle.toFixed(0)}% of your investments is uninvested.`,
          percent: Math.round(idle),
        };
  });
  push('currency', threshold => {
    const untold = unshared('Not known whether one currency dominates');
    if (untold) return untold;
    const [main, amount] = Object.entries(byCurrency).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!main || main === reporting) return null;
    return share(amount) > threshold
      ? {
          look: true,
          title: `${share(amount).toFixed(0)}% is held in ${main}`,
          detail: `You report in ${reporting}, so a change in ${main} moves your wealth even if the holdings don’t.`,
          percent: Math.round(share(amount)),
        }
      : {
          look: false,
          title: `No single foreign currency dominates`,
          detail: `${main} is the largest at ${share(amount).toFixed(0)}%; you report in ${reporting}.`,
          percent: Math.round(share(amount)),
        };
  });
  push('account', threshold => {
    const untold = unshared('Not known whether one account dominates');
    if (untold) return untold;
    const entries = Object.entries(byAccount).sort((a, b) => b[1] - a[1]);
    if (entries.length < 2) return null;
    const [name, amount] = entries[0];
    const percent = Math.round(share(amount));
    return share(amount) > threshold
      ? {
          look: true,
          title: `${name} holds ${share(amount).toFixed(0)}% of your investments`,
          detail: 'One broker or platform having trouble would affect most of what you own.',
          percent,
        }
      : {
          look: false,
          title: 'Investments are spread across accounts',
          detail: `${name} is the largest at ${share(amount).toFixed(0)}%.`,
          percent,
        };
  });
  push('emergency', threshold => {
    if (!emergency || emergency.months === null) {
      return {
        look: false,
        unknown: true,
        title: 'Emergency fund: not enough spending history yet',
        detail: 'A few months of transactions show your usual spending.',
      };
    }
    const months = emergency.months;
    // Cash that isn't known may be what is missing: too little can't be told, though enough can.
    if (months < threshold && emergency.unknown?.length) {
      return {
        look: false,
        unknown: true,
        title: 'Emergency fund: some of your cash isn’t known',
        detail: `No balance or exchange rate for ${emergency.unknown.join(', ')}.`,
      };
    }
    return months < threshold
      ? {
          look: true,
          title: `Cash covers ${months.toFixed(1)} months of usual spending`,
          detail: `Your guideline is ${threshold} months. Only cash accounts count; investments take time to turn into cash.`,
          percent: Math.round((months / threshold) * 100),
          observed: show(months, 'months'),
        }
      : {
          look: false,
          title: `Cash covers ${months.toFixed(1)} months of usual spending`,
          detail: `At least your ${threshold}-month guideline, from cash accounts alone.`,
          percent: Math.round((months / threshold) * 100),
          observed: show(months, 'months'),
        };
  });
  push('fees', threshold => {
    if (!fees || !(fees.fundValue > 0)) return null;
    if (fees.annualCost === null || !(fees.charged > 0)) {
      return {
        look: false,
        unknown: true,
        title: 'Fund costs: no charges saved yet',
        detail: 'Add each fund’s annual charge from its factsheet to check this.',
      };
    }
    const ratio = (fees.annualCost / fees.charged) * 100;
    const unrated = fees.fundValue - fees.charged;
    // Never rounded to 0% or 100%: either would contradict the average just above it.
    const missing = (unrated / fees.fundValue) * 100;
    const missingText = missing < 1 ? 'under 1' : missing > 99 ? 'over 99' : missing.toFixed(0);
    const note = unrated > 0 ? ` ${missingText}% of fund value has no charge saved.` : '';
    return ratio > threshold
      ? {
          look: true,
          title: `Your funds charge ${ratio.toFixed(2)}% a year on average`,
          detail: `Above your ${threshold}% guideline; costs compound just like returns.${note}`,
          percent: Math.round((ratio / threshold) * 100),
          observed: show(ratio, '%'),
        }
      : {
          look: false,
          title: `Your funds charge ${ratio.toFixed(2)}% a year on average`,
          detail: `Within your ${threshold}% guideline.${note}`,
          percent: Math.round((ratio / threshold) * 100),
          observed: show(ratio, '%'),
        };
  });
  return checks;
}
