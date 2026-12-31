# Connectors

How to add a source to Olvos in code: a bank, broker, card, exchange, wallet or file format. Olvos reads money data
through **connectors**: one small module per source. A connector only translates the provider's data into Olvos's shape.
Olvos does everything else: encrypting credentials, the setup wizard, "review before saving", deduplication, history,
sync and the UI.

```bash
npm run new-connector -- examplebank "Example Bank" bank   # scaffold and register
npm run test:connectors                                    # conformance must pass
npm run fix && npm run sources                             # format, and list it in sources.md
DATA_DIR=data/dev npm run dev                              # try it: Sources → Add a source
```

## What you write

`server/connectors/<id>/index.mjs`

```js
import { defineConnector, createHttp, toAmount } from '../sdk.mjs';

export default defineConnector({
  id: 'examplebank',
  version: 1,
  name: 'Example Bank',
  category: 'bank',
  description: 'Shown in the source catalog.',
  provides: ['balances', 'transactions'],
  auth: {
    type: 'api-keys',
    steps: ['Plain-language setup steps'],
    fields: [{ name: 'apiKey', label: 'API key', type: 'secret' }],
  },
  async read(ctx) {
    /* return a Snapshot */
  },
});
```

`tests/connectors/<id>.fixture.mjs`: synthetic credentials and a fake `fetch` that answers like the
provider. Never put real data or keys in fixtures. If the provider wants signed requests, the fixture works the signature
out itself (`mac` in `tests/connectors/lib/fake-api.mjs`), and the connector gets a line in
`tests/connectors/signatures.test.mjs`.

## The contract

| Piece                            | Purpose                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `category`                       | `broker`, `bank`, `card`, `crypto`, `aggregator`, `file`; groups the catalog                                                                                                                                                                                                                                                                                                              |
| `provides`                       | `balances`, `transactions`, `positions`, `trades`, `activity`, `history`; shown to users, drives which views light up                                                                                                                                                                                                                                                                     |
| `reach`                          | Optional. How far back and how often it reads, as its code does: `days` (the first sync reads the last N days), `all` (everything the provider keeps) or `perSync` with `max` (N days a sync, further back each time), plus `perDay` (background reads the provider allows) and `daily` (the provider updates once a day). Shown before connecting; leave out what the code doesn't state |
| `datesDeposits`                  | Optional. `false` when the connection reports cash movements but never dates deposits; the plan review then says so and names an importer with `deposits: true` where there is one                                                                                                                                                                                                        |
| `auth.type`                      | `api-keys` (form fields), `redirect` (user signs in at the provider), `public` (public identifiers such as wallet addresses, no secrets), `none` (file import only)                                                                                                                                                                                                                       |
| `status`                         | `stable` only once verified with a real account; otherwise `beta` (the default), shown as a badge in the catalog                                                                                                                                                                                                                                                                          |
| `auth.steps`                     | Setup instructions. `{redirectUrl}` is replaced with this installation's callback URL                                                                                                                                                                                                                                                                                                     |
| `auth.stateless`                 | Redirect only. `true` when the provider can't return the one-time `state` with its redirect; leave it out otherwise                                                                                                                                                                                                                                                                       |
| `auth.fields`                    | Form fields: `text`, `secret`, `textarea`; `help`, `placeholder`, `optional`                                                                                                                                                                                                                                                                                                              |
| `validate(fields)`               | Optional. Return the credentials to store, or throw `ConnectorError('credentials', message)`                                                                                                                                                                                                                                                                                              |
| `authorize(ctx)`                 | Redirect only. Return `{ url, pending }`; Olvos sends the user to `url`                                                                                                                                                                                                                                                                                                                   |
| `complete(ctx, query)`           | Redirect only. Exchange the callback query for `{ credentials, consentExpiresAt }`                                                                                                                                                                                                                                                                                                        |
| `reconnect(credentials, before)` | Optional. Someone connects the source again: carry what `complete()` or `read()` needs from the earlier credentials, such as the accounts known so far, so renamed ones are matched to them                                                                                                                                                                                               |
| `read(ctx)`                      | Required (except `none`). Return a **Snapshot**                                                                                                                                                                                                                                                                                                                                           |
| `details(ctx)`                   | For investment sources: positions, closed trades, daily balances, cash activity. Set `coverage.activityFrom/To` when the activity list is complete for that window, so “What changed” can rely on it                                                                                                                                                                                      |
| `importers[]`                    | File formats: `{ id, label, accepts, help, confirm, formats, deposits, parse(file) }` (`confirm`, a sentence, is what the person vouches for besides the statement being this account’s, such as its currency; `formats: false` hides the date/number options; `deposits: true` when its rows date deposits, which the plan review then points to)                                        |
| `pairedTrades: true`             | The source reports closed positions with their open and close instead of separate trades: the tax report takes its pairing                                                                                                                                                                                                                                                                |
| `fromHistory(history)`           | File-only (`none`) sources: rebuild `{ details, value, unpriced, pricedAt }` from every imported record, valuing holdings with `prices` when given (see `revolut`)                                                                                                                                                                                                                        |

