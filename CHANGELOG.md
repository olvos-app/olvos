# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Backups also keep working with a source of more than 50,000 holdings, or after thousands of symbols no price was found
  for. Only the day and amount of a past value are kept.
- Where something couldn't be read, it says so and can be tried again: exchange rates in Tools, the buys and sells on a
  holding's price chart, and spending habits that are shown from before.
- A source's settings ask before closing when you changed something.
- Settings → Data & backups leads to the checks of your data, also in Simple.
- Investments: the table's headings stay above the rows' buttons while you scroll, and the Portfolios table fits its card.
- Starting the sample shows it from the top.
- After deleting an account from its page, the address is the list's, so a reload works.
- "Card repayment", "Internal transfer" and "Investing" are translated in the transactions list.
- In Arabic and Urdu, the names beside a donut sit by their colours, and commas are on the right side.

## [0.1.7] - 2027-01-02

### Added

- A payment added by hand can be corrected or deleted: open it in Cash flow. Its category, tags and note stay when you
  correct it.

### Fixed

- Backups keep working whatever is imported or saved: a very long bank reference, the same statement taken in
  hundreds of times or many looked-up listings no longer stop them. A file may hold up to 50,000 rows.
- The currency of an account with payments can't be changed any more: its payments would have been relabelled, not
  converted.
- In a household, a member's own source no longer reads into saved history that isn't theirs, and two people can each
  connect the same exchange. Which source fills an account, and whose overdraft it is, can't be set from a page.
- Money paid back follows its purchase: sort the purchase again, split it or mark it as moved between your accounts, and
  the money back counts there too. Before, one category could show too much spending and another too little.
- Confirming the same transfer twice, as from two tabs, can be undone.
- Removing a source no longer erases the saved history of accounts that stay, such as one shared with someone else in
  the household or read by another person's connection too. Those accounts become manual ones.
- On a phone, a form says what it refused where you can see it. A budget that isn't a number is marked at its field, and
  "Discard what you typed?" is no longer half hidden under the buttons.
- With the phone's largest text, payment amounts and categories are shown whole, and the bars in Compared with usual
  keep their length.
- The chosen category above the transactions, and the note that nothing matches, line up with the rows.
- On a new server, the first visit to Investments shows realised gains and dividends in another currency right away.
  Before, they were a dash until the page was opened again.
- After restoring a backup, a source says to sync it once to resume automatic updates, not that it is ready for its first
  sync.
- An answer that comes late no longer undoes what you did meanwhile: a category kept to one payment, an amount typed
  while a receipt is read, the next value typed while one is saved.
- A match or a large payment decided just before its list closes is counted on Cash flow right away.
- Choosing another range for the net worth chart dims the last line until the new one arrives, and says it is loading.
- Your notes on a holding say when they couldn't be read again.
- Erasing or restoring your data while an import, a sync or an assistant answer is still running no longer lets it save
  what it had afterwards. A source removed during its bank sign-in stays removed.
- A beneficiary's summary shows your part of a joint account or debt, not the whole of it.
- A complete backup that includes keys brings back the AI assistant's, market data providers' and price links' keys on
  another server too. Before, they had to be entered again.
- On Android 17, the phone app connects to a server on your home network or on Tailscale: it asks the phone for
  permission first. Before, it waited and gave up.
- Money paid back to you every month is no longer forecast as income, nor taken for your payday.
- The category you choose for a payment added by hand stays, also when one of your rules says another.
- A connected account's balance for a day is the last one read that day. Before, the first stayed in its history.
- "Why it changed": money paid back counts at the share of the account it was bought on, whichever days you look at.
- Two people opening a new server at the same moment each see past payments at the rate of their day.
- Phone app lock: when the phone can't say whether it has a fingerprint or passcode, Olvos stays locked and asks. Before,
  it opened.
- Phone app lock: a form left open can no longer be reached with a keyboard while Olvos is locked. It is as you left it
  once unlocked.
- In the phone app, headlines on Markets show their picture.
- Changing `OLVOS_PASSWORD`, or taking someone off the single sign-on list, now signs out every browser and phone signed
  in with the old one. If you change it in the same restart as this update, also run `npm run auth:sign-out-all`.
