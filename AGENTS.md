# AGENTS.md

Guidance for AI coding agents (and humans) working in this repository. Read this first; it is the
shortest path to a correct change. Product overview: [README.md](README.md).

The binding rules are the [code guidelines](docs/code-guidelines.md) and the
[design guidelines](docs/design-guidelines.md); [architecture](docs/architecture.md) explains how the parts fit, and
[extending](docs/extending.md) has step-by-step recipes for a new source, widget, page, language, API route or provider.
Follow the existing pattern for anything you add; `npm run check` enforces most rules (`scripts/check-conventions.mjs`
explains each failure and its fix). Commit messages and PR titles use Conventional Commits.

## What Olvos is

A **self-hosted**, single-workspace personal finance app. A Node server (SQLite) serves a React app.
People connect read-only **sources** (brokers, banks, cards, files) or add assets by hand, and Olvos
explains what they own, owe, spend, and why their wealth changed. It must work for anyone, in any
country: nothing country-, bank- or language-specific belongs outside a connector.

## Setup and commands

Node 26 (see `.nvmrc`; minimum 22.13 for `node:sqlite`).

| Task                       | Command                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Install                    | `npm ci`                                                                                                             |
| Run (dev, hot reload)      | `DATA_DIR=data/dev npm run dev` → http://127.0.0.1:5173 (its own folder, never real data)                            |
| Everything a PR must pass  | `npm run check` (secrets, conventions, links, notices, sources, translations, format, lint, dead code, types, tests) |
| Unit and integration tests | `npm test` (Node test runner, `tests/**/*.test.mjs`)                                                                 |
| One test file              | `node --test tests/server/cashflow/budgets.test.mjs`                                                                 |
| Connector conformance      | `npm run test:connectors`                                                                                            |
| Browser tests              | `npm run build && npm run test:browser` (isolated synthetic server on :5174)                                         |
| Format and auto-fix lint   | `npm run fix`                                                                                                        |
| Project conventions        | `npm run check:conventions`                                                                                          |
| New connector              | `npm run new-connector -- <id> "<Name>" <category>`                                                                  |
| New Overview widget        | `npm run new-widget -- <id> "<Name>"`                                                                                |
| Website and docs           | `npm run docs:dev` (once: `npm --prefix docs ci`)                                                                    |
| The website’s live demo    | `npm run build:demo && npm run test:demo` (into the built website, at `/demo/`)                                      |
| Prepare a release          | `npm run release -- minor`, then commit and push; CI tags and publishes                                              |
| Docker                     | `docker compose up -d --build`                                                                                       |

Node's test runner prints `ℹ pass N` / `ℹ fail N`. Run `npm run check` before finishing any task.

## Repository map

