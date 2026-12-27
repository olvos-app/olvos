// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// eToro account snapshot: the reported portfolio total, with cash and holdings as a breakdown.
import { currencies } from '../../../shared/core/domain.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { ConnectorError } from '../sdk.mjs';
const invalid = () =>
  new ConnectorError('invalid_response', 'eToro returned an unsupported portfolio response. Nothing was imported.');

// Round the provider's decimal representation once, at the currency boundary.
export function moneyDecimal(value, precision = 2) {
  const s = String(value);
  const match = /^(-?)(\d{1,18})(?:\.(\d{1,18}))?(?:e([+-]?\d{1,2}))?$/i.exec(s);
  if (!match || Math.abs(Number(match[4] || 0)) > 18) throw invalid();
  const negative = match[1] === '-',
    fraction = match[3] || '';
  const digits = BigInt(match[2] + fraction),
    shift = precision - fraction.length + Number(match[4] || 0);
  const divisor = shift < 0 ? 10n ** BigInt(-shift) : 1n;
  const units = shift >= 0 ? digits * 10n ** BigInt(shift) : (digits + divisor / 2n) / divisor;
  if (units >= 10n ** BigInt(12 + precision)) throw invalid();
  return (
    (negative && units ? '-' : '') +
    (units / 10n ** BigInt(precision)).toString() +
    (precision ? `.${(units % 10n ** BigInt(precision)).toString().padStart(precision, '0')}` : '')
  );
}
function number(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid();
  return value;
}
function id(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw invalid();
  return String(value);
}
function array(value) {
  if (!Array.isArray(value) || value.length > 10000) throw invalid();
  return value;
}

export function normalizeEtoro(data, fetchedAt) {
  if (
    !data ||
    !Object.hasOwn(currencies, data.accountCurrency) ||
    typeof data.timestamp !== 'string' ||
    !Number.isFinite(Date.parse(data.timestamp))
  ) {
    throw invalid();
  }
  const asOf = new Date(data.timestamp).toISOString();
  if (Date.parse(asOf) > Date.parse(fetchedAt) + 300_000) throw invalid();
  const currency = data.accountCurrency,
    precision = currencies[currency],
    totals = data.accountTotals;
  if (!totals || number(totals.accountTotalValue) < 0) throw invalid();
  const holdings = [];
  let copyHoldingsUnavailable = false;
  function instruments(items, group) {
    for (const item of array(items)) {
      const instrumentId = id(item.instrumentId);
      holdings.push({
        externalId: `${group}:${instrumentId}`,
        instrumentId,
        group,
        quantity: String(number(item.netUnits)),
        value: moneyDecimal(number(item.liquidationValueAccountCurrency), precision),
        currency,
      });
    }
  }
  instruments(data.instrumentAggregates, 'direct');
  const copies = array(data.mirrors).map(mirror => {
    const externalId = id(mirror.mirrorId);
    if (mirror.instrumentAggregates == null) copyHoldingsUnavailable = true;
    else instruments(mirror.instrumentAggregates, `copy:${externalId}`);
    return {
      externalId,
      value: moneyDecimal(number(mirror.mirrorTotals?.mirrorLiquidationValue), precision),
      cash: moneyDecimal(number(mirror.mirrorAvailableCash), precision),
      currency,
    };
  });
  if (
    new Set(holdings.map(h => h.externalId)).size !== holdings.length ||
    new Set(copies.map(c => c.externalId)).size !== copies.length
  ) {
    throw invalid();
  }
  return {
    version: 1,
    fetchedAt,
    accounts: [
      {
        externalId: `${id(data.cid)}:${currency}`,
        name: 'eToro portfolio',
        institution: 'eToro',
        kind: 'Investments',
        currency,
        amount: moneyDecimal(totals.accountTotalValue, precision),
        asOf,
        cash: moneyDecimal(number(totals.accountAvailableCash), precision),
        holdings,
        copies,
      },
    ],
    warnings: [
      'Portfolio value includes its cash and copied investments. Components are shown for reference and are not added again.',
      ...(copyHoldingsUnavailable
        ? [
            'eToro did not include detailed holdings for some copied portfolios. Their reported totals are included; the instrument breakdown is incomplete.',
          ]
        : []),
      'Other eToro cash accounts are not read. eToro doesn’t date deposits and withdrawals here; import an account statement to add them.',
      ...(Date.parse(fetchedAt) - Date.parse(asOf) > DAY
        ? ['The provider snapshot is more than 24 hours old. Compare its date with eToro before applying it.']
        : []),
    ],
  };
}
