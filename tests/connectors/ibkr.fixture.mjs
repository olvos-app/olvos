// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fake IBKR Flex Web Service with a synthetic statement (not real account data).
export const fields = { token: '123456789012345678901234', queryId: '987654' }; // secret-scan: allow (synthetic IBKR token: digits only)
export const behaviour = { generating: 0 };
export const calls = [];

const xml = body =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    status: 200,
    headers: { 'content-type': 'text/xml' },
  });

export const statement = `<FlexQueryResponse queryName="Olvos" type="AF"><FlexStatements count="1">
<FlexStatement accountId="U1234567" fromDate="20251029" toDate="20261027" period="Last365CalendarDays" whenGenerated="20261028;083000">
  <AccountInformation accountId="U1234567" currency="EUR" name="Sample Person" accountType="Individual" />
  <EquitySummaryInBase>
    <EquitySummaryByReportDateInBase accountId="U1234567" currency="EUR" reportDate="20260930" cash="1000" stock="9000" total="10000" />
    <EquitySummaryByReportDateInBase accountId="U1234567" currency="EUR" reportDate="20261027" cash="1500" stock="9800.55" total="11300.55" />
  </EquitySummaryInBase>
  <OpenPositions>
    <OpenPosition accountId="U1234567" currency="USD" fxRateToBase="0.9" assetCategory="STK" symbol="VTI" description="VANGUARD TOTAL STOCK MKT ETF" conid="12345" position="20" markPrice="300" positionValue="6000" costBasisMoney="5000" costBasisPrice="250" fifoPnlUnrealized="1000" levelOfDetail="SUMMARY" />
    <OpenPosition accountId="U1234567" currency="EUR" fxRateToBase="1" assetCategory="STK" symbol="ASML" description="ASML HOLDING NV" conid="67890" position="5" markPrice="900" positionValue="4500" costBasisMoney="4800" costBasisPrice="960" fifoPnlUnrealized="-300" levelOfDetail="SUMMARY" />
    <OpenPosition accountId="U1234567" currency="EUR" fxRateToBase="1" symbol="ASML" conid="67890" position="5" levelOfDetail="LOT" />
  </OpenPositions>
  <Trades>
    <Trade accountId="U1234567" currency="USD" fxRateToBase="0.9" assetCategory="STK" symbol="AAPL" description="APPLE INC" conid="265598" tradeID="111" transactionID="9001" dateTime="20261015;153000" quantity="-10" tradePrice="230" proceeds="2300" cost="-2000" fifoPnlRealized="300" ibCommission="-1" buySell="SELL" openCloseIndicator="C" levelOfDetail="EXECUTION" />
    <Trade accountId="U1234567" currency="EUR" fxRateToBase="1" symbol="ASML" conid="67890" tradeID="112" dateTime="20260501;100000" quantity="5" tradePrice="960" proceeds="-4800" fifoPnlRealized="0" buySell="BUY" openCloseIndicator="O" levelOfDetail="EXECUTION" />
  </Trades>
  <CashTransactions>
    <CashTransaction accountId="U1234567" currency="EUR" fxRateToBase="1" type="Deposits/Withdrawals" dateTime="20261005;000000" amount="1000" description="CASH RECEIPTS / ELECTRONIC FUND TRANSFERS" transactionID="7001" levelOfDetail="DETAIL" />
    <CashTransaction accountId="U1234567" currency="USD" fxRateToBase="0.9" type="Dividends" dateTime="20261010" amount="20" description="VTI CASH DIVIDEND" transactionID="7002" levelOfDetail="DETAIL" />
    <CashTransaction accountId="U1234567" currency="USD" fxRateToBase="0.9" type="Withholding Tax" dateTime="20261010" amount="-3" description="VTI US TAX" transactionID="7003" levelOfDetail="DETAIL" />
    <CashTransaction accountId="U1234567" currency="EUR" fxRateToBase="1" type="Dividends" dateTime="20261010" amount="17" description="SUMMARY ROW" levelOfDetail="SUMMARY" />
  </CashTransactions>
</FlexStatement></FlexStatements></FlexQueryResponse>`;

export async function fetch(url) {
  const u = new URL(url);
  calls.push(u.pathname);
  if (u.searchParams.get('t') !== fields.token) {
    return xml(
      '<FlexStatementResponse><Status>Fail</Status><ErrorCode>1015</ErrorCode><ErrorMessage>Token is invalid.</ErrorMessage></FlexStatementResponse>',
    );
  }
  if (u.pathname.endsWith('/SendRequest')) {
    if (u.searchParams.get('q') !== fields.queryId) {
      return xml('<FlexStatementResponse><Status>Fail</Status><ErrorCode>1014</ErrorCode></FlexStatementResponse>');
    }
    return xml(
      '<FlexStatementResponse timestamp="28 October, 2026 08:30 AM EDT"><Status>Success</Status><ReferenceCode>5555555555</ReferenceCode><Url>https://gdcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url></FlexStatementResponse>',
    );
  }
  if (u.pathname.endsWith('/GetStatement')) {
    if (behaviour.generating > 0) {
      behaviour.generating--;
      return xml(
        '<FlexStatementResponse><Status>Warn</Status><ErrorCode>1019</ErrorCode><ErrorMessage>Statement generation in progress.</ErrorMessage></FlexStatementResponse>',
      );
    }
    return xml(statement);
  }
  return new Response('not found', { status: 404 });
}