```
shared/              Isomorphic logic used by server and browser, and pure calculations:
  core/              money (domain), currency conversion, dates (period), text, identifier shapes, countries, ownership
  app/               every page (pages) and its address (routes), preferences, explanations, demo data (seed)
  accounts/ cashflow/ investments/ planning/ markets/   what each area works out
server/              index and cli start it, config reads the environment, services builds every service once, figures
                     those that work out figures, scheduler runs the background work, keptvalues lists what is saved.
                     The rest is one module per job, by area; each file's first comment says what it does:
  http/              handler (the pipeline), routes (every API route and who may call it), body, static
  access/            auth, oidc, people, household, viewer, accesstokens, agreement, beneficiaries, sharingpack
  storage/           store (SQLite), migrations, transactions, history, readcache, workspaceedits, changes, vault, sealed,
                     backup, scheduledbackups, export, evidence, coverage
  sources/           sources (the engine: connect, sync, configure, remove), sourcecore (what its parts share),
                     sourceread (preview, details), sourceapply (saving), filesources (from files or by hand),
                     sourceprices, banksignin, manualholdings, handentry, statements, files, fileformats, fileimport,
                     cardrows
  accounts/          accountinsights, valuations, snapshots, networthchanges, timelinenotes, cashhistory
  cashflow/          categorization, autocategory, merchants, matching, nearest, oneoffs, spending, recurring, budgets, cards,
                     paybacks, plannedtransfers, events, receipts, forecast, reports, monthreview
  investments/       analytics, allocation, strategies, lots, derivedhistory, fundoverlap, fundissuers, holdingnotes,
                     holdingkeys, rules, limits, tax, instruments, classifications, providerfacts (kept), factsrun
                     (asking), factformats
  planning/          goals, monthlyplan, planningprofile, planningscenarios, projection, lifeevents, decisions,
                     marketyears, marketyears-worker
  markets/           markets, marketformats, catalogue, marketfacts, watchlist, live, prices, pricehistory, pricefeeds, pagereader-worker,
                     providers, quoteproviders, treasuries, fx, pastrates, news, newsproviders, logos
  assistant/         assistant, readtools (the one read-only set of tools they share), readprojections and
                     insightprojections (what each answers), api (REST), mcp, signalchat
  operations/        inbox, alerts, signalwatch, notifications, wording, datahealth, reconciliation, log, metrics,
                     updates, useragent
  endpoints/         The app's API, by area
  lib/               Small helpers every module shares (errors: fail(message, status); http: size-limited reads;
                     netguard: which addresses may be asked; nearby: which are on your own network; address: who is
                     calling; exchanges: exchange codes to ticker suffixes; validate: typed text and days;
                     turns: work that waits and then writes, one at a time per key;
                     kept: what is saved, never read or saved over when unreadable; due: which listings to read next)
  connectors/        One folder per source, sdk.mjs (contract), schema.mjs (validation), testing.mjs (conformance),
                     _template/ (scaffold source)
src/                 React app
  app/               Shell (App.tsx), routing, data provider, preferences, derived model hooks
  pages/             One file per screen; overview/widgets/ holds one file per Overview widget and their registry
  components/        Reusable UI by area: ui/ (ui.tsx, primitives/button.tsx), charts/, identity/ (logos),
                     shell/, and one folder per part of the app
  lib/               Typed API client (api.ts; api/client.ts holds requests and the read cache, one module per
                     area beside it) and pure client-side calculations
  styles/            index.css (layer order, Tailwind v4, shadcn token bridge), tokens.css (all colours, light + dark), app.css (the ordered list of the rest: base/, components/, shell/, pages/)
tests/               server/, shared/, src/ (*.test.mjs, in the folders of what they test), project/ (docs, scripts and
                     deploy files), connectors/ (*.fixture.mjs), browser/ (*.spec.ts; their server is
                     browser/source-browser-server.mjs)
demo/                The website's live demo: the app and its server together in the visitor's browser, with stand-ins for
                     what Node gives the server (node/)
docs/                The website: a front page (.vitepress/theme/Landing.vue) and these pages: architecture, code and design guidelines, connectors, self-hosting, deploy, operations, data export,
                     investment data, known limits, threat model, REST API
deploy/              Docker entrypoint, VPS (Caddy, install.sh, cloud-init), Cloudflare Tunnel, Kubernetes, monitoring
render.yaml, fly.toml   Hosting configs those platforms read from the root (the rest are in deploy/; see docs/deploy.md)
```

## Rules that keep the numbers right

- **Money is a decimal string**, never a float, in storage and APIs (`'1520.40'`). Use `minor()` /
  `toAmount()` and integer minor units for arithmetic. Floats are only for display.
- **Debts are positive amounts owed** (`kind: 'Debt'`). Source transactions are **signed** (money out is
  negative); the engine converts them to positive workspace transactions with a kind.
- **Transfers are not income or spending.** Money into a card or loan is a repayment (`Transfer`).
- **Amounts stay in their native currency**; convert only for display (`usePreferences().value()`).
- **A shared account counts at your share.** Use `owned(account)` from `shared/core/domain.mjs` wherever an account's amount
  feeds a total. Transaction rows are listed in full; spending and income totals count them at the account's share
  (`ownedTransactions`), and the screen says so.
- **Never double count.** Components (cash inside a portfolio, positions inside an account) are shown,
  not added again. Duplicates are prevented by stable `externalId`s.
- **Say what is unknown** (warnings, "incomplete" notices) instead of guessing.

## Changing the database

