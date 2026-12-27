// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Estimated prices for US Treasuries, which the free price service doesn't quote: the daily par yield curve and each
// security's terms from TreasuryDirect. Only CUSIPs are sent, never quantities or amounts; TIPS and FRNs stay unpriced.
import { addMonthsClamped, DAY, utcDay } from '../../shared/core/period.mjs';
import { readText } from '../lib/http.mjs';
import { BROWSER_UA } from '../operations/useragent.mjs';

const CURVE = year =>
  `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
const SECURITY = cusip => `https://www.treasurydirect.gov/TA_WS/securities/search?cusip=${cusip}&format=json`;
const FRESH_MS = 12 * 3_600_000; // the curve is published once a business day
const SECURITY_MS = 30 * DAY; // a security's terms never change; reopenings share them
const MISSING_MS = 7 * DAY;
// Curve columns → years to maturity.
const TENORS = {
  '1 Mo': 1 / 12,
  '1.5 Month': 1.5 / 12,
  '2 Mo': 2 / 12,
  '3 Mo': 3 / 12,
  '4 Mo': 4 / 12,
  '6 Mo': 6 / 12,
  '1 Yr': 1,
  '2 Yr': 2,
  '3 Yr': 3,
  '5 Yr': 5,
  '7 Yr': 7,
  '10 Yr': 10,
  '20 Yr': 20,
  '30 Yr': 30,
};
// Broker quantities count face value in units of $1, $100 or $1,000; prices are quoted per $100.
export const UNIT_SIZES = [1, 100, 1000];

const charValue = c => (/\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);

/** A valid CUSIP's check digit (the last of nine characters). */
export function cusipValid(cusip) {
  if (!/^[0-9A-Z]{8}\d$/.test(cusip)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    let v = charValue(cusip[i]);
    if (i % 2 === 1) v *= 2;
    sum += Math.floor(v / 10) + (v % 10);
  }
  return (10 - (sum % 10)) % 10 === Number(cusip[8]);
}

/** A valid ISIN's check digit (Luhn over the letters spelled as numbers). */
export function isinValid(isin) {
  if (!/^[A-Z]{2}[0-9A-Z]{9}\d$/.test(isin)) return false;
  const digits = [...isin].map(charValue).join('');
  let sum = 0;
  for (let i = digits.length - 1, double = false; i >= 0; i--, double = !double) {
    let d = Number(digits[i]);
    if (double) d *= 2;
    sum += d > 9 ? d - 9 : d;
  }
  return sum % 10 === 0;
}

/** The CUSIP of a US Treasury security named by its CUSIP (912…) or ISIN (US912…), or null. */
export function treasuryCusip(code) {
  const s = String(code ?? '')
    .trim()
    .toUpperCase();
  if (s.length === 9 && s.startsWith('912') && cusipValid(s)) return s;
  if (s.length === 12 && s.startsWith('US912') && isinValid(s) && cusipValid(s.slice(2, 11))) return s.slice(2, 11);
  return null;
}

