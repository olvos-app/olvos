# Architecture

How the server, the app and the data fit together, for contributors. A Node server (`server/`) with SQLite serves a
React and TypeScript app (`src/`), for one workspace. Code both use lives in `shared/`.

```mermaid
flowchart TB
  subgraph People["Where people use it"]
    Web["Browser app<br/>src/ · public/sw.js"]
    Phone["Phone app<br/>mobile/ (Capacitor)"]
    Tools["AI tools and scripts<br/>MCP · REST"]
  end
  subgraph Server["Olvos server · server/"]
    Handler["handler · endpoints/<br/>routes, sign-in, security headers"]
    Auth["auth · oidc · people<br/>passwords, single sign-on, household"]
    Engine["sources · connectors/<br/>bank and broker sync, file imports"]
    Insight["analytics · readtools<br/>values, holdings, history pages"]
    Assistant["assistant<br/>read-only questions"]
    Jobs["scheduler · scheduled backups<br/>background work"]
    Market["prices · providers · price feeds<br/>market data"]
    Store[("store · SQLite<br/>DATA_DIR/olvos.sqlite")]
  end
  Shared["shared/<br/>money, dates, planning maths"]
  Providers["Banks, brokers, exchanges<br/>(read-only)"]
  Quotes["Public price services<br/>(optional)"]
  AI["Your AI provider<br/>(optional)"]

  Web -- "HTTP JSON" --> Handler
  Phone -- "HTTP JSON + bearer" --> Handler
  Tools -- "access token" --> Handler
  Handler --> Auth
  Handler --> Engine
  Handler --> Insight
  Handler --> Assistant
  Assistant --> Insight
  Jobs --> Engine
  Jobs --> Market
  Engine -- "HTTPS" --> Providers
  Market -- "HTTPS" --> Quotes
  Assistant -- "HTTPS" --> AI
  Engine --> Store
  Insight --> Store
  Market --> Store
  Auth --> Store
  Shared -.- Web
  Shared -.- Insight
```

