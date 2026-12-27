# Data export

How to take your data out of Olvos, and the exact format of each file, for spreadsheets, scripts or a move to another
app:

| What                | Where                                   | Use it for                        |
| ------------------- | --------------------------------------- | --------------------------------- |
| CSV of a list       | Cash flow → Transactions → Export       | Spreadsheets; follows your filter |
| Tax report (CSV)    | Cash flow → Reports → Tax year          | Your own tax return               |
| Full export (JSON)  | Settings → Data & backups → Export      | Reading, or moving to another app |
| Sharing pack (HTML) | Settings → Data & backups → Make a pack | Showing a partner or an adviser   |
| Encrypted backup    | Settings → Data & backups               | Restoring Olvos                   |

The CSV files, the full export and a sharing pack are **not encrypted**, so store them with care. None of them contains
passwords, API keys or bank tokens. Only the encrypted backup can restore Olvos. In a household, the full export and the
backups are the admin's.

## Sharing pack

A single HTML page that opens in any browser and prints, with no scripts. Olvos sends it nowhere.

- **You choose** the parts (net worth and its month ends, accounts, debts, investments, spending by category, upcoming
  bills, goals), the period, a note, and whether account names and banks are left out. Accounts are then numbered by
  kind; bills, goals and investments keep their own names, which can name a bank.
- **The preview is the file itself.** Any change needs a new preview before saving.
- **It never holds** credentials, connection settings, identifiers or transaction lines, and it lists what couldn't be
  worked out.
- **Amounts** are at your share of shared accounts. A household member's pack holds only their own view.

## CSV columns

`date`, `description`, `amount`, `type`, `category`, `external_id`, `account`, `currency`, `tags`, `note`,
`status`, `split_id`, `split_part`.

- `amount` is positive, in the account's currency. `type` (Income, Expense, Transfer, Contribution) gives its direction.
- `tags` holds the tags given by hand and those given by rules (Settings → Categories), separated by `; `.
- `status` is `booked`, or `pending` while the bank hasn't booked it yet. The app's totals count booked rows only,
  and importing the list again leaves pending rows out.
- A split transaction is one row per part. Its parts share a `split_id`, and `split_part` counts them (`1/2`, `2/2`), so
  importing the list again makes one split payment of them.
- Text beginning with `=`, `+`, `-` or `@` starts with an apostrophe, so a spreadsheet doesn't run it as a formula.
- The first six columns are a format Import recognises, so a list can go straight back in.

## Full export

A JSON object with `format: "olvos-export"` and `version: 1`. The version changes when a field changes meaning; new
fields can appear within a version. It holds what you entered and what your sources reported, not every setting:
interface preferences and the numbers typed into Planning are only in a backup.

