// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic raw quoteSummary modules shared by server and browser tests; no live financial data.
const raw = value => ({ raw: value });
export function marketFactsFixture(symbol = 'SMPL') {
  const fund = symbol.startsWith('EXON');
  const bond = symbol === 'EXON.MI';
  const coin = symbol === 'EXCN-EUR';
  if (symbol === 'EMPTY') return { quoteSummary: { result: [{}], error: null } };
  const data = {
    price: {
      symbol,
      currency: 'EUR',
      quoteType: coin ? 'CRYPTOCURRENCY' : fund ? 'ETF' : 'EQUITY',
      regularMarketTime: raw(1792497600),
      marketCap: raw(1234567890),
    },
    summaryDetail: { fiftyTwoWeekLow: raw(90), fiftyTwoWeekHigh: raw(140), averageVolume: raw(123456) },
  };
  if (coin) {
    Object.assign(data.summaryDetail, {
      circulatingSupply: raw(18000000),
      maxSupply: raw(21000000),
      volume24Hr: raw(87654321),
    });
  } else if (fund) {
    data.summaryDetail.totalAssets = raw(987654321);
    data.summaryDetail.yield = { raw: 0.035, fmt: '3.50%' };
    data.defaultKeyStatistics = { fundInceptionDate: raw(946684800) };
    data.fundProfile = {
      categoryName: bond ? 'Euro government bonds' : 'Global equity',
      feesExpensesInvestment: { annualReportExpenseRatio: { raw: 0.002, fmt: '0.20%' } },
    };
    data.topHoldings = {
      holdings: [{ symbol: 'SMPL', holdingName: 'Sample Shares Inc.', holdingPercent: raw(0.06) }],
      sectorWeightings: [{ technology: raw(0.25) }, { industrials: raw(0.15) }],
      ...(bond ? { bondHoldings: { duration: raw(6.5), maturity: raw(8.25) } } : {}),
    };
  } else {
    Object.assign(data.summaryDetail, {
      trailingPE: raw(21.5),
      priceToSalesTrailing12Months: raw(4.25),
      dividendYield: { raw: 0.025, fmt: '2.50%' },
      payoutRatio: raw(0.4),
    });
    data.defaultKeyStatistics = { forwardPE: raw(18), priceToBook: raw(3.5), trailingEps: raw(6.25), beta: raw(1.1) };
    data.financialData = {
      financialCurrency: 'EUR',
      profitMargins: raw(0.12),
      revenueGrowth: raw(-0.05),
      numberOfAnalystOpinions: raw(14),
      recommendationKey: 'buy',
      targetLowPrice: raw(100),
      targetMeanPrice: raw(125),
      targetHighPrice: raw(150),
    };
    // 2026-12-11 to 2026-12-18 for the results; the dividend goes ex on 2026-11-27 and is paid on 2026-12-04.
    data.calendarEvents = {
      earnings: { earningsDate: [raw(1797552000), raw(1796947200)] },
      exDividendDate: raw(1795737600),
      dividendDate: raw(1796342400),
    };
    // Quarters ending 2026-09-30 and 2026-06-30, newest first as the provider lists them.
    data.earningsHistory = {
      history: [
        { quarter: raw(1790726400), epsActual: raw(1.2), epsEstimate: raw(1.3), surprisePercent: raw(-0.077) },
        { quarter: raw(1782777600), epsActual: raw(1.5), epsEstimate: raw(1.4), surprisePercent: raw(0.071) },
      ],
    };
    data.assetProfile = {
      sector: 'Industrials',
      industry: 'Example equipment',
      country: 'Example country',
      fullTimeEmployees: 12345,
      longBusinessSummary: 'Sample Shares makes synthetic equipment for example customers. '.repeat(12),
      website: 'https://example.com/business',
    };
  }
  return { quoteSummary: { result: [data], error: null } };
}