/** The daily par yield curve CSV → [{ date, yields: [[years, percent]] }], newest first. Strict: odd rows are skipped. */
export function parseCurve(csv) {
  const lines = String(csv).trim().split(/\r?\n/);
  const header = lines[0]?.split(',').map(h => h.replace(/"/g, '').trim()) ?? [];
  if (header[0] !== 'Date') return [];
  const rows = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cells[0]?.trim() ?? '');
    if (!m) continue;
    const yields = [];
    header.forEach((name, i) => {
      const years = TENORS[name];
      const value = Number(cells[i]);
      if (years !== undefined && cells[i]?.trim() && Number.isFinite(value) && value > -5 && value < 50) {
        yields.push([years, value]);
      }
    });
    if (yields.length >= 4) rows.push({ date: `${m[3]}-${m[1]}-${m[2]}`, yields: yields.sort((a, b) => a[0] - b[0]) });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** The curve's yield (percent) for a remaining life in years: straight lines between tenors, flat beyond the ends. */
export function yieldAt(yields, years) {
  if (years <= yields[0][0]) return yields[0][1];
  for (let i = 1; i < yields.length; i++) {
    const [x1, y1] = yields[i];
    if (years <= x1) {
      const [x0, y0] = yields[i - 1];
      return y0 + ((y1 - y0) * (years - x0)) / (x1 - x0);
    }
  }
  return yields.at(-1)[1];
}

const parseDay = date => Date.parse(`${date}T00:00:00Z`);
const iso = time => new Date(time).toISOString().slice(0, 10);

const lastDayOf = date => iso(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0));
const isLastDay = date => lastDayOf(date) === date;

/** Clean price per $100 of face value from a yield (percent, bond-equivalent); null once matured. */
export function cleanPrice({ coupon, maturity, perYear }, yieldPercent, today) {
  const days = (parseDay(maturity) - parseDay(today)) / DAY;
  if (!(days > 0)) return null;
  const y = yieldPercent / 100;
  if (!coupon) return 100 / (1 + (y * days) / 365);
  const months = 12 / perYear;
  // Coupon dates run back from maturity, each counted from the maturity itself so a month-end maturity keeps
  // month-end coupons (31 August → 28 February → 31 August): the next one after today and the one before it.
  const monthEnd = isLastDay(maturity);
  const couponDate = k => {
    const date = addMonthsClamped(maturity, -k * months);
    return monthEnd ? lastDayOf(date) : date;
  };
  let count = 1;
  while (couponDate(count) > today) count++;
  const next = couponDate(count - 1);
  const previous = couponDate(count);
  const fraction = (parseDay(next) - parseDay(today)) / (parseDay(next) - parseDay(previous));
  const payment = coupon / perYear;
  const rate = y / perYear;
  let dirty = 0;
  for (let k = 0; k < count; k++) dirty += payment / (1 + rate) ** (k + fraction);
  dirty += 100 / (1 + rate) ** (count - 1 + fraction);
  return dirty - payment * (1 - fraction);
}

/**
 * The face-value unit ($1, $100 or $1,000) a broker counts in: the one whose price is closest to what was paid per
 * unit. Null when nothing was paid, or no unit comes within a factor of two.
 */
export function unitSize(pricePer100, costPerUnit) {
  if (!(costPerUnit > 0) || !(pricePer100 > 0)) return null;
  let best = null;
  for (const size of UNIT_SIZES) {
    const distance = Math.abs(Math.log(costPerUnit / ((pricePer100 * size) / 100)));
    if (distance < Math.log(2) && (!best || distance < best.distance)) best = { size, distance };
  }
  return best?.size ?? null;
}

/** A TreasuryDirect record → { coupon, maturity, perYear } for a fixed-rate bill, note or bond, or null. */
export function termsOf(records) {
  const list = Array.isArray(records) ? records : [];
  const record = list
    .filter(r => r && typeof r.maturityDate === 'string')
    .sort((a, b) => String(b.issueDate).localeCompare(String(a.issueDate)))[0];
  if (!record) return null;
  if (record.inflationProtected === 'Yes' || record.floatingRate === 'Yes' || ['TIPS', 'FRN'].includes(record.type)) {
    return null;
  }
  const maturity = record.maturityDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(maturity)) return null;
  if (record.securityType === 'Bill') return { coupon: 0, maturity, perYear: 0 };
  // A note or bond needs its coupon: a missing one is unknown terms, never 0%.
  if (
    !['Note', 'Bond'].includes(record.securityType) ||
    !/^\d+(\.\d+)?$/.test(String(record.interestRate ?? '').trim())
  ) {
    return null;
  }
  const coupon = Number(record.interestRate);
  const perYear = { 'Semi-Annual': 2, Quarterly: 4, Annual: 1 }[record.frequencyOfInterestPayments] ?? 2;
  if (!(coupon > 0 && coupon < 30)) return null;
  return { coupon, maturity, perYear };
}

/**
 * Estimated prices for Treasury holdings, cached: the curve twice a day, each security's terms monthly. Asks nothing
 * while prices are off (the same switch as market prices).
 */