Never edit a shipped migration. Add the next entry to `server/storage/migrations.mjs`, and save the old schema as
`tests/fixtures/schema-vN.sql` with synthetic data, so upgrades stay tested. New tables also go in `createStore`, so new
installs get them.

## Adding or changing a source

Read [docs/connectors.md](docs/connectors.md). In short: one folder in `server/connectors/<id>/` built with
`defineConnector()`, a synthetic fixture in `tests/connectors/<id>.fixture.mjs`, and `npm run test:connectors` must
pass. Connectors are **read-only**, use `createHttp()` (timeouts, size limits, safe errors), and keep provider/country
specifics inside the connector (`regions`, `auth.steps`).

## UI conventions

The design language in one breath: phone first, cards on a calm background, figures drawn (rings, bars, lines) rather
than written, each breakdown once, few words with plain punctuation, and nothing that moves while it loads. The
[design principles](docs/design-guidelines.md#principles) spell it out.

- Use the primitives in `src/components/ui/ui.tsx` (Card, Stat, Delta, Dialog, Segmented, Empty, InfoTip). New or rebuilt
  surfaces use the Tailwind primitive in `src/components/ui/primitives/` (Button); Tailwind v4 runs through PostCSS with no
  preflight; src/styles/index.css orders the cascade layers (theme, vendor, app, utilities), so a primitive's utilities
  win over app.css and app.css wins over the vendor sheets.
- Colours only via tokens in `src/styles/tokens.css`; light and dark must both work.
- "Combined first, then a source": pages show all sources; a selector narrows to one (in the URL).
- Hide empty sections or show an empty state with a next step; never a row of zeros.
- Explain numbers in plain language (`info` on `Stat`, `InfoTip`). Format with the browser locale.
- Chart representations use `ChartStyle`, `Plot`, `MonthBars` and `Donut`; see
  [charts](docs/design-guidelines.md#chart-representations). Never synthesize OHLC from portfolio snapshots or
  neighboring closes.
- Check new UI at 390 px wide (no horizontal scrolling) and in dark mode.

## Security and privacy (non-negotiable)

- Never log, return or store credentials outside the vault; never echo provider response bodies.
- Log with `logger` from `log.mjs`, never `console`. Log what happened to the system, not what's in the data, and
  never put a request value in a metric label.
- Never commit real financial data, statements, keys or tokens; fixtures are synthetic only. `npm run check:secrets`
  enforces this (pre-commit hook and CI); configuration belongs in `.env` (see `.env.example`), credentials only in the
  encrypted store in `DATA_DIR`.
- Keep the server local-by-default; anything reachable from other devices requires sign-in (`OLVOS_PASSWORD` or OpenID Connect).
- No telemetry, no new third-party calls without documenting them in `docs/outside-services.md`.
- Dependencies: prefer none; add only well-maintained packages with an AGPL-compatible licence, explain why in the
  PR, and run `npm run notices` to refresh `THIRD_PARTY_NOTICES.md` (checked).

## Code style

- Prettier and ESLint are authoritative (`npm run format`, `npm run lint`).
- Server and shared code are ES modules (`.mjs`) with JSDoc where helpful; the app is TypeScript.
- Every source file starts with the two SPDX licence lines the other files use (checked), then a short comment
  saying what the file is for.
- Comments explain _why_, not _what_: one line by default, the present tense only, no history or people. Open work is
  `TODO(area): what is left, and why not yet` ([comments](docs/code-guidelines.md#comments-and-todos)).
- No dead code: unused files, exports and dependencies fail `npm run check` (Knip).
- Keep functions small and names descriptive.
- Tests: add or update a test for every behaviour change; tests must not touch the network or a real
  workspace (use temporary directories and fake `fetch`).

## Pitfalls

- Non-interactive shells may pick an older Node; check `node -v` (≥ 22.13).
- `node:sqlite` prints an ExperimentalWarning on Node 22; harmless.
- Browser tests need `npm run build` first (the test server serves `dist/`).
- Some banks allow only ~4 background reads per account per day; connectors should send "user present"
  signals for user-initiated syncs (see the Enable Banking connector).
