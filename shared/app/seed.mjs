// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Labelled sample data for the demo workspace, so every view can be explored before connecting anything.
// Deterministic: the same date gives the same demo.
import { DAY } from '../core/period.mjs';

const iso = d => new Date(d).toISOString().slice(0, 10);
/** Small deterministic pseudo-random sequence, so the demo looks alive but never changes between reloads. */
function wave(i, seed) {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

// Demo investment accounts: value today, and the shape of their year.
export const PORTFOLIOS = {
  'demo:broker': {
    currency: 'USD',
    value: 28750,
    growth: 0.16,
    volatility: 0.012,
    positions: [
      ['VOO', 'Vanguard S&P 500 ETF', 'ETF', 18, 470, 512.3],
      ['AAPL', 'Apple', 'Stock', 22, 168, 231.4],
      ['MSFT', 'Microsoft', 'Stock', 9, 372, 428.9],
      ['NVDA', 'NVIDIA', 'Stock', 20, 61.5, 132.2],
      ['ASML', 'ASML Holding', 'Stock', 3, 905, 742.1],
      ['AMZN', 'Amazon', 'Stock', 12, 151, 197.6],
      ['KO', 'Coca-Cola', 'Stock', 30, 59.2, 63.8],
    ],
    trades: [
      ['TSLA', 'Tesla', 9, 10, 2410, 412.5],
      ['META', 'Meta Platforms', 48, 6, 1920, 368.0],
      ['NFLX', 'Netflix', 200, 2, 1210, -96.4],
      ['AMD', 'Advanced Micro Devices', 260, 15, 2350, 211.75],
      ['DIS', 'Walt Disney', 300, 12, 1180, -64.2],
    ],
    dividends: [
      ['VOO', 74.18],
      ['AAPL', 5.5],
      ['MSFT', 6.75],
      ['KO', 14.55],
    ],
    deposit: 500,
  },
  'demo:wallet': {
    currency: 'USD',
    value: 6260,
    growth: 0.38,
    volatility: 0.035,
    positions: [
      ['BTC', 'Bitcoin', 'Crypto', 0.04, 41200, 98500],
      ['ETH', 'Ethereum', 'Crypto', 0.55, 2250, 3410],
      ['SOL', 'Solana', 'Crypto', 2.4, 96, 182],
    ],
    trades: [],
    dividends: [],
    deposit: 0,
  },
};

/** The buys and sales behind the demo holdings, for lots. */
export function demoLotActivities(connectionId, today = iso(Date.now())) {
  const details = demoDetails(connectionId, today);
  if (!details) return [];
  const activity = (position, kind, date, price, suffix) => ({
    externalId: `${position.externalId}:${suffix}`,
    symbol: position.symbol,
    kind,
    date,
    quantity: position.quantity,
    price,
    fees: '0.00',
    currency: position.currency,
  });
  return [
    ...details.positions.map(position =>
      activity(position, 'TradeOpen', position.openedAt, position.openPrice, 'open'),
    ),
    ...details.trades.flatMap(trade => [
      activity(
        trade,
        'TradeOpen',
        trade.openedAt,
        (Number(trade.invested) / Number(trade.quantity)).toFixed(12),
        'open',
      ),
      activity(
        trade,
        'TradeClose',
        trade.closedAt,
        ((Number(trade.invested) + Number(trade.pnl)) / Number(trade.quantity)).toFixed(12),
        'close',
      ),
    ]),
  ];
}

export function demoDetails(connectionId, today = iso(Date.now())) {
  const p = PORTFOLIOS[connectionId];
  if (!p) return null;
  const end = Date.parse(`${today}T12:00:00Z`);
  const days = 400;
  const seed = connectionId.length;
  // A year of daily values that grows by `growth` overall, wobbles by `volatility`, and ends at `value`.
  const raw = [];
  let level = 1;
  for (let i = 0; i < days; i++) {
    level *= 1 + p.growth / days + p.volatility * wave(i, seed) * 1.6;
    raw.push(level);
  }
  const scale = p.value / raw.at(-1);
  const balances = raw.map((v, i) => {
    const total = (v * scale).toFixed(2);
    return {
      date: iso(end - (days - 1 - i) * DAY),
      accounts: [{ currency: p.currency, total, cash: null, invested: null, pnl: null }],
    };
  });
  const money = n => n.toFixed(2);
  const positions = p.positions.map(([symbol, name, assetClass, quantity, open, price], i) => ({
    externalId: `demo-${symbol}`,
    instrumentId: null,
    name,
    symbol,
    copyId: null,
    copyName: null,
    openedAt: new Date(end - (300 - i * 37) * DAY).toISOString(),
    direction: 'Long',
    quantity: String(quantity),
    invested: money(quantity * open),
    pnl: money(quantity * (price - open)),
    fees: null,
    leverage: 1,
    openPrice: String(open),
    currency: p.currency,
    assetClass,
  }));
  const trades = p.trades.map(([symbol, name, daysAgo, quantity, invested, pnl]) => ({
    externalId: JSON.stringify([`demo-${symbol}-closed`, daysAgo]),
    positionId: `demo-${symbol}-closed`,
    name,
    symbol,
    copyName: null,
    direction: 'Long',
    openedAt: new Date(end - (daysAgo + 90) * DAY).toISOString(),
    closedAt: new Date(end - daysAgo * DAY).toISOString(),
    quantity: String(quantity),
    invested: money(invested),
    pnl: money(pnl),
    fees: '1.00',
    currency: p.currency,
  }));
  const activities = [];
  for (let m = 0; m < 12; m++) {
    const date = new Date(end - (m * 30 + 3) * DAY).toISOString();
    if (p.deposit) {
      activities.push({
        externalId: `demo-dep-${m}`,
        date,
        kind: 'Deposit',
        description: 'Monthly contribution',
        amount: money(p.deposit),
        currency: p.currency,
        positionId: null,
      });
    }
    if (m % 3 === 0) {
      for (const [symbol, amount] of p.dividends) {
        activities.push({
          externalId: `demo-div-${symbol}-${m}`,
          date,
          kind: 'Dividend',
          description: `${symbol} dividend`,
          amount: money(amount),
          currency: p.currency,
          positionId: null,
        });
      }
    }
  }
  const from = balances[0].date;
  activities.push(
    ...[...positions, ...trades].map(position => ({
      externalId: `${position.externalId}:plan-open`,
      date: position.openedAt,
      kind: 'TradeOpen',
      description: 'Sample investment buy',
      symbol: position.symbol,
      positionId: position.externalId,
      // Money out, as every source and a buy added by hand sign it.
      amount: `-${position.invested}`,
      currency: position.currency,
    })),
  );
  // The sample plan's buys, these six months: the index fund on the 1st, bitcoin every Monday (up to today).
  const [year, month] = today.split('-').map(Number);
  for (let back = 5; back >= 0; back--) {
    const first = new Date(Date.UTC(year, month - 1 - back, 1));
    const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    for (let day = 1; day <= days; day++) {
      const date = new Date(first.getTime() + (day - 1) * DAY).toISOString().slice(0, 10);
      if (date > today) break;
      const monday = new Date(`${date}T12:00:00Z`).getUTCDay() === 1;
      const buy =
        connectionId === 'demo:broker' && day === 1
          ? { symbol: 'VOO', amount: '400.00', id: back ? `demo-plan-buy-${date}` : 'demo-plan-buy' }
          : connectionId === 'demo:wallet' && monday
            ? { symbol: 'BTC', amount: '25.00', id: `demo-plan-btc-${date}` }
            : null;
      if (!buy) continue;
      activities.push({
        externalId: buy.id,
        date,
        kind: 'TradeOpen',
        description: 'Sample scheduled buy',
        symbol: buy.symbol,
        amount: `-${buy.amount}`,
        currency: p.currency,
      });
    }
  }
  return {
    version: 1,
    fetchedAt: new Date(end).toISOString(),
    positions,
    copies: [],
    trades,
    balances,
    activities,
    coverage: {
      from,
      to: today,
      activityFrom: from,
      activityTo: today,
      closedTradesComplete: true,
      lifetimeComplete: false,
    },
    warnings: [],
  };
}

export function demoWorkspace(now = new Date()) {
  const date = iso(now);
  const threeYearsBack = iso(new Date(now.getFullYear() - 3, now.getMonth(), Math.min(now.getDate(), 28)));
  const definitions = [
    ['cash', 'Everyday account', 'Sample Bank', 'Cash', 'EUR', '12450.00', '1'],
    ['rev', 'Travel card', 'Sample Fintech', 'Cash', 'EUR', '3260.50', '1'],
    ['ibkr', 'Long-term portfolio', 'Sample Broker', 'Investments', 'USD', '28750.00', '0.92', 'demo:broker'],
    ['crypto', 'Crypto wallet', 'Sample Wallet', 'Crypto', 'USD', '6260.00', '0.92', 'demo:wallet'],
    ['home', 'Apartment', 'Manual valuation', 'Property', 'EUR', '185000.00', '1'],
    ['gold', 'Physical gold', 'Manual valuation', 'Metals', 'EUR', '5400.00', '1'],
    ['loan', 'Home mortgage', 'Sample Lender', 'Debt', 'EUR', '96500.00', '1'],
    ['card', 'Credit card', 'Sample Bank', 'Debt', 'EUR', '840.00', '1'],
  ];
  // A typical month, repeated for six months with small variations.
  const month = [
    [1, 'Salary', '4200.00', 'Income', 'Salary', 'cash'],
    [2, 'Mortgage payment', '850.00', 'Expense', 'Housing', 'cash'],
    [3, 'Weekly groceries', '124.60', 'Expense', 'Groceries', 'rev'],
    [4, 'Electricity', '87.40', 'Expense', 'Utilities', 'cash'],
    [5, 'Dinner with friends', '54.00', 'Expense', 'Food & drink', 'rev'],
    [6, 'Monthly ETF contribution', '500.00', 'Contribution', 'Investing', 'cash'],
    [7, 'Travel card top-up', '300.00', 'Transfer', 'Internal transfer', 'cash'],
    [8, 'Coffee & lunch', '26.80', 'Expense', 'Food & drink', 'rev'],
    [10, 'Supermarket', '98.20', 'Expense', 'Groceries', 'rev'],
    [12, 'Metro pass', '27.00', 'Expense', 'Transport', 'rev'],
    [14, 'Internet', '32.00', 'Expense', 'Utilities', 'cash'],
    [17, 'Streaming subscriptions', '23.98', 'Expense', 'Subscriptions', 'rev'],
    [19, 'Pharmacy', '18.45', 'Expense', 'Health', 'rev'],
    [21, 'Weekend trip', '186.00', 'Expense', 'Travel', 'rev'],
    [24, 'Groceries', '87.35', 'Expense', 'Groceries', 'rev'],
    [27, 'Card repayment', '640.00', 'Transfer', 'Card repayment', 'cash'],
  ];
  // Where the travel card was used, as a card source would say: around home, and a weekend away each month.
  const home = { country: 'PT', city: 'Lisbon', lat: 38.722, lon: -9.139 };
  const away = [
    { country: 'ES', city: 'Barcelona', lat: 41.387, lon: 2.17 },
    { country: 'FR', city: 'Paris', lat: 48.857, lon: 2.352 },
    { country: 'IT', city: 'Rome', lat: 41.903, lon: 12.496 },
  ];
  const placeOf = (category, accountId, back) => {
    if (accountId !== 'rev' || category === 'Subscriptions') return null;
    return category === 'Travel' ? away[back % away.length] : home;
  };
  const transactions = [];
  for (let back = 5; back >= 0; back--) {
    const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
    for (const [day, description, amount, kind, category, accountId] of month) {
      // Everyday spending jitters (±8%, up to 9 days) so only bills look recurring.
      const vary = kind === 'Expense' && !['Housing', 'Utilities', 'Subscriptions', 'Transport'].includes(category);
      const shift = vary ? Math.round(9 * Math.sin(back * 5 + day * 2)) : 0;
      const usual = Math.min(28, Math.max(1, day + shift));
      // The current month is fitted into the days so far, so sample data looks complete on any date, even the 1st.
      const fitted = back === 0 ? Math.max(1, Math.ceil((usual * Math.min(28, now.getDate())) / 28)) : usual;
      const d = new Date(first.getFullYear(), first.getMonth(), fitted);
      const fixed = category === 'Subscriptions' && back <= 1 ? '26.98' : amount;
      const value = vary ? (Number(amount) * (1 + 0.08 * Math.sin(back * 3 + day))).toFixed(2) : fixed;
      transactions.push({
        id: `demo-${back}-${day}`,
        date: iso(d.getTime() - d.getTimezoneOffset() * 60_000),
        description,
        amount: value,
        kind,
        category,
        accountId,
        ...(kind === 'Expense' && placeOf(category, accountId, back)
          ? { place: placeOf(category, accountId, back) }
          : {}),
      });
    }
  }
  return {
    version: 1,
    demo: true,
    accounts: definitions.map(([id, name, institution, kind, currency, amount, fx, connection]) => ({
      id,
      name,
      institution,
      kind,
      currency,
      amount,
      fx,
      asOf: date,
      fxDate: date,
      // A hand-valued account has a record from three years back (the same value), so the sample's net worth line has
      // evidence for every day it draws instead of borrowing today's value for the past.
      ...(!connection ? { valuations: [{ date: threeYearsBack, amount }] } : {}),
      ...(connection
        ? {
            source: {
              providerId: 'demo',
              connectionId: connection,
              externalAccountId: connection,
              asOf: now.toISOString(),
            },
          }
        : {}),
    })),
    transactions,
  };
}
