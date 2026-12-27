// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// eToro account statement (XLSX/CSV export) → closed trades and account activity.
import { currencies } from '../../../shared/core/domain.mjs';
import { key, statementDate, statementNumber } from '../../sources/files.mjs';
import { decimal, hash, recordIdentity, validateRecord } from '../../storage/history.mjs';
import { moneyDecimal } from './snapshot.mjs';

const tradeHeaders = {
  position: ['positionid'],
  name: ['action', 'instrumentname', 'instrument', 'symbol'],
  quantity: ['unitscontracts', 'units'],
  opened: ['opendate', 'opentimestamp'],
  closed: ['closedate', 'closetimestamp'],
  amount: ['amount', 'investment', 'investedamount'],
  pnl: ['profitusd', 'profitlossusd', 'netprofit', 'profit'],
  direction: ['longshort', 'direction'],
  leverage: ['leverage'],
  openPrice: ['openrate', 'openprice'],
  closePrice: ['closerate', 'closeprice'],
  fees: ['totalfeesusd', 'feesusd', 'totalfees', 'fees'],
  currency: ['currency', 'accountcurrency'],
  copy: ['copiedfrom'],
  isin: ['isin'],
  // Stocks, ETF, Crypto or CFD: whether the position held the asset itself.
  type: ['type'],
  spread: ['spreadfeesusd'],
  marketSpread: ['marketspreadusd'],
  overnight: ['overnightfeesanddividends', 'rolloverfeesanddividends', 'rolloverfeesandswaps'],
};
const activityHeaders = {
  date: ['date'],
  type: ['type'],
  description: ['details', 'description'],
  amount: ['amount', 'amountusd'],
  position: ['positionid'],
  currency: ['currency', 'accountcurrency'],
  reference: ['transactionid', 'referenceid', 'activityid'],
  balance: ['balance'],
  symbol: ['symbol', 'ticker'],
};
function columns(headers, aliases) {
  const normalized = headers.map(key);
  const result = {};
  for (const [field, values] of Object.entries(aliases)) {
    const indices = normalized.flatMap((h, i) => (values.includes(h) ? [i] : []));
    if (indices.length > 1) throw Error('Ambiguous duplicate statement columns.');
    result[field] = indices[0] ?? -1;
  }
  return result;
}
/** The statement's Type column in the names the API uses (server/connectors/etoro/details.mjs). */
const ASSET_CLASSES = { stocks: 'Stocks', stock: 'Stocks', etf: 'ETF', etfs: 'ETF', crypto: 'Crypto', cfd: 'CFD' };
const assetClassOf = value => ASSET_CLASSES[key(value)] ?? null;
const holdingOf = assetClass =>
  assetClass === 'CFD' ? 'cfd' : ['Stocks', 'ETF', 'Crypto'].includes(assetClass) ? 'asset' : null;
