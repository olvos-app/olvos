// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Stable, period-scoped notices from existing budget, source, recurring and allowance results.
import { currencies, dateValid, minor } from '../core/domain.mjs';
import { addDays, periodRange } from '../core/period.mjs';

export const ALERT_DEFAULTS = {
  budget: true,
  source: true,
  bill: false,
  price: false,
  contribution: true,
  news: false,
  signal: false,
};

const identity = (kind, subject, period) => [kind, subject, period].map(encodeURIComponent).join(':');
const tradingDay = date => ![0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());

function priceMove(prices, today) {
  const rows = prices
    .filter(row => dateValid(row.date) && row.date <= today)
    .sort((left, right) => left.date.localeCompare(right.date));
  const current = rows.at(-1);
  const previous = rows.at(-2);
  if (!previous || current.date === previous.date || current.date < addDays(today, -3)) return null;
  for (let date = addDays(previous.date, 1); date < current.date; date = addDays(date, 1)) {
    if (tradingDay(date)) return null;
  }
  for (let date = addDays(current.date, 1); date < today; date = addDays(date, 1)) if (tradingDay(date)) return null;
  try {
    if (typeof previous.adjClose !== 'string' || typeof current.adjClose !== 'string') return null;
    const before = minor(previous.adjClose, 10);
    const after = minor(current.adjClose, 10);
    if (before <= 0n || after <= 0n) return null;
    const difference = after - before;
    if ((difference < 0n ? -difference : difference) * 100n < before * 8n) return null;
    return { date: current.date, up: difference > 0n };
  } catch {
    return null;
  }
}