- Setting up an authenticator app is safe from someone else who knows the password, and strangers can no longer hold up
  single sign-on for the household or end a bank sign-in under way.
- In a household, someone can no longer undo half of a pair with a payment they can't see, take back holdings another
  person added to a joint account, or learn from Compare with, a loan or a shared source what others have. A statement is
  led only into an account its importer chose or owns.
- A price link's secret headers are sent only to the address they were given for.
- A statement or bank file made to be far larger than any real one is refused while it is read, and no longer fills the
  server's memory or stops it for everyone.
- One very large or odd request, price page, source or saved date no longer makes the server slow or stops it for everyone
  else. A source that doesn't answer no longer holds up the other syncs, the backups and the alerts.
- Activity in Settings also lists sharing packs, tax reports, downloads of the latest backup and starting over, and says
  which member did it. Repeated wrong passwords no longer push older entries out.
- In a household, each member has a daily share of the questions and prices asked with the household's keys, and a price
  link checked by anyone updates everyone who holds the fund.
- The phone app's lock stays on after restoring a backup or erasing everything.
- Answers over Signal can't hold an address that opens with a tap.
- In Docker with no password, other containers on the same network are refused. Podman still relies on the published port.
- `npm ci` copies the git hooks instead of running them from the checkout.

## [0.1.6] - 2027-01-01

### Added

- After restoring a backup on another server, Sources asks whether bank sign-ins should return to this server instead of
  the address that came with the backup.

### Fixed

- A tag saved with a Chinese or Arabic comma in it stays one tag when its note is edited.
- Pressing a category in the spending chart opens that category, also when two show the same name in your language.
- An amount copied from Olvos in Arabic or Urdu can be pasted into an amount field.
- In Arabic and Urdu, the markers on price ranges and signal meters sit on their values.
- Running the installer again keeps the network address you chose with `OLVOS_ADDRESS`.
- Approving bank access from a source's settings says in that window why it couldn't start, and no longer saves the
  settings as well.

## [0.1.5] - 2027-01-01

### Security

- Updated `glob`, a file-matching library two dependencies bring along, past four published advisories. Olvos never
  passes it anything a person types or uploads.

### Fixed

- On Fly.io, wrong passwords are counted for each visitor. They were counted for everyone together, so a stranger's
  tries could make you wait on a new device.

## [0.1.4] - 2026-12-31

### Added

- One installer for every way of running Olvos on your own machine: this computer, your home network, Tailscale, a
  Cloudflare Tunnel or your own server. It asks where you want to open Olvos and sets up the rest.
- Ready-made files for Tailscale, for a NAS or server panel, and for Unraid.
- Eleven more languages under **Settings → Display → Language**: German, Greek, Spanish, French, Brazilian Portuguese,
  Simplified Chinese, Hindi, Bengali, Russian, Arabic and Urdu, the last two laid out from right to left. Each is marked
  Beta until a native speaker has read it through. Built-in categories show in the chosen language too.
- Android: the app comes ready to install, as an `.apk` beside each release.

### Fixed

- With a German region format, short amounts between 1,000 and 1 million read as “1.620 €” instead of “1620,2 €”.

## [0.1.3] - 2026-12-31

### Added

- Assistant: “Check figures” under an answer shows what it read, for which dates, what was left out, and the page that
  shows the same figures.

### Changed

- An overdrawn bank account's overdraft now counts as a debt beside it, so net worth, the cash forecast and how long
  your cash lasts include it. It goes to zero when the account is back in credit. If you had added that debt by hand,
  remove yours: Olvos asks about it in the inbox.

## [0.1.2] - 2026-12-31

### Added