function findTable(sheet) {
  for (let i = 0; i < Math.min(40, sheet.rows.length); i++) {
    const row = sheet.rows[i];
    const trade = columns(row, tradeHeaders),
      activity = columns(row, activityHeaders);
    if (['position', 'name', 'quantity', 'opened', 'closed', 'amount', 'pnl'].every(k => trade[k] >= 0)) {
      return { kind: 'trade', columns: trade, start: i + 1 };
    }
    if (['date', 'type', 'description', 'amount'].every(k => activity[k] >= 0)) {
      return { kind: 'activity', columns: activity, start: i + 1 };
    }
  }
  return null;
}
// Copy start/stop and mirror funding move cash between the account and its copy portfolios: net-worth neutral.
function movement(type) {
  const s = key(type);
  if (/split|spinoff|merger|tender|corporateaction|stockdividend|reinvestment/.test(s)) return 'Adjustment';
  if (s.includes('copy') || s.includes('mirror')) return 'CopyTransfer';
  if (s.includes('staking')) return 'Staking';
  if (s.includes('spread')) return 'Fee';
  if (s.includes('dividend')) return 'Dividend';
  if (s.includes('tax') || s === 'sdrt' || s.includes('stampduty')) return 'Tax';
  if (s.includes('fee') || s.includes('charge')) return 'Fee';
  if (s.includes('refund')) return 'Adjustment';
  if (s.includes('interest')) return 'Interest';
  if (s.includes('deposit')) return 'Deposit';
  if (s.includes('withdraw')) return 'Withdrawal';
  if (s.includes('transfer')) return 'Transfer';
  if (s === 'openposition' || s === 'positionopened') return 'TradeOpen';
  if (s === 'positionclosed' || s === 'closeposition') return 'TradeClose';
  if (s.includes('adjustment')) return 'Adjustment';
  throw Error('Unsupported activity type; review this row before importing.');
}
export function parseStatementSheets(file, options = {}) {
  const dateFormat = options.dateFormat === 'mdy' ? 'mdy' : 'dmy',
    numberFormat = options.numberFormat === 'comma' ? 'comma' : 'dot';
  const entries = [],
    errors = [],
    ignored = [];
  // Whether the file had a Closed Positions table at all, so its period can vouch for every position closed in it.
  let closedPositions = false;
  const occurrences = new Map();
  for (const sheet of file.sheets) {
    const table = findTable(sheet);
    if (!table) {
      ignored.push(sheet.name);
      continue;
    }
    if (table.kind === 'trade') closedPositions = true;
    for (let index = table.start; index < sheet.rows.length; index++) {
      const row = sheet.rows[index];
      if (row.every(v => v === '' || v === null || v === undefined)) continue;
      try {
        if (row.some(v => v && typeof v === 'object' && !(v instanceof Date))) {
          throw Error('Formula or unsupported cells in this data row. Export values only.');
        }
        const get = name => (table.columns[name] >= 0 ? row[table.columns[name]] : ''),
          str = name => String(get(name) ?? '').trim(),
          num = name => statementNumber(get(name), numberFormat);
        const currency = str('currency') || 'USD';
        if (currency !== 'USD') throw Error('This import profile requires USD amounts.');
        const money = name => moneyDecimal(num(name), currencies[currency]);
        let record;
        if (table.kind === 'trade') {
          let positionId = str('position');
          if (!/^\d+$/.test(positionId)) throw Error('Missing or invalid position ID.');
          positionId = BigInt(positionId).toString();
          const action = str('name');
          let direction = str('direction');
          if (!direction) {
            if (/^buy\s/i.test(action)) direction = 'Long';
            else if (/^sell\s/i.test(action)) direction = 'Short';
            else throw Error('Missing Long / Short direction.');
          }
          direction = /^(long|buy)$/i.test(direction)
            ? 'Long'
            : /^(short|sell)$/i.test(direction)
              ? 'Short'
              : direction;
          const name = action.replace(/^(buy|sell)\s+/i, '').slice(0, 200),
            quantity = decimal(num('quantity'));
          record = {
            positionId,
            instrumentId: null,
            externalId: '',
            name,
            symbol: /^[A-Z][A-Z0-9./-]{0,23}$/.test(name) ? name : null,
            openedAt: statementDate(get('opened'), dateFormat),
            closedAt: statementDate(get('closed'), dateFormat),
            quantity,
            invested: money('amount'),
            pnl: money('pnl'),
            fees: str('fees') ? money('fees') : null,
            direction,
            leverage: str('leverage') ? Number(num('leverage')) : 1,
            openPrice: str('openPrice') ? Number(num('openPrice')) : null,
            closePrice: str('closePrice') ? Number(num('closePrice')) : null,
            currency,
            copyName: str('copy') && str('copy') !== '-' ? str('copy') : null,
            isin: str('isin') || null,
            ...(assetClassOf(str('type')) ? { assetClass: assetClassOf(str('type')) } : {}),
            // Whether this position held the asset itself: only the statement's Type says so, position by position.
            ...(holdingOf(assetClassOf(str('type'))) ? { holding: holdingOf(assetClassOf(str('type'))) } : {}),
          };
          record.feeBreakdown = Object.fromEntries(
            ['spread', 'marketSpread', 'overnight']
              .filter(field => str(field) && str(field) !== '-')
              .map(field => [field, money(field)]),
          );
          record.externalId = recordIdentity('trade', record);
        } else {
          const kind = movement(str('type')),
            date = statementDate(get('date'), dateFormat),
            description = (str('description') && str('description') !== '-' ? str('description') : str('type')).slice(
              0,
              200,
            ),
            positionId = /^\d+$/.test(str('position')) ? BigInt(str('position')).toString() : null;
          record = {
            externalId: str('reference') || null,
            date,
            kind,
            description,
            amount: money('amount'),
            currency,
            positionId,
          };
          if (/split|spinoff|merger|tender|corporateaction|stockdividend|reinvestment/.test(key(str('type')))) {
            record.symbol = str('symbol') || null;
            record.corporateAction = {
              type: 'unknown',
              reason:
                'eToro account activity does not report a verified action ratio, before/after quantities or allocated basis.',
            };
          }
          if (str('balance') && str('balance') !== '-') record.balance = money('balance');
          if (!record.externalId) {
            const signature = hash([
              date,
              kind,
              description,
              record.amount,
              currency,
              positionId,
              record.balance || '',
            ]);
            const occurrence = occurrences.get(signature) || 0;
            occurrences.set(signature, occurrence + 1);
            record.externalId = `statement:${signature}:${occurrence}`;
          }
        }
        validateRecord(table.kind, record);
        entries.push({ sheet: sheet.name, row: index + 1, kind: table.kind, record });
      } catch (error) {
        errors.push({ sheet: sheet.name, row: index + 1, message: error.message });
      }
    }
  }
  // Statement period (Account Summary "Start Date"/"End Date") tells how far cash movements are complete.
  let period = null;
  try {
    const rows = file.sheets.flatMap(s => s.rows),
      find = label => rows.find(r => key(r[0]) === label)?.[1];
    const start = find('startdate'),
      end = find('enddate');
    if (start && end) {
      period = { from: statementDate(start, dateFormat).slice(0, 10), to: statementDate(end, dateFormat).slice(0, 10) };
    }
  } catch {
    period = null;
  }
  if (entries.length + errors.length > 50000) throw Error('This import exceeds 50,000 data rows.');
  if (!entries.length && !errors.length) {
    throw Error('No supported Closed Positions or Account Activity table was found. Use an English eToro statement.');
  }
  return {
    entries,
    errors,
    ignored,
    period,
    closedPositions,
    fingerprint: file.fingerprint,
    warnings: [
      'Statement timestamps are interpreted as UTC. Confirm the date and number format before importing.',
      'Cash movements stay in source history; account balances and the spending ledger are not rewritten.',
      'Summary sheets and the separate Dividends tax breakdown are not added again. Account Activity supplies paid dividends and listed fees.',
      'Activity rows without a transaction reference use date, amount, position, description and running balance for duplicate matching. Review identical repeated payments carefully.',
    ],
  };
}