export function currentAlerts({
  today,
  enabled = ALERT_DEFAULTS,
  budgets,
  sources = [],
  bills = [],
  billDays = 7,
  holdings = [],
  limits = [],
  tones = [],
  signals = [],
}) {
  const alerts = new Map();
  const month = today.slice(0, 7);
  const monthEnd = periodRange('month', today).end;
  // `key` and `params` are worded per language (shared/app/alerttext.mjs); the English title, detail and label are for
  // readers that don't, such as the assistant.
  const add = (kind, subject, period, words, route, expiresOn, at = today) => {
    if (!enabled[kind]) return;
    const { key, params, title, detail, label, notificationDetail = detail } = words;
    const id = identity(kind, subject, period);
    alerts.set(id, {
      id,
      kind,
      severity: ['bill', 'price', 'news', 'signal'].includes(kind) ? 'info' : 'attention',
      key,
      params,
      title,
      detail,
      notificationDetail,
      action: { label, route },
      at,
      expiresOn,
    });
  };
  if (budgets?.month === month) {
    for (const item of budgets.items) {
      const digits = currencies[budgets.currency];
      if (
        item.state !== 'over' ||
        digits === undefined ||
        !Number.isFinite(item.limit) ||
        !Number.isFinite(item.spent)
      ) {
        continue;
      }
      if (minor(item.spent.toFixed(digits), digits) <= minor(item.limit.toFixed(digits), digits)) continue;
      const spent = item.spent.toFixed(digits);
      const limit = item.limit.toFixed(digits);
      add(
        'budget',
        item.category,
        month,
        {
          key: 'budget',
          params: { name: item.category, spent, limit, currency: budgets.currency, figures: true },
          title: `${item.category} is over budget`,
          detail: 'Spending has passed the full monthly limit, including any known rollover.',
          label: 'View budget',
          notificationDetail: `Spending: ${spent} ${budgets.currency}; limit: ${limit} ${budgets.currency}.`,
        },
        '#/cash-flow?section=budgets',
        monthEnd,
        `${month}-01`,
      );
    }
  }
  for (const source of sources) {
    if (source.status === 'disconnected') continue;
    const expired =
      source.status === 'expired' ||
      (typeof source.consentExpiresAt === 'string' &&
        Number.isFinite(Date.parse(source.consentExpiresAt)) &&
        source.consentExpiresAt.slice(0, 10) < today);
    if (!expired && source.status !== 'error') continue;
    add(
      'source',
      source.id,
      month,
      {
        key: expired ? 'sourceExpired' : 'sourceFailed',
        params: { name: source.label || null },
        title: `${source.label || 'A source'} ${expired ? 'needs reconnecting' : 'could not sync'}`,
        detail: expired
          ? 'Approve access again to resume updates.'
          : 'Saved data is unchanged. Check the source and try again.',
        label: 'View sources',
      },
      '#/sources',
      monthEnd,
      `${month}-01`,
    );
  }
  for (const bill of bills) {
    if (
      (!bill.confirmed && !bill.manual) ||
      bill.paid ||
      !dateValid(bill.date) ||
      bill.date < today ||
      bill.date > addDays(today, billDays)
    ) {
      continue;
    }
    const figures = bill.amount != null && Boolean(bill.currency);
    add(
      'bill',
      bill.id,
      bill.date,
      {
        key: 'bill',
        params: {
          name: bill.name || null,
          date: bill.date,
          ...(figures ? { amount: bill.amount, currency: bill.currency, figures } : {}),
        },
        title: `${bill.name || 'A bill'} is due soon`,
        detail: 'A confirmed recurring payment is due within your reminder window.',
        label: 'View bill',
        ...(figures ? { notificationDetail: `Due ${bill.date}: ${bill.amount} ${bill.currency}.` } : {}),
      },
      '#/cash-flow?section=insights',
      bill.date,
      bill.date,
    );
  }
  for (const holding of holdings) {
    if (!(Number(holding.quantity) > 0) || !holding.symbol) continue;
    const move = priceMove(holding.prices ?? [], today);
    if (!move) continue;
    add(
      'price',
      `${holding.symbol}:${holding.currency}`,
      move.date,
      {
        key: move.up ? 'priceUp' : 'priceDown',
        params: { name: holding.name || holding.symbol },
        title: `${holding.name || holding.symbol} moved sharply`,
        detail: `Adjusted daily prices moved ${move.up ? 'up' : 'down'} by at least 8%.`,
        label: 'View holdings',
      },
      '#/investments',
      addDays(move.date, 3),
      move.date,
    );
  }
  for (const limit of limits) {
    if (
      limit.percent === null ||
      !Number.isFinite(limit.percent) ||
      limit.percent < 90 ||
      limit.remaining === null ||
      limit.yearFrom > today ||
      limit.yearTo < today
    ) {
      continue;
    }
    const figures = limit.used != null && Boolean(limit.currency);
    add(
      'contribution',
      limit.id,
      limit.yearFrom,
      {
        key: limit.percent >= 100 ? 'contributionUsed' : 'contributionNearly',
        params: {
          name: limit.name || null,
          ...(figures ? { used: limit.used, remaining: limit.remaining, currency: limit.currency, figures } : {}),
        },
        title: `${limit.name || 'A contribution limit'} is ${limit.percent >= 100 ? 'used up' : 'nearly used'}`,
        detail:
          limit.percent >= 100
            ? 'The whole yearly allowance is used, based on the history Olvos has.'
            : 'At least 90% of a yearly allowance is used, based on the history Olvos has.',
        label: 'View limits',
        ...(figures
          ? {
              notificationDetail: `Used: ${limit.used} ${limit.currency}; remaining: ${limit.remaining} ${limit.currency}.`,
            }
          : {}),
      },
      '#/planning/month',
      limit.yearTo,
      limit.yearFrom,
    );
  }
  // A held or watched listing's headlines lean one way this week: once per listing, lean and Monday-to-Sunday week.
  // A reading older than two days says nothing about now.
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = addDays(today, -((weekday + 6) % 7));
  for (const tone of tones) {
    if (
      !tone?.symbol ||
      !['negative', 'positive'].includes(tone.lean) ||
      !dateValid(tone.date) ||
      tone.date < addDays(today, -2)
    ) {
      continue;
    }
    if (!Number.isFinite(tone.score) || !Number.isInteger(tone.count) || tone.count < 3) continue;
    const score = `${tone.score > 0 ? '+' : tone.score < 0 ? '−' : ''}${Math.abs(tone.score).toFixed(2)}`;
    add(
      'news',
      tone.symbol,
      `${tone.lean}:${monday}`,
      {
        key: tone.lean === 'negative' ? 'newsNegative' : 'newsPositive',
        params: { name: tone.name || tone.symbol, count: tone.count, score },
        title: `News about ${tone.name || tone.symbol} leans ${tone.lean}`,
        detail: `This week’s ${tone.count} scored headlines average ${score} on a scale from −1 to 1. A reading of headlines, not a forecast, and not financial advice.`,
        label: 'View news',
      },
      `#/markets/${encodeURIComponent(tone.symbol)}`,
      // A dismissal, a snooze and a notification already sent hold for the whole week the alert is named for.
      addDays(monday, 6),
      tone.date,
    );
  }
  // A held or watched listing crossed its 200-day average or fell a further tenth from its year's high, in the last
  // few days. Once per listing and event day, shown for two weeks; never a call to act.
  const recordOf = record =>
    record?.enough
      ? ` The last ${record.cases} times this happened, the price was higher three months later in ${record.higher} of them.`
      : ' Too few earlier times on record to say what followed.';
  const recordParams = record =>
    record?.enough ? { record: 'enough', cases: record.cases, higher: record.higher } : { record: 'few' };
  for (const signal of signals) {
    if (!signal?.symbol || !dateValid(signal.asOf) || signal.asOf < addDays(today, -4)) continue;
    const name = signal.name || signal.symbol;
    const route = `#/markets/${encodeURIComponent(signal.symbol)}`;
    const recent = date => dateValid(date) && date >= addDays(today, -7) && date <= today;
    const { trend, fall } = signal;
    if (trend?.settled && ['above', 'below'].includes(trend.side) && recent(trend.since)) {
      add(
        'signal',
        signal.symbol,
        `trend:${trend.side}:${trend.since}`,
        {
          key: trend.side === 'above' ? 'signalAbove' : 'signalBelow',
          params: { name, date: trend.since, ...recordParams(trend.record) },
          title: `${name} crossed ${trend.side} its 200-day average`,
          detail: `Its close moved ${trend.side} the average of its last 200 closes on ${trend.since}.${recordOf(trend.record)} What the price did, not a forecast, and not financial advice.`,
          label: 'View signals',
        },
        route,
        addDays(trend.since, 14),
        trend.since,
      );
    }
    if (Number.isInteger(fall?.depth) && fall.depth >= 10 && fall.depth <= 90 && recent(fall.reached)) {
      add(
        'signal',
        signal.symbol,
        `fall:${fall.depth}:${fall.reached}`,
        {
          key: 'signalFall',
          params: { name, depth: fall.depth, date: fall.reached, ...recordParams(fall.record) },
          title: `${name} is ${fall.depth}% below its year’s high`,
          detail: `Its close fell ${fall.depth}% or more below its highest close of the last year on ${fall.reached}.${recordOf(fall.record)} What the price did, not a forecast, and not financial advice.`,
          label: 'View signals',
        },
        route,
        addDays(fall.reached, 14),
        fall.reached,
      );
    }
  }
  return [...alerts.values()].sort(
    (left, right) =>
      Number(right.severity === 'attention') - Number(left.severity === 'attention') || left.id.localeCompare(right.id),
  );
}
