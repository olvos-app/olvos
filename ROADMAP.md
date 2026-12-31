# Roadmap

Where Olvos is heading. This is a direction, not a promise of dates: priorities change with what people need and what
contributors bring. Larger items get an issue before work starts, and that issue is the place to discuss them.

Olvos is in **beta** (0.x). Until 1.0, releases may change behaviour, and the focus is on correctness, real-account
verification and polish rather than breadth.

## Now: towards 1.0

- **Verified sources.** Move beta connectors to stable as people confirm them with real accounts, and publish what each
  source can provide: balances, transactions, positions, history and refresh limits.
- **Complete history.** Fuller value history for imported accounts: verified opening positions, cash coverage and more
  corporate actions, without ever guessing what a provider didn't report.
- **Correctness.** Close the [known limits](docs/known-limits.md).
- **Polish.** Clearer charts and visual summaries where pages are still mostly text, a consistent, modern interface
  on every screen size, and pages that hold their shape while they load.
- **Accessibility.** A full screen-reader pass on every page, alongside the automated checks.

## Next

- **Translations.** The languages marked Beta in Settings, read through by people who speak them: a very welcome
  contribution. Messages from the server in your language too.

## Later

- **Desktop app.** Olvos as a download for macOS, Windows and Linux, with the server inside, for people who don't want to
  set one up. Tell us in Discussions if you would use it.
- **Corporate actions.** Mergers and symbol changes from brokers beyond Interactive Brokers, as they report them.
- **Short sales, options and bonds.** From brokers beyond Interactive Brokers and tastytrade, as each connector starts
  reporting them; option expiries and assignments at tastytrade; futures and other contracts.
- **Spending map.** More places, as more sources send where a card was used.
- **Add-ons.** A public SDK, once internal contracts have proven stable, with permissions and isolation.
- **More sources.** Always: anyone can add one.

## Not planned

- Anything that moves money, places trades or needs write access to your accounts.
- Telemetry or analytics of any kind.
- A hosted service run by the project that holds your data. Olvos is self-hosted by design.

Have an idea? Start a thread in [Discussions](https://github.com/olvos-app/olvos/discussions) or open a feature
request.
