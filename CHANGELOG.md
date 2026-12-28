# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Monthly plan: entering amounts instead of a budget starts from what the budget came to, not from the amounts before it.

## [0.1.0] - 2026-12-28

The first public release, in beta. What Olvos does:

- **Overview**: net worth over time and what changed it (money added, gains, income, fees and market movement), what
  makes it up, and how each value is known. Cards you arrange yourself, saved views, and one next step at a time.
- **Accounts and assets**: banks, cards, loans, brokers, crypto and anything valued by hand, with dated values,
  ownership shares for joint accounts, and accounts you can hide or archive.
- **Investments**: holdings across every source, a page for each with charts, lots and activity, returns against
  benchmarks, dividends, fees, a trade journal, risk, allocation with targets, and what your funds hold and share.
- **Cash flow**: spending by category against usual, recurring payments and bills, budgets, a cash forecast and runway,
  spending events, reports, splits, tags and notes, a monthly review, and pay periods. Transfers and card repayments are
  found for you and, once confirmed, left out of spending.
- **Planning**: growth, retirement with a market stress test, goals, debt payoff, a monthly plan, scenarios side by
  side, everyday calculators that say what an answer rests on, and decisions to look at again later.
- **Markets and tools**: asset search, price charts with indicators and drawing tools, a watchlist, a currency converter
  and the exchange rates behind every total.
- **Sources**: read-only connectors for brokers, banks, cards, exchanges and wallets in many countries, with a review
  before anything is saved and scheduled syncs. One that can't be reached is tried again by itself. File imports for
  OFX, QFX, QIF, CAMT.053, other budgeting apps' exports, bank CSVs and broker statements.
- **Households**: each person signs in and sees their own and joint accounts at their share, with an agreement on shared
  costs. Beneficiaries and a printable continuity kit for when you can't be asked.
- **Assistant** (optional): ask about your own money through the AI provider you choose, including a local model. It
  only reads, and it names the models whose maker keeps conversations for 30 days before you choose one.
- **One inbox and data health**: every open question in one place, and checks of saved data against what providers
  reported. What isn't known is named, never guessed.
- **Your data**: encrypted complete backups of everyone's data, scheduled and test-restored backups, CSV of any list, a
  documented full export and a sharing pack.
- **Access**: password sign-in with two-factor, OpenID Connect, alerts by ntfy, webhook, email or Signal, a read-only
  REST API and MCP server with scoped tokens, Prometheus metrics and structured logs.
- **Interface**: made for a phone first, installable, light and dark themes, a Simple or Advanced level of detail,
  hidden amounts, text sizes and a command palette. English, with German in preview.
- **Deployment**: container images for amd64 and arm64, configurations for Render, Railway and Fly.io, a one-command VPS
  install, and guides for Tailscale and Cloudflare Tunnel.

[Unreleased]: https://github.com/olvos-app/olvos/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/olvos-app/olvos/releases/tag/v0.1.0
