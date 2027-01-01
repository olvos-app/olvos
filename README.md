<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/olvos-logo-dark.svg">
    <img src="docs/brand/olvos-logo.svg" alt="Olvos" height="48">
  </picture>
</p>

<p align="center"><strong>All your money, in one place. On your own server.</strong></p>

<p align="center">
  <a href="https://github.com/olvos-app/olvos/actions/workflows/ci.yml"><img src="https://github.com/olvos-app/olvos/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/olvos-app/olvos/releases"><img src="https://img.shields.io/github/v/release/olvos-app/olvos" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/olvos-app/olvos"><img src="https://api.scorecard.dev/projects/github.com/olvos-app/olvos/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/19087"><img src="https://www.bestpractices.dev/projects/19087/badge" alt="OpenSSF Best Practices"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.13-green" alt="Node 22.13 or newer">
</p>

<p align="center">
  <a href="https://olvos.app/demo/"><strong>Live demo</strong></a> |
  <a href="#quick-start">Quick start</a> |
  <a href="docs/deploy.md">Deploy</a> |
  <a href="#features">Features</a> |
  <a href="https://olvos.app/">Website and docs</a> |
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

Olvos is a private, self-hosted finance tracker. It brings your banks, cards, brokers, crypto and anything you value by
hand into one place, and shows what you own, what you owe, what you spend, and **why your wealth changed**.

> **Beta.** It's used daily, but expect rough edges and changes between releases. Keep backups, and see the
> [known limits](docs/known-limits.md).

<p align="center">
  <img src="docs/screenshots/overview-light.png" alt="Overview: net worth and what changed" width="100%">
</p>

| Cash flow                                                                   | Dark mode                                                    | Phone                                                       |
| --------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| ![Cash flow with budgets and forecast](docs/screenshots/cashflow-light.png) | ![Overview in dark mode](docs/screenshots/overview-dark.png) | ![Overview on a phone](docs/screenshots/overview-phone.png) |

<sub>Screenshots use the built-in sample data.</sub>

## Why Olvos

- **Yours.** It runs on your computer or server, and your data stays there. No Olvos account, no telemetry. Every
  outside service it can contact is [listed](docs/outside-services.md), and most can be switched off.
- **Read-only.** Connections can only read. Olvos can't move money, and keys are encrypted at rest.
- **Explains, not just lists.** Every change in your wealth is split into money added, gains, income, fees and market
  movement. A figure Olvos doesn't know is named as unknown, never guessed.
- **Everything in one view.** Banks and cards across Europe, the Americas, Africa, Australia and Asia, the major
  brokers and exchanges, wallets by public address, statement files, and assets you value by hand.
- **Never trapped.** Export everything in a [documented format](docs/data-export.md) whenever you like.

