# REST API

For your own scripts, dashboards and voice assistants: an optional API that reads the data Olvos has saved. It never
syncs sources, fetches prices or changes anything, and gives the same answers as the
[MCP tools](self-hosting.md#connect-an-ai-client-optional-mcp). The machine-readable contract is
[OpenAPI 3.1](https://github.com/olvos-app/olvos/blob/main/docs/api/openapi.json).

## Turn it on

1. Set `OLVOS_API=on` in [the settings](self-hosting.md#configuration-reference) and restart. It is off by default. In
   Docker, or anywhere other devices can reach Olvos, sign-in must be on too, or it won't start.
2. In **Settings → Access tokens**, make a token with **REST read** scope and copy it.
3. Try it, with your own server's address:

```sh
export OLVOS_TOKEN='<your-token>'
curl --fail-with-body -H "Authorization: Bearer $OLVOS_TOKEN" \
  'http://127.0.0.1:5173/api/v1/net-worth?currency=EUR'
curl --fail-with-body -H "Authorization: Bearer $OLVOS_TOKEN" \
  'http://127.0.0.1:5173/api/v1/transactions?from=2026-11-01&to=2026-11-05&limit=100'
```

**A token reads everything**, including amounts hidden in the app. What it can and can't do, and how to keep it safe, is
under [access tokens](self-hosting.md#access-tokens). Keep it out of web addresses and shared scripts, and use HTTPS
outside this computer. Requests from other websites are refused: there is no CORS support.

## Endpoints and responses

All paths start with `/api/v1/`. Only `GET` is supported.

| Endpoint                 | Optional query parameters                         | Main data fields                                  |
| ------------------------ | ------------------------------------------------- | ------------------------------------------------- |
| `net-worth`              | currency, from, to                                | amount, asOf, months, history                     |
| `accounts`               | currency                                          | accounts                                          |
| `holdings`               | currency                                          | knownTotal, holdings                              |
| `transactions`           | currency, from, to, text, category, limit, cursor | total, limit, rows, nextCursor                    |
| `spending`               | currency, from, to                                | from, to, categories, exchangeRates               |
| `budgets`                | currency, month                                   | month, model, limit, spent, unbudgeted, items     |
| `upcoming-bills`         | currency                                          | days, total, items                                |
| `goals`                  | currency                                          | goals                                             |
| `monthly-plan`           | currency                                          | month, thisMonth, yearSoFar                       |
| `contribution-limits`    | currency                                          | limits                                            |
| `spending-events`        | currency                                          | events                                            |
| `market-signals`         | currency                                          | listings, followed, notWorkedOut                  |
| `cash-flow`              | currency, from, to                                | months, averages                                  |
| `spending-changes`       | currency, from, to                                | total, usual, categories, comparedWith            |
| `recurring-payments`     | currency                                          | monthly, yearly, items                            |
| `cash-forecast`          | currency                                          | cashToday, lowest, end, freeToSpend, runway       |
| `net-worth-changes`      | currency, from, to                                | netWorth, cash, debts, investments, incomplete    |
| `investment-performance` | currency, from, to                                | timeWeightedPercent, months, drivers, excluded    |
| `investment-income`      | currency, from, to                                | received, largestPayers, nextTwelveMonths         |
| `investment-fees`        | currency, from, to                                | total, bySource, byYear, annualFundCost           |
| `portfolio-mix`          | currency                                          | assetClasses, countries, sectors, targets, checks |
| `fund-overlap`           | currency                                          | fundsCompared, pairs, heldMoreThanOnce            |

A response is `{ "data": { ... }, "unknown": [], "meta": { "currency": "EUR", "asOf": "..." } }`.

- **Currency.** Totals are in EUR unless you ask for another; OpenAPI lists the choices. Each account and transaction
  also keeps its own currency, and goals and allowances stay in the one they were set in.
- **What isn't known** is null and named in `unknown`. `knownTotal` adds up the holdings with a known value; one
  without a price counts at what was paid and is named (`basis: "cost"`).
- **Your share.** Balances, holdings, spending, budgets, bills and events count at your share of a shared account.
  `transactions` lists each payment in full. Transfers are neither income nor spending.
- **Pending payments** are listed in `transactions` with `pending: true` and count in no figure until the bank books
  them. `spending` gives them apart per category, and each budget item carries its month's `pending`; either is null
  when an exchange rate is missing.
- **Dates.** `from` and `to` are `YYYY-MM-DD`, both included. Without them, `spending` covers this calendar month and
  `transactions` everything saved. `cash-flow` covers the last 12 months (at most 36), `spending-changes` and
  `net-worth-changes` this calendar month so far, and the `investment-` endpoints the last 12 months. For `net-worth` they narrow the months and saved snapshots, never today's `amount`.
  `month` is `YYYY-MM`.
- **How fresh.** `meta.asOf` is when the answer was made (UTC), not when a source last synced. `data.ratesAsOf` is the
  day of the exchange rates used, or null.
- **Filters.** `text` and `category` (exact, split parts included) take up to 200 characters. An unknown, repeated or
  invalid parameter is an error, never ignored.

## Pages of transactions

`transactions` returns up to `limit` rows (100 by default, 1 to 500), newest first. For the next page, send
`data.nextCursor` as `cursor` with the **same filters, currency and limit**, until it is null. A cursor that doesn't
match returns 400. `total` counts every matching row.

Pages aren't a frozen copy: if a sync, import or edit happens in between, start again so no row is skipped or repeated.

## Errors and limits

An error is `{ "error": { "code": "invalid_parameters", "message": "Invalid query parameters." } }`.

| Status | Meaning                                                                      |
| ------ | ---------------------------------------------------------------------------- |
| 400    | A parameter is invalid                                                       |
| 401    | The token is missing, revoked or without **REST read** scope                 |
| 403    | Another host name or website, or sign-in is off where it is required         |
| 404    | The API is off, or there is no such endpoint                                 |
| 405    | Not a `GET`                                                                  |
| 413    | The answer is over 128 KiB. It is never cut short: narrow the dates or limit |
| 429    | Over 60 requests a minute for this token. Wait the `Retry-After` seconds     |
| 500    | The figures couldn't be read                                                 |

A request with invalid parameters counts towards the 60 too, and MCP shares them. Responses are never cached
(`Cache-Control: no-store`).

## Voice assistants

The voice assistant you already use can read a figure aloud. Give it a token of its own with **REST read** scope only,
keep it in the assistant's secret storage, and revoke it when you stop. The device must reach your server over HTTPS, on
your network or through your own VPN or tunnel; Olvos runs no cloud bridge.

### Siri (Shortcuts app)

1. New shortcut, add **Get Contents of URL**: `https://<your-server>/api/v1/net-worth?currency=EUR`, method **GET**,
   header `Authorization` with the value `Bearer <your token>`.
2. Add **Get Dictionary Value**: key `data`, then another for `amount`.
3. Add **Speak Text** with that value, for example "Your net worth is `amount` euros".
4. Name the shortcut ("Net worth") and say "Hey Siri, net worth".

The same steps work for any endpoint above, such as `upcoming-bills` (`data.total`) or `budgets` (`data.spent`).

### Home Assistant (and the assistants it connects to)

A REST sensor reads a figure on a schedule; Home Assistant's own Assist, or Google Assistant and Alexa through Home
Assistant, can then answer with it.

```yaml
# configuration.yaml
sensor:
  - platform: rest
    name: Olvos net worth
    resource: https://<your-server>/api/v1/net-worth?currency=EUR
    headers:
      Authorization: !secret olvos_authorization
    value_template: '{{ value_json.data.amount }}'
    unit_of_measurement: EUR
    scan_interval: 3600
```

```yaml
# secrets.yaml
olvos_authorization: 'Bearer <your token>'
```

Hourly is plenty: every request counts towards the token's 60 a minute, and the figures change when sources sync.