- A [live demo](https://olvos.app/demo/): the app with sample data, running only in the visitor’s browser.
- Assistant: it can now explain, not only list. Eleven more things it reads: cash flow by month, spending against
  usual, recurring payments, the cash forecast, what moved your net worth, investment returns, income, costs and
  portfolio mix, how much your funds overlap, and whether you follow your monthly plan. It also sees what each holding
  cost and gained, and what a goal needs a month. The REST API and MCP have them too.

### Changed

- Assistant: clearer instructions, so answers start with the point, compare it with what is usual, and say what isn't
  known. New starter questions.
- Assistant: with Claude, repeated parts of a conversation are cached, so follow-up steps cost less.
- Website: a new front page, with the live demo in it, and search in the middle of the bar.
- Website: a source finder, suggested pages and excerpts in search, tables that read as lists on a phone, and a way
  back from the demo.
- Phone app: built on Capacitor 9. Building it now takes Node 24 or newer and, for Android, SDK platform 37.

### Fixed

- Assistant, API and sharing pack: past months of net worth use each month's own exchange rate, as Overview does. They used
  today's.
- Assistant, API and sharing pack: this month's net worth is what your accounts hold now. It could be the balances saved
  the last time Overview was opened. An account with no exchange rate leaves only its own months unknown, not all of them.
- Assistant, API and sharing pack: a month with a balance that isn't known has no total. The balance counted as zero, which
  could read as a loss.
- Cash forecast, cash runway and decisions: an account whose balance isn't known counted as empty, so they could warn of a
  day your cash runs out, or say it lasts 0 months. They no longer say what they can't know.
- An amount with no exchange rate, or an account whose balance or holdings aren't known, no longer passes for a whole
  figure: what is left of a budget, what a year kept, the cash forecast and runway, a decision's effects, the dividend
  estimate and yield, and the portfolio checks say what isn't known. A portfolio without its holdings read as all cash.
- Goals: a goal that can't be fully read no longer marks the goals below it as behind, and a goal made while its account
  can't be read is no longer judged as if it had started from zero.
- Sharing pack: with names left out, a pack in a currency with no exchange rate saved still named the accounts in a
  notice. They are numbered there too now.
- Net worth: money put into investments in another currency counts at the exchange rate of the day it went in, so what the
  rate did afterwards shows as made or lost, not as money added.
- Assistant: answers use the currency you read your figures in. They were in euros unless you asked otherwise.
- Assistant: a model that stops without writing anything is asked once more. A slow model on your own machine is no
  longer cut off after two minutes while it is still working.
- Assistant: with a long history or many payments, an answer is worked out from the newest rows and says what was left
  out; before, the newest rows and the notes on what isn't known could be cut off.
- Assistant: an answer written in the same step as a suggested rule or goal, or by a smaller model that called the
  answer's own figures and next questions like tools, is no longer lost.
- Assistant: text selected just after a page opens also gets its “Ask about this” button.
- Summary tiles: four of them stand in one row or two by two, no longer three with one left over.
- Charts: a day being read stays that day when a longer range finishes loading.
- File imports: statements saved in older Greek or Cyrillic encodings, and in UTF-16, no longer show garbled text.
- File imports: an amount whose minus sign is a dash (`–12.34`), or comes after the number with a currency or a longer
  minus (`12.34- €`, `12.34−`), was read as money in. It is money out. `CHF 5.–` still means five francs.
- Importing a card's statement: a repayment is a transfer, as it is from a connected bank, no longer income. One imported
  before stays as it was, and importing the file again doesn't add it twice; give it the category Card repayment.
- Suggested refunds: a purchase that already has its money back, in full or in part, takes no second refund, which made
  spending too low. An amount written `40` now matches `40.00`.
- The assistant and MCP clients are told which argument was wrong and what is accepted, so they can ask again.
- Bills to get ready for says when it couldn’t load, with a way to try again; a note typed for a sharing pack is no
  longer lost to a stray Escape.
- How long your cash lasts, the forecast, the emergency-fund check and what your goals can count on each month: a first
  month recorded only in part, as when a bank is connected partway through, no longer distorts what is usual.
- Goals: a payment with no exchange rate leaves its month unknown, instead of sometimes being left out of what you keep.
- Holdings kept by hand or from statements: when a cost can't be split evenly to the cent, the parts still add up to
  what was paid, and the gain to what came in less that.
- Shared browsers: if the browser's storage failed for a moment, one person's planning figures could show to the next
  person signing in there. They no longer do.
- What drove your result: a holding bought after the period no longer counts as one whose gain isn't known.
- Overview: with the sample data, the Sources card lists the sample's own sources instead of “Nothing connected”.
- Search: Escape closes it in Safari after Tab has moved the focus out of the panel.
- Overview on a phone: a payment's long category no longer covers its date, and with large text a very long amount in
  the money in and out tiles is no longer cut off.
- Charts: orange, light blue and the grey for Other stand out more from their card, and two lines compared no longer
  share almost the same colour with the Amber accent. A decision's first and fourth options differ in dark mode.
- Overview: at some window widths the chart’s range covered the title “Net worth over time”.
- Sources on a small phone: the first list of sources is no longer cut off at the right edge.
- Speed: a bank line with a very long number, or a request header made of thousands of spaces, no longer holds the
  server up.

## [0.1.1] - 2026-12-29

### Added

- Simple: Planning has the month's plan and the debts, and Investments and Planning say there is more in Advanced.
- Releases carry a signed source archive; [how to check one](SECURITY.md#checking-a-release).

### Fixed

- Backups: a complete or scheduled backup works with a bank connected through Enable Banking, Belvo, Mono or Finverse.
  Before, it was refused and nothing was saved. A backup that is refused now says which part stopped it.
- Monthly plan: entering amounts instead of a budget starts from what the budget came to, not from the amounts before it.
- Monthly plan: changing the reporting currency never shows the last currency's amounts under the new sign.
- Saved plan: its chart goes when the plan is replaced, a history that can't be read says so and can be tried again, and
  the monthly amount is named in the currency it was saved in.
- Net worth notes: words typed while a note is being saved are kept, as a change to that note.
- Fund holdings: adding one shows it to be filled in, whatever the search and page were.
- Signals on what you follow: a refresh that fails says so, even with none kept from before.
- Price chart: hidden drawings stay hidden when the interval or period changes.
- Statement import: a conflict in a statement without trades shows the amount already saved.
- Choice lists: what was picked stays picked when the options grow past ten while a form is open.
- Reports and the theme button: names use the app's language throughout.
- Hide amounts: budget bars, budget limits and the mark of usual spending are hidden too, as their lengths gave the
  proportions away.
- By month and Risk: a failed reading says so and can be tried again, also when earlier figures are still shown.
- Charts on a phone: the last date stays under the chart while a day is read.
- Connected cards: the "Purchases arrive as money in" switch is drawn at its full size.
- Assistant: searching conversations shows the keyboard focus.
- Market data: the settings say that ISINs and index names are sent too, not only ticker symbols.
- Risk: the help texts say that money added or taken out doesn't count.
- Monthly plan review: a month off plan no longer reads as within the tolerance.
- Accounts & assets: net worth is unknown, not zero, when no balance is known and there are only debts.
- Investments: a total missing a balance says so instead of blaming an exchange rate.
- Category rules: changing two rules quickly keeps both changes, a change that can't be saved keeps what was typed, and
  a rule edited while it is being checked has to be checked again.
- Live crypto prices: an older price never replaces a newer one, and one that stops arriving no longer says Live.
- Markets: a listing opened from the search or the recent ones is found by where it trades, as from your holdings.
- Why net worth changed: the causes are always those of the dates and currency shown.
- Net worth in a year: waits for the life events, and says when they can't be read.
- Risk card: checks that couldn't be made come before the healthy ones, and those left out are counted.
- Retirement: the cases name the age their balance is for, also for a couple or a plan that ends before retiring.
- A source's tables: rows in an order that couldn't be read are not shown in the last one.
- Hide amounts: which loan or which debt first costs less stays the same answer, and Recurring payments keeps what is
  due soon; hidden amounts used to compare as equal.
- Holdings map: its colour key follows the gain and loss colours you chose.
- Assistant: suggestions decided at the same time each keep their own answer.
- Customise on a phone: moving a card past one of another width keeps every card on the grid.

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

[Unreleased]: https://github.com/olvos-app/olvos/compare/v0.1.7...HEAD
[0.1.7]: https://github.com/olvos-app/olvos/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/olvos-app/olvos/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/olvos-app/olvos/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/olvos-app/olvos/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/olvos-app/olvos/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/olvos-app/olvos/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/olvos-app/olvos/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/olvos-app/olvos/releases/tag/v0.1.0