export function createTreasuries(store, { fetchImpl = fetch, now = () => new Date(), enabled = () => true } = {}) {
  async function get(url, limit) {
    const r = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: 'text/csv, application/json', 'User-Agent': BROWSER_UA },
    });
    if (!r.ok) throw Error('unavailable');
    const text = await readText(r, limit, 'unavailable');
    return text;
  }

  async function cached(key, ttl, load, generation) {
    const saved = store.cache.get(key);
    const age = saved ? now().getTime() - Date.parse(saved.fetchedAt) : Infinity;
    if (saved && age < (saved.missing ? MISSING_MS : ttl)) return saved.missing ? null : saved.value;
    try {
      const value = await load();
      if (generation !== store.generation() || !enabled()) return null; // restored, erased or switched off meanwhile
      store.cache.put(
        key,
        value === null ? { missing: true, fetchedAt: now().toISOString() } : { value, fetchedAt: now().toISOString() },
      );
      return value;
    } catch {
      return saved && !saved.missing ? saved.value : null; // offline: an older answer is still the best one
    }
  }

  /** The newest curve published on or before today (this year's file, or last year's early in January). */
  async function curve(today, generation) {
    const year = Number(today.slice(0, 4));
    for (const y of [year, year - 1]) {
      if (generation !== store.generation() || !enabled()) return null;
      const rows = await cached(
        `treasury:curve:v1:${y}`,
        FRESH_MS,
        async () => {
          const found = parseCurve(await get(CURVE(y), 2_000_000));
          // Nothing readable is a failed answer, asked again next time, not a year without a curve.
          if (!found.length) throw Error('unavailable');
          return found;
        },
        generation,
      );
      const row = rows?.find(r => r.date <= today);
      if (row) return row;
    }
    return null;
  }

  const terms = (cusip, generation) =>
    cached(
      `treasury:security:v1:${cusip}`,
      SECURITY_MS,
      async () => termsOf(JSON.parse(await get(SECURITY(cusip), 500_000))),
      generation,
    );

  /** Prices for USD Treasury positions, per unit of the broker's quantity: { symbol: { price, currency, date } }. */
  async function quotes(positions, currency, { generation = store.generation() } = {}) {
    const result = {};
    if (!enabled() || currency !== 'USD') return result;
    const today = utcDay(now());
    const held = positions.filter(p => treasuryCusip(p.symbol) && Number(p.quantity) > 0);
    if (!held.length) return result;
    // One generation for the whole batch (the caller's, when it started earlier): erased, restored or switched off
    // meanwhile, nothing more is asked, kept or returned.
    const current = () => enabled() && generation === store.generation();
    if (!current()) return {};
    const row = await curve(today, generation);
    if (!row || !current()) return {};
    for (const p of held) {
      if (!current()) return {};
      const security = await terms(treasuryCusip(p.symbol), generation);
      if (!current()) return {};
      if (!security) continue;
      const years = (parseDay(security.maturity) - parseDay(today)) / DAY / 365.25;
      const price = cleanPrice(security, yieldAt(row.yields, years), today);
      const size = price && unitSize(price, Number(p.invested) / Number(p.quantity));
      if (!size) continue; // matured, or no cost to tell the broker's unit by: unknown, never a guess
      if (!current()) return {};
      result[p.symbol] = {
        price: String(Number(((price * size) / 100).toPrecision(10))),
        currency,
        date: row.date,
        estimated: 'treasury-curve',
      };
    }
    return current() ? result : {};
  }

  /** Each held US Treasury's maturity day from its TreasuryDirect record: { symbol: 'YYYY-MM-DD' }; nothing guessed. */
  async function maturities(symbols, { generation = store.generation() } = {}) {
    const result = {};
    if (!enabled()) return result;
    const current = () => enabled() && generation === store.generation();
    for (const symbol of new Set(symbols)) {
      const cusip = treasuryCusip(symbol);
      if (!cusip) continue;
      if (!current()) return {};
      const security = await terms(cusip, generation);
      if (security?.maturity) result[symbol] = security.maturity;
    }
    return current() ? result : {};
  }
  return { quotes, maturities };
}