**The name** comes from the ancient Greek _ὄλβος_, prosperity, and is said _OL-vos_. There is
[a story behind the word](docs/about.md#the-name).

## Quick start

With Docker:

```sh
docker run -d --name olvos --restart unless-stopped \
  -p 127.0.0.1:5173:5173 -v olvos-data:/data \
  ghcr.io/olvos-app/olvos:latest
```

Or from the source, with Node.js 22.13 or newer (26 recommended):

```sh
git clone https://github.com/olvos-app/olvos && cd olvos
npm ci && npm run build && npm start
```

Open <http://127.0.0.1:5173>. Olvos starts with sample data, so you can look around before adding anything. To use it
from your phone or other devices, set `OLVOS_URL` and `OLVOS_PASSWORD`: see
[self-hosting](docs/self-hosting.md#use-it-from-other-devices),
or let [the installer](docs/deploy.md#the-installer) set it up.

| You want                          | Use                                                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| To try it on one computer         | [Your computer](docs/deploy.md#your-computer)                                                                                    |
| Your phone too, with data at home | [Tailscale](docs/deploy.md#home-server-with-tailscale) or [Cloudflare Tunnel](docs/deploy.md#home-server-with-cloudflare-tunnel) |
| Hosted, with no server to manage  | [Render](docs/deploy.md#render), [Railway](docs/deploy.md#railway) or [Fly.io](docs/deploy.md#flyio)                             |
| Your own server and domain        | [One-command VPS install](docs/deploy.md#vps-or-cloud-server)                                                                    |
| It on a NAS or in a cluster       | [Synology, Unraid, Portainer…](docs/deploy.md#nas-and-server-panels) or [Kubernetes](docs/deploy.md#kubernetes)                  |

## Features

Olvos opens in **Simple**, with each page's essentials. Switch to **Advanced** in the sidebar's display options, or under
**More** on a phone, for everything below.

<details open>
<summary><strong>Overview</strong>: net worth and what moved it</summary>

- Net worth over time, and what changed it: money added, gains and market movement.
- Press net worth to see what makes it up: each account at your share, how each value is known and when, and what is
  left out and why.
- Cards you arrange yourself: allocation, holdings, cash flow, budgets, goals, upcoming bills, risk, outlook and more.
- What syncs, imports and edits changed since your last visit.
- One inbox for every open question: payments to sort, possible transfers, old values, missing rates.

</details>

<details>
<summary><strong>Investments</strong>: every holding, across every source</summary>

- All holdings combined, then per source: positions, closed trades, cash activity and value history.
- A page for each holding: your position, lots and performance, and a price chart with candles, indicators, drawing
  tools, comparison and your own buys and sells.
- Returns against benchmarks, dividends, fees, a trade journal and risk checks.
- Allocation by source, asset class, region, sector and currency, with targets and a buy and sell plan. Funds are broken
  down by what they hold where the issuer or index says so, with how much they overlap.
- Prices from Yahoo Finance, or from providers you add your own free key for.

</details>

<details>
<summary><strong>Cash flow</strong>: income, spending and what you keep</summary>

- Spending by category against usual, with large one-offs kept out of averages. Transfers between your own accounts and
  card repayments are found for you, and left out of spending once you confirm the match.
- Money in, money out and what you kept, account by account, by calendar month or from payday to payday.
- Recurring payments found from their rhythm. Quarterly and yearly bills say what to put aside each month, a bill in
  another currency shows what a move in the rate changes, and you are asked about a contract a month before it ends.
- Budgets, spending events (a trip, a move), a 90-day cash forecast, what is free until your next steady income, and how
  long your cash would last.
- Categories suggested automatically, sorted in bulk by merchant, or learned with the AI provider you choose.
- Payments added by hand (and corrected or deleted later), or filled in from a receipt photo read by your AI provider (only after a yes; no copy kept).
- Money you expect back (a shared bill, a work expense) listed as owed to you until it comes back.
- Reports you build and save, money flow as a diagram, the year in review and a monthly review. Splits, tags and notes
  on any transaction.

</details>

<details>
<summary><strong>Planning</strong>: from your own numbers</summary>

- Growth, retirement and financial independence with a market stress test, goals that follow your accounts, and debt
  payoff.
- A monthly plan checked against what you really bought, with a short review of each month's contributions and your
  allowances.
- Quick answers: real return, income from investments, which loan costs less, rent or buy.
- Decisions: a question weighed against today's figures, with options side by side, what is unknown, the choice and why,
  and a day to look at it again.

</details>

<details>
<summary><strong>Assistant</strong> (optional): ask about your own money</summary>

- Bring your own AI provider, or a model on your own machine. It reads through read-only tools and can't change
  anything.
- Ask why your net worth moved, what you spend more on than usual, how long your cash lasts, or what drove your returns.
  Every figure comes from Olvos's own calculations, and what isn't known is said, and
  “Check figures” shows what an answer read.

</details>

<details>
<summary><strong>And</strong>: households, backups, an API</summary>

- Households: each person signs in and sees their own and joint accounts at their share, with an agreement on shared
  costs that changes only when everyone accepts.
- Beneficiaries who can read a summary after a wait you control, and a continuity kit (where things are, who to call)
  that prints, so it helps even if the server is gone.
- A sharing pack for a partner or an adviser, with the parts you choose.
- Encrypted backups, by hand or scheduled, each scheduled one test-restored before it is kept. CSV of any list, and a
  full data export.
- A read-only REST API and MCP server with scoped tokens. Alerts by ntfy, webhook, email or Signal.
- Twelve languages, right to left for Arabic and Urdu. All but English are marked Beta until a native speaker has read
  them through.
- Sign-in with two-factor or OpenID Connect.
- 31 currencies with daily reference rates, numbers and dates in your region's format, light and dark. Installable on a
  phone or computer.

</details>

### Sources

| Kind         | Supported                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| Brokers      | Interactive Brokers, eToro, Trading 212, Alpaca, tastytrade, Questrade; many more via SnapTrade; Revolut by file |
| Banks, cards | Europe (Enable Banking), US and Canada (Plaid, SimpleFIN), Latin America, Africa, Australia, Asia                |
| Crypto       | Binance, Coinbase, Kraken, OKX, Bybit and more; Bitcoin, Ethereum and EVM chains, Solana wallets by address      |
| Files        | OFX, QFX, QIF, CAMT.053, other budgeting apps' exports, any bank CSV                                             |
| By hand      | Property, gold, anything with a value you track yourself                                                         |

Sources marked **Beta** are built from the provider's documentation and tested with sample data; reports from real
accounts move them to stable. Before you connect one, Olvos says how far back it reads and how often it can. See
[what each source provides](docs/sources.md). Adding one is a
[single module](docs/extending.md#a-data-source-connector).

## Documentation

The same pages, with search, are at **[olvos.app](https://olvos.app/)**.

| For people running Olvos                     |                                                         |
| -------------------------------------------- | ------------------------------------------------------- |
| [Deploy](docs/deploy.md)                     | Every hosting option, step by step                      |
| [Self-hosting](docs/self-hosting.md)         | Configuration, access, secrets                          |
| [Operations](docs/operations.md)             | Logs, metrics, backups, upgrades, fixing things         |
| [Data export](docs/data-export.md)           | Export formats                                          |
| [REST API](docs/api.md)                      | The optional read-only API                              |
| [Investment data](docs/investment-data.md)   | Holding facts, lots, saved-data checks                  |
| [Phone app](docs/phone-app.md)               | Building and using the phone app (early)                |
| [Known limits](docs/known-limits.md)         | What isn't covered yet                                  |
| [Beneficiaries](docs/beneficiaries.md)       | A summary someone you trust can read                    |
| [Security model](docs/security-model.md)     | What Olvos guarantees, and what is encrypted            |
| [Threat model](docs/threat-model.md)         | What's protected, from whom, and how                    |
| [Outside services](docs/outside-services.md) | Every service Olvos can contact, and how to turn it off |
| [Notice](docs/legal.md)                      | Not advice, accuracy, data and warranty                 |
| [About](docs/about.md)                       | The name, what Olvos holds to and who makes it          |

| For people building Olvos                      |                                                          |
| ---------------------------------------------- | -------------------------------------------------------- |
| [Contributing](CONTRIBUTING.md)                | Setting up, the workflow, what a pull request needs      |
| [Architecture](docs/architecture.md)           | How the parts fit                                        |
| [Extending](docs/extending.md)                 | Adding a source, widget, page, language or route         |
| [Connectors](docs/connectors.md)               | Writing a source in depth                                |
| [Code guidelines](docs/code-guidelines.md)     | How code is written, and what the checks enforce         |
| [Design guidelines](docs/design-guidelines.md) | How screens are built: the design language               |
| [AGENTS.md](AGENTS.md)                         | The short version, for AI coding agents and humans alike |

## Development

```sh
nvm use                                # Node 26 (see .nvmrc)
npm ci                                 # also installs the git hooks
DATA_DIR=data/dev npm run dev          # server and app with hot reload on sample data, http://127.0.0.1:5173
npm run check                          # everything a pull request must pass
npm run build && npm run test:browser  # browser tests against a synthetic server
npm run docs:dev                       # the website and docs (once: npm --prefix docs ci)
```

A Node server (SQLite, no other services) serves a React and TypeScript app. Logic both sides need lives in
`shared/`, each source in `server/connectors/<id>/`, each page in `src/pages/`. The
[architecture](docs/architecture.md) has the map, and [extending](docs/extending.md) the recipes.

## Security and privacy

Credentials and backups are encrypted, connections are read-only, and the server stays local until you say otherwise,
with a password required for anything reachable from other devices. Accounts and transactions rely on your disk
encryption, so turn that on. Logs and metrics never contain your financial data. The
[security model](docs/security-model.md) has the details. Please report vulnerabilities privately, as the
[security policy](SECURITY.md) says.

## Not advice

Olvos shows figures and arithmetic, not financial, investment or tax advice. Figures come from your sources and can be
late or wrong, so check anything important against your provider's statements. Olvos is an independent project, not
affiliated with or endorsed by any provider it connects to; their names and logos belong to their owners. See the
[notice](docs/legal.md).

## Community

- Olvos is created and maintained by [@dimitrisnr](https://github.com/dimitrisnr). See [governance](GOVERNANCE.md) for
  how decisions are made, and the [roadmap](ROADMAP.md) for where it is heading.
- Ask questions and share ideas in [Discussions](https://github.com/olvos-app/olvos/discussions), and report bugs as
  [issues](https://github.com/olvos-app/olvos/issues). [Getting help](SUPPORT.md) says what to include.
- Contributions are welcome, new sources especially. Contributors sign a short [CLA](CLA.md) once.
- Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Copyright © 2026 [The Olvos Authors](AUTHORS.md). Olvos is free software under the [GNU AGPL-3.0](LICENSE): you may
use, self-host, study, modify and share it. If you distribute it, or let others use a modified version over a network,
you must offer them its complete source code under the same licence. The Olvos name and logo are not covered by the
licence; see the [trademark policy](TRADEMARKS.md).