`ctx` contains `credentials`, `fetch`, `now()`, `previous` (for incremental transaction reads:
`previous.accounts[externalId]`, when that account's transactions were last read; `previous.unread[externalId]`, the
`{ from, to }` days a sync cut short left; or `previous.syncedAt`, the oldest of them, for one request that covers all
accounts; and `previous.kinds[externalId]`, the kind it was saved as), and for redirects `state`, `redirectUrl`,
`pending`.

### Snapshot

```js
{
  version: 1, fetchedAt: '2026-10-28T12:00:00Z',
  accounts: [{ externalId, name, institution, kind: 'Cash'|'Investments'|'Crypto'|'Debt'|'Other', currency, amount: '1520.40', asOf }],
  transactions: [{ externalId, accountExternalId, date: '2026-10-01', amount: '-40.00', currency, description, category?, counterparty?, place?, pending? }],
  warnings: ['Anything the user should know about this data'],
}
```

Rules that keep numbers right:

- **Amounts are decimal strings**. Use `toAmount(value, currency)`; never do float math on money.
- **Debts are positive amounts owed** (a card at −240.00 is `kind: 'Debt', amount: '240.00'`).
- **An overdrawn cash account** has `amount: '0.00'` and `overdraft: '50.00'`, what it owes. Olvos keeps that as a debt
  beside the account. `balanceOf` in `server/connectors/lib/bank.mjs` returns both.
- **`place` is only what the provider says**: `{ country?: 'DE', city?, lat?, lon? }` (a country code or a point is
  needed; `cleanPlace` in `shared/cashflow/place.mjs` makes it). It feeds the spending map. Never derive it from the description.
- **Transactions are signed**: money out is negative. Olvos turns them into income, spending or, for
  money into a card or loan, a repayment transfer (never income).
- **`externalId`s must be stable forever**: they are how re-syncs skip duplicates. If the provider has
  no ID, hash the transaction's content.
- **Mark what isn't booked yet** with `pending: true` and an `externalId` that can't equal a booked row's (Enable
  Banking prefixes `pending:`), because providers change IDs when a payment settles. Every sync replaces an account's
  pending rows, and no total counts them. If you can't tell pending from booked, leave pending rows out.
- **A holding's cost, gain or currency the provider doesn't give is `null`**, never 0, today's price or the account's
  currency. `position`, `costAndGain` and `withoutCurrency` in `server/connectors/lib/broker.mjs` keep to this.
- **Complete history is only what was read to its end**. A quiet stretch or a page limit is not the end.
- Return `warnings` instead of guessing, in your own words: a provider's error text is never passed on.

### Errors