| Field                   | Contents                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exportedAt`            | When it was made (ISO 8601)                                                                                                                                                                                                         |
| `accounts`              | Accounts with their balance, currency, kind and past values                                                                                                                                                                         |
| `transactions`          | Every transaction, with its category, splits, tags and notes                                                                                                                                                                        |
| `rules`                 | Categorisation rules                                                                                                                                                                                                                |
| `budgets`               | Budget limits, type and rollover settings                                                                                                                                                                                           |
| `goals`                 | Saved goals                                                                                                                                                                                                                         |
| `allocation`            | Asset-class allocation targets                                                                                                                                                                                                      |
| `holdingTargets`        | Allocation targets per holding: `{ dimension: "holding", targets }`, keyed by the holding's identity                                                                                                                                |
| `strategies`            | Saved allocation strategies: a name, the dimension, its targets and any mix it moves to                                                                                                                                             |
| `savedPlan`             | The growth plan saved in Planning → Growth: its numbers, currency and the day it was saved                                                                                                                                          |
| `lifeEvents`            | Life events in Planning → Retirement: name, kind (one-off, monthly or a pause in saving), years and amount                                                                                                                          |
| `timelineNotes`         | Your notes on the net worth timeline: a date and a few words each                                                                                                                                                                   |
| `monthReviews`          | Monthly reviews: the month, the day it was reviewed, your note, the month's figures and currency as they were, a digest of its transactions, and `rule` (`settled`: booked transactions only; without it, pending ones counted too) |
| `plannedTransfers`      | Transfers you plan to make: the day, the amount and its currency, the two accounts and your note                                                                                                                                    |
| `planningScenarios`     | Named planning scenarios: the numbers typed into Planning, the currency they were typed in and when saved                                                                                                                           |
| `decisions`             | Decisions weighed: the question, the baseline frozen when it was asked (cash path, usual month), each option's assumptions, what is unknown, the option chosen and why, and the day to look again                                   |
| `classifications`       | Versioned custom classifications, groups, colour tokens and holding assignments                                                                                                                                                     |
| `investments`           | Per connected or hand-kept account (`accountId`): its `positions` (symbol, name, quantity, cost, gain, currency) and `activities` (trades, income, fees, transfers) as saved; no connection settings or credentials                 |
| `classificationTargets` | Allocation targets keyed by custom classification ID                                                                                                                                                                                |
| `monthlyPlan`           | Investment plan lines, how often each buys, and the earlier schedules (`history`)                                                                                                                                                   |
| `contributionLimits`    | Account-group allowances, currency, tax-year start and withdrawal rule                                                                                                                                                              |
| `alerts`                | Per-kind switches, bill reminder days and expiring dismiss/snooze responses                                                                                                                                                         |
| `inbox`                 | Dismissed and snoozed questions in the review inbox, each until its rows change or the snooze ends                                                                                                                                  |
| `changes`               | What each sync, import, account edit and undo changed in the accounts you see: values before and after at your share, rows added (recent or older) and removed                                                                      |
| `notifications`         | Non-secret delivery preferences, per-channel attempts and safe delivery status                                                                                                                                                      |
| `portfolioRules`        | Portfolio rule guidelines and off switches (concentration, cash, currency, account, emergency fund, fund costs)                                                                                                                     |
| `chartDrawings`         | Lines drawn on each listing's price chart: the tool, its points (time and price) and when it was last drawn on                                                                                                                      |
| `watchlist`             | Listings watched on Markets: symbol, name, kind, exchange, currency and the day added; no prices or amounts                                                                                                                         |
| `holdingNotes`          | Your notes and tags on holdings and closed positions, each with its symbol, name and the day it was saved                                                                                                                           |
| `instrumentFacts`       | Dated holding facts, fund constituents, charge rates and announced payments                                                                                                                                                         |
| `priceFeeds`            | Manual-holding HTTPS feed definitions, last checks, successful prices and errors                                                                                                                                                    |
| `householdAgreement`    | The household agreement: shared categories and their split, the reserve, who reviews what, and an open proposal                                                                                                                     |
| `recurring`             | Corrections to recurring payments, ones added by hand and the payments said to pay them                                                                                                                                             |
| `reports`               | Saved reports                                                                                                                                                                                                                       |
| `taxReportSettings`     | Tax-year start and the holding period that splits short- from long-term gains                                                                                                                                                       |
| `snapshots`             | What each account was worth at the end of each month                                                                                                                                                                                |

A field is `null` if you haven't used that feature. Some need more explaining:

### Notifications

`notifications` stores `{ preferences, attempts, status }`: what to send and when (quiet hours, per-kind overrides),
which alert went to which channel, and each channel's last delivery or error. Backups keep it too. The channels
themselves (their addresses, topics, tokens and signing secrets) are server settings and never appear in exports or
backups.

### Price feeds

`priceFeeds` stores `{ feeds: [{ symbol, currency, name, feed, checkedAt?, lastSuccess?, lastPrice?, error? }] }`. Each
`feed` has an HTTPS `url`, `format` (`json`, `csv` or `html`), `currency` and decimal-string `multiplier`; JSON uses
`pricePath` and optional `datePath` (dots and array indexes; a negative index counts from the end, so `prices[-1].nav`
is the last row), CSV uses `priceColumn` and `dateColumn`; HTML uses the CSS selectors `selector` and optional
`dateSelector`. `lastPrice` is `{ price, date, currency }`, with a decimal-string price and ISO calendar date. A link
that needs request headers, such as an API key, exports the headers' names only. Backups keep the feeds and the prices
typed in or read; daily price tables are rebuilt from them.

### Classifications

`classifications` stores `{ version: 1, classifications: [{ id, name, groups: [{ id, name, colour }] }], assignments }`.
Assignments map the same holding identity keys used by holding facts to `{ [classificationId]: groupId }`:
at most one group per holding per classification. No assignment means **Unassigned**, not another group.
Names have 1 to 80 characters; each workspace supports up to 20 classifications with 30 groups each.
Group colours are theme-aware chart tokens (`--chart-1` through `--chart-8`). Groups are flat within each
classification; nested classification trees are not supported. Conflicting assignments on identities merged by
corrected holding facts are reported as Unassigned until explicitly reassigned.

`classificationTargets` is an object (empty when no classifications exist). Each classification ID maps to
`{ dimension: classificationId, targets: { [groupId]: percentage } }`, or `null` when no targets were saved. The
reserved `unassigned` bucket can have a target too. `allocation: { targets }` is the default, asset-class dimension.
Targets are independent across dimensions; clear a classification's targets before removing a targeted group. Encrypted
backups retain and validate both records, including assignments. Breakdowns, reporting-currency conversions, ownership
shares, drift and buy/sell plans are recalculated, not stored; missing values keep totals and shares unknown rather than
assuming zero. Account value outside itemised holdings stays in Unassigned, never silently allocated to a named group.

### Loans

Debt accounts can include an optional `loan` object: `annualRate` (nominal percent), `termMonths` or `endDate`,
`startDate`, `originalPrincipal` (decimal string in the account currency), `frequency` (monthly by default), and
`linkedAssetId`. Partial terms are retained without guessing a schedule. Both full exports and encrypted backups
preserve these fields; schedules are derived, not stored, and never replace the recorded balance.

### Budgets

Budgets keep base decimal-string `limits` and `flexible` in their saved `currency`. Optional category settings live in
`rollovers[category]`, and the total-only setting in `flexibleRollover`: each stores `rollover` (boolean, absent means
false) and, when enabled, `rolloverFrom` (`YYYY-MM`). Backups keep the same record; the limits in effect and what
carries over are recalculated, not stored.