| Box                  | Where                                                                                                                                               | More                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Browser app          | `src/` (pages, components, styles), `public/sw.js` (works offline)                                                                                  | [Client](#client)                     |
| Phone app            | `mobile/`: the same app in a native shell, signed in with a bearer token                                                                            | [Phone app](phone-app.md)             |
| Live demo            | `demo/`: the app and its server together in the visitor's browser, with sample data in memory                                                       | [try it](https://olvos.app/demo/)     |
| AI tools and scripts | `server/assistant/mcp.mjs`, `server/assistant/api.mjs`, scoped tokens in `accesstokens.mjs`                                                         | [REST API](api.md)                    |
| Routes and sign-in   | `server/http/handler.mjs`, `endpoints/`, `auth.mjs`, `oidc.mjs`, `people.mjs`                                                                       | [Threat model](threat-model.md)       |
| Sources              | `server/sources/sources.mjs` over `sourceread.mjs`, `sourceapply.mjs`, `filesources.mjs` and `banksignin.mjs`; `connectors/<id>/`, `statements.mjs` | [Connectors](connectors.md)           |
| Insights             | `server/figures.mjs` wires `analytics.mjs`, budgets, goals and the rest once; `readtools.mjs` is their read-only face                               | [Server](#server)                     |
| Assistant            | `server/assistant/assistant.mjs`: the read-only tools, with your own provider                                                                       |                                       |
| Background work      | `server/scheduler.mjs`, `scheduledbackups.mjs`                                                                                                      | [Operations](operations.md)           |
| Market data          | `server/markets/prices.mjs`, `providers.mjs`, `pricefeeds.mjs`, `live.mjs`                                                                          | [Investment data](investment-data.md) |
| Storage              | `server/storage/store.mjs` and friends, one SQLite file in `DATA_DIR`                                                                               | [Data model](#data-model)             |
| Shared code          | `shared/`: decimal money, dates, planning and allocation maths                                                                                      | [Code guidelines](code-guidelines.md) |

`shared/` also holds pure calculations that only one side uses, so they are tested without a server or a browser.

## Data model

| Store                                    | Where                                                     | Notes                                                                                                                |
| ---------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Workspace (version, demo flag, accounts) | `workspace` table, one JSON row                           | Accounts are few; saved as changes                                                                                   |
| Transactions                             | `transactions` table                                      | Indexed by date and `(account, signature)`; duplicates rejected; paged                                               |
| Source connections                       | `source_connections`                                      | Credentials sealed by `vault.mjs` (AES-256-GCM)                                                                      |
| Sign-in and activity                     | `auth`, `activity`                                        | Sessions, tokens (as hashes), people, beneficiaries, the activity record; never in backups                           |
| History archive                          | `history_records`, `source_archives`, `statement_imports` | Per provider account: trades, activity, daily balances, valuations; survives disconnects                             |
| Price history                            | `price_history`, `price_series`                           | Daily closes per listing, filled in the background; can be fetched again, so not in backups                          |
| Past exchange rates                      | `fx_history`                                              | Public data that can be fetched again, so left out of backups                                                        |
| Details, settings and caches             | `source_details`, `cache`                                 | Latest provider details, exchange rates, and everything else a person saves (goals, budgets, plans, settings) by key |

Money is always a decimal string in the account's own currency; arithmetic uses integer minor units
(`shared/core/domain.mjs`). Conversion to the reporting currency happens only for display.

## Server

Every module does one job and says which in its first comment. [AGENTS.md](../AGENTS.md#repository-map) has the map, by
area.

The browser never downloads full histories: `POST /api/insights {from,to}` returns summaries,
`/api/history` and `/api/transactions` return 50-row pages, `/api/cashflow` returns totals.

### Explained change (`explainChange`)

```text
change = end − start
       = net deposits + realized P/L + income + fees + taxes + adjustments + market movement (remainder)
```

The remainder is market movement only when every movement is known and converted. Otherwise it is reported as
`unsplit`: market movement together with money moved that isn't known.

Start is the last daily value before the period; end is the live account value when the period reaches
today. Cash movements are trusted only inside unbroken windows known to be complete (statement periods, or
`coverage.activityFrom/To` reported by a connector) that reach the day the end value describes; scattered rows prove
nothing. A connector whose read stopped short passes the `activityTo` of its last whole read.

### Why net worth changed (`shared/accounts/networthbridge.mjs`)

The Overview's change badge opens a bridge between the chart's first and last day, in exact minor units:

```text
change = Σ parts (cash, investments, other assets, debts), each its accounts' values on the chart's two days
       = money in + money out + moved between own accounts      (cash: booked rows only, at your share)
       + money added + market (remainder)                       (investments: net deposits, as explainChange)
       + new values                                             (other assets with recorded values)
       + paid down + borrowed                                   (debts: their movements, else their recorded values)
       + unexplained (remainder)
```

`POST /api/networth/changes {from,to,currency}` (`server/accounts/networthchanges.mjs`) returns each cash and debt account's
booked movements after `from` through `to`, whether a synced bank's ledger is proven complete for the span, and money
put into investments. The browser takes each account's values from the points it charts, so the totals are the badge's.
A matched transfer is two rows that cancel. Unexplained is shown only when nothing is missing: an account whose value at
the start is a stand-in, a hand-kept balance that moved, or incomplete or unconverted movements is named as a gap (the
part and the day it is known from) instead.

### Read cache

`server/storage/readcache.mjs` remembers the responses of routes marked `cache` in `server/http/routes.mjs`, for pages that repeat
costly reads. Each entry belongs to one `store.dataRevision()`, which changes with every database write from any
process, so nothing needs invalidating by hand. Entries also end after five minutes, at the next day and on erase, and
memory is capped at 32 MB. Only add a route that depends solely on the database and the date. In the browser,
answers stay in the open page's memory for up to five minutes; API responses are sent `no-store` and never written to
disk.

## Client

```text
src/
  app/         Shell (App.tsx), routes, router, data provider, preferences (currency, theme, FX), model hooks
  pages/       One file per screen; overview/ holds the layout and widgets/ (one file per widget)
  components/  by area: ui/ (primitives), charts/, identity/, shell/, cashflow/, investments/, …
  lib/         api.ts (typed client: api/client.ts for requests and the read cache, one module per area beside it),
               model.ts and investments.ts (pure calculations)
  styles/      tokens.css (all colours, light + dark), app.css (the ordered list of the rest: base, components, shell, pages)
```

- **Combined first, then a source**: Investments and Cash flow show all sources; a selector narrows to one (in the URL).
- **Widgets**: one file each in `pages/overview/widgets/`, listed in its `index.ts`; layouts are saved per browser.
- **Pages**: declared once in `shared/app/pages.mjs` (address, sidebar group, behaviour); see [extending](extending.md).
- **Theming**: only tokens change between light and dark.
- **Locale**: numbers and dates follow the region setting, the browser's by default.
- **Loading**: each page is its own file (`React.lazy` in `App.tsx`); the rest are fetched once idle. The server
  compresses text files with Brotli or gzip.
- **Planning**: calculators are pure functions in `shared/planning/planning.mjs` and `shared/planning/retirement.mjs`; the numbers typed in are kept per person on the
  server (`server/planning/planningprofile.mjs`), with a copy in the browser so the page opens at once.

## Evidence, research and undo

- `server/storage/evidence.mjs` and `reconciliation.mjs` separate original signed movements and booked coverage from editable
  spending records. `history_records` supports ledger and coverage record kinds; backups retain and validate them. The
  reconciliation endpoint reads saved evidence only.
- `shared/investments/instruments.mjs` distinguishes securities, listings and source-scoped identities. Analytics enrich saved
  source positions for display without rewriting provider records. `sourceAssetClass` keeps derivative identity
  safeguards intact when display classifications are overridden.
- `server/investments/instruments.mjs` validates dated user facts and revision-checked save/reset/undo. The bounded
  `instrument-facts-v1` cache entry is workspace data, included in encrypted backups and the full export, not a
  disposable public-data cache. Browser layout preferences remain separate. When a corrected ISIN or class gives a
  holding another key, `server/investments/holdingkeys.mjs` moves the notes, targets and strategies saved under the old one.
- `shared/investments/exposure.mjs` provides exposure decomposition, overlap and exact quantity/payment helpers.
  `server/investments/derivedhistory.mjs` reads saved activity and prices for a separate, partial known-lot view. It does not
  establish complete portfolio history, cash coverage or a return series; adjustment limits remain open.
- `shared/investments/lots.mjs` reconstructs a separate ledger (shares, short sales, options and bonds) from saved trades with
  12-decimal integer quantities and prices, and native-currency integer money. `server/investments/lots.mjs` exposes local-only
  `POST /api/lots` (`accountId`, optional `symbol`), reading account-scoped archives even after disconnect. It never
  replaces analytics or broker figures. `account.costBasisMethod` is optional (default `fifo`), validated with workspace
  settings and included in full exports and encrypted backups.
- `server/storage/workspaceedits.mjs` writes account changes: each names what it changes and what the page read
  (`shared/accounts/accountchanges.mjs`), checked and written in one transaction. A refusal (409) says why in `data.reason`:
  `changed`, `gone`, `switched`, `hidden`, `notEmpty` or `older` (a whole list of accounts instead of named changes).
  Deleting is always by name: `store.saveAccounts` keeps every account its list leaves out. It also keeps one
  account-edit undo snapshot in memory for five minutes. A workspace hash and generation check reject stale undo.
  Restore/erase clear it; neither credentials nor undo state enter backups.
- `src/app/data.tsx` keeps same-query analytics revisions in place to preserve active editors, but clears old
  query results on period/currency changes. Do not reset all insight state for every metadata edit.

Details and user-facing behaviour: [investment data](investment-data.md) and [data export](data-export.md). Table
changes go through numbered schema migrations (`server/storage/migrations.mjs`).

## Charts

Full-size time series share `Plot`, wrapped by `AreaChart` and `LinesChart`. The `ChartStyle` control chooses among
representations supported by each dataset; `MonthBars`, `MonthlyReturns` and `Donut` adapt it for their own semantics
(`Donut` offers donut, bars and a squarified treemap from `shared/markets/treemap.mjs`). `useChartStyle` keeps one choice per
kind of chart in the browser. Price charts on Markets and a holding's page are `ProChart` (klinecharts). OHLC comes
validated from the same public price response as the closes, and all four values convert together; account snapshots
never become invented candles. See [chart representations](design-guidelines.md#chart-representations) for limits and
interaction rules.

## API quick reference

The app's own API isn't a public contract (that is the [REST API](api.md)). `server/http/routes.mjs` lists every route with
who may call it; these are the ones whose rules aren't obvious from their name:

| Interface                              | Purpose                                                                                                                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/instruments`                 | Saved facts plus revision                                                                                                                                                                                 |
| `POST /api/instruments/save`           | `{ keys, facts, expectedRevision }`; `facts: null` resets overrides                                                                                                                                       |
| `POST /api/instruments/undo`           | Restore the returned previous facts only if the revision still matches                                                                                                                                    |
| `POST /api/investment-history/derived` | `{ accountId, from, to, symbol? }`; partial/unknown native history, anchored when verified; `symbol` adds quantities; `everyRange` when no period would differ                                            |
| `GET` / `POST /api/risk/rules`         | Portfolio rule settings `{ [rule]: { enabled, threshold } }`, validated within each rule's bounds; `rules-v1` in exports and backups                                                                      |
| `POST /api/markets/drawings` (`/save`) | One listing's chart drawings for this person; `{ symbol }`, saved with `{ symbol, drawings }`; `chart-drawings-v1` in exports and backups                                                                 |
| `GET` / `POST /api/markets/watchlist`  | Watched listings; `{ add: { symbol, name, kind, exchange, currency } }` or `{ remove: symbol }`; `watchlist-v1` in exports and backups                                                                    |
| `GET /api/holdings/notes`              | A person's notes and tags on holdings and closed positions; `holding-notes-v1` in exports and backups                                                                                                     |
| `POST /api/holdings/notes/save`        | `{ kind, key, note, tags, symbol?, name? }` (`kind` holding or trade) writes one note; left empty it is removed                                                                                           |
| `POST /api/markets/spark`              | `{ symbols }`, up to 40: today's price, previous close and closes per listing, kept five minutes; public data, not in backups                                                                             |
| `POST /api/markets/held`               | `{ items: [{ symbol, exchange, currency, crypto }] }`, up to 40 held symbols: today's quote for each, priced on its listing in its own currency (found once, kept a week)                                 |
| `POST /api/markets/calendar`           | `{ symbols }`, up to 30 listings: their results, ex-dividend and dividend dates, from the listing facts kept a day                                                                                        |
| `POST /api/markets/details`            | `{ symbol }`: reported financials, headlines and related listings, each cached on its own; public data, not in backups                                                                                    |
| `GET /api/reconciliation`              | Read-only saved-evidence checks                                                                                                                                                                           |
| `POST /api/workspace/change`           | `{ demo, add, change: [{ was, now }], remove: [was], all, rows }`, `was` as the page read it; a removal also needs `rows`, each account's rows as read (`GET /api/workspace/rows`); returns an undo token |
| `GET /api/workspace/rows`              | `?account=` (repeated, or none for all): `{ rows, accounts }`: a revision of each account's rows the viewer sees, and of the accounts themselves, for deleting with                                       |
| `POST /api/workspace/reset`            | `{ demo, accounts, rows }`, the revisions read from `/api/workspace/rows`: every account shown, and the sample if it is that, go in one step or nothing does                                              |
| `POST /api/workspace/sample/leave`     | `{ accounts, rows }`, the revisions read from `/api/workspace/rows`; already left, it answers with the workspace as it is                                                                                 |
| `POST /api/workspace/sample/load`      | Into an empty workspace only; already loaded, it answers with the workspace as it is                                                                                                                      |
| `POST /api/workspace/replace`          | `{ confirm: 'REPLACE', workspace }`: a whole document in place of everything; the admin's, no undo                                                                                                        |
| `POST /api/workspace/undo`             | `{ token }`; expires, rejects newer data and is cleared on restore/erase                                                                                                                                  |
| `POST /api/history`                    | Source history, with `sort`: `source`, `date-asc/desc` or `name-asc/desc`                                                                                                                                 |

Account undo holds one snapshot in process memory, not in cache/backups. Its timer is unreferenced and
clears after five minutes. Facts undo uses revisions and previous fact values. Neither mechanism is a
replacement for encrypted backups. Destructive source removal, erase and backup replacement retain
their own review steps.