Throw `ConnectorError(code, message)` with a message the user can act on. `createHttp()` already maps
HTTP 401/403/429/5xx and network failures, enforces timeouts and size limits, and never echoes
provider responses (which can contain secrets). Useful codes: `credentials`, `authentication`,
`rate_limit` (Olvos backs off for a minute), `consent_expired` (Olvos asks the user to reconnect).

A failed read is tried again without a person only when the fault can pass: `network`, `rate_limit` and HTTP 5xx, which
`createHttp()` marks for you. For a provider that reports its own outage another way, pass `{ passing: true }` as the
fourth argument. Retries slow down to four a day, or to `reach.perDay` when that is fewer.

## What conformance checks

`npm run test:connectors` runs every registered connector against its fixture (and checks that `provides` lists
everything the fixture returns; a bank or card source also shows a card in credit, or says why the sign isn't known);
`npm run sources` rewrites [the sources page](sources.md) from the manifests:

- the definition is valid and `validate({})` rejects empty input;
- bank sign-in returns an https URL, completes, and a declined sign-in fails cleanly;
- `read()` passes the schema and never includes credential values;
- HTTP 401/429/500 and network failures become safe `ConnectorError`s;
- `details()` and importers return history records that can be saved;
- an error sent with HTTP 200, one route failing at a time and an empty answer never pass for an empty account: list the
  provider's own error bodies in the fixture's `errors`;
- a failed price read never saves a value of 0.00: `prices` is the pattern of the paths that serve prices;
- a card in credit owes nothing, and a warning says so: `cardInCredit` is a fake `fetch` answering with one, or
  `creditSignUnknown` says why the provider's sign can't be known.

## Examples

- `server/connectors/ibkr`: a token-based statement service (XML), multi-currency positions converted to the account's
  base currency, trades, dividends, taxes and daily account value.
- `server/connectors/etoro`: API keys, investments, details, an XLSX statement importer.
- `server/connectors/enablebanking`: an open-banking aggregator: bank sign-in (redirect), consent expiry, user-present
  headers, accounts, cards and paginated transactions.
- `server/connectors/_template`: the starting point used by `new-connector`.

## Keep the platform neutral

Olvos is meant to be self-hosted by anyone, anywhere. Everything specific to a country, a regulation
or a provider belongs **inside its connector**, never in shared code or UI:

- Declare where a source works with `regions` (e.g. `['Global']`, `['Europe']`, `['United States']`).
  The catalog shows it and lets people filter by region.
- Put provider-specific instructions in `auth.steps`, and provider-specific errors in your connector
  (`createHttp({ explain })` maps documented error codes to advice).
- Return amounts in the account's own currency. Olvos converts for display. If a provider reports
  positions in several currencies, convert them to the account's base currency (see `ibkr`).
- Use `toAmount()` for money, ISO dates, and never assume a locale's date or number format.

## Security model

Connectors are first-party code reviewed in this repository; Olvos never loads code at runtime.
Connectors are read-only: they must not call endpoints that move money or change settings.
Credentials are encrypted at rest (`server/storage/vault.mjs`) and only reach the connector inside `ctx`.

## Reconciliation evidence

When a page limit cuts a read short, name the days left in that account's coverage as `unread: { from, to }`: they come
back as `previous.unread` on the next sync (see `enablebanking`). The optional snapshot `transactionCoverage` contract
and per-account `balanceEvidence` are validated centrally. Only declare complete coverage after every page is read,
every booked row is understood and explicit date bounds are known. Preserve `dateBasis: "booking"` only for actual
booking dates. Independent dated closing balances use `{ basis: "closing-booked", date, currency, amount }`, retaining
provider signs. Position reports identify their `accountExternalId` and `positionsAsOf`; never infer a valuation date
from fetch time or cash from a remainder. Preserve `quoteCurrency` separately from a converted position’s account
currency. See [reconciliation](investment-data.md#saved-evidence-and-reconciliation).
