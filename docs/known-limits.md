# Known limits

What Olvos can't do or can't know, for anyone deciding whether to rely on a figure. Where something is unknown, the app
says so rather than guessing.

## Funds and allocation

- **Regions.** A fund's regions are known only as far as its ten largest holdings, each one's own country at its weight.
  For a broad fund that is often a third of it or less, and the rest shows as not broken down. A company's country is
  where its head office is, which an index provider may count differently.
- **Currencies.** A share counts by its home market's currency (from its country, for the common markets), not by where
  it trades or what it earns in. A fund counts by the currencies of its holdings when its issuer lists them.
- **Overlap.** Known only for funds whose holdings are known: from the issuer (iShares, Amundi, SPDR), or from another
  fund on the same index. A fund whose name names no index Olvos knows stays unchecked and is counted as such. A fund
  with no ISIN is found by ticker at iShares and SPDR only.
- **Matching.** Securities are matched by ISIN, so one company listed under two ISINs counts as two. Overnight-rate and
  money market funds are read as cash, from their names.

## Prices and value

- **Market prices** come from an unofficial public service, unless you add a provider in Settings → Market data. They
  value only holdings whose source sends no price. They are looked up by ticker in the holding's currency, so a ticker
  shared by two companies on one exchange group could match the wrong one. A holding without a price counts at cost.
- **US Treasuries** held in dollars are priced from the official par yield curve: an estimate, not a trade. The quantity
  unit ($1, $100 or $1,000 of face value) is told by what was paid, so a holding with no cost stays unpriced. So do
  inflation-protected and floating-rate Treasuries, and Treasuries in accounts of another currency.
- **Compared tickers.** A ticker you have compared performance with keeps its daily prices refreshed, even after you
  switch to another.
- **Assets valued by hand** step between the values you record, with nothing estimated in between.
- **Currencies** are limited to those with daily reference rates, plus those you give a manual exchange rate.
- **An overdraft** counts as a debt only on accounts from a connected bank. On an imported statement, an overdrawn closing
  balance is unknown; on an account kept by hand, add the overdraft as a debt.

## History

- **Imported positions** have partial history: known lots only, assuming no unreported opening positions, without cash.
  Missing prices, unmatched sales and unsupported corporate actions leave gaps. See
  [investment data](investment-data.md#known-imported-positions).
- **A long bank history** read through Enable Banking is finished by the next syncs, and the sync says so until it is.
  More than 400 pages for a few days can't be finished: the sync says so, and a statement file fills them in. Basiq,
  Belvo, Finverse, Mono and Plaid don't go on where they stopped: a sync that reaches their limit says some transactions
  may be missing.
- **A long broker history** is read in parts, and the sync says so until it is whole. Questrade gives no opening day, so
  each sync reads about three years further back until 1999, the year it was founded. SnapTrade can't get past a single
  day with more than about 2,000 transactions.
- **A holding whose currency or price the broker doesn't give** has no value until a later sync tells it. One without a
  purchase cost shows what it is worth, with what was invested and its gain unknown.
- **The day an account closed** follows the date where it is read: the browser's for what the app shows, the server's
  for alerts and the assistant. Near midnight the two can differ for a few hours.

## Lots and the tax report

- **Lots** cover shares, short sales, options and bonds where the broker reports enough: Interactive Brokers, and short
  sales and options at tastytrade. tastytrade option expiries and assignments, futures and other contracts stay unknown.
  Accrued interest paid when buying a bond keeps the broker's label (a fee).
- **Exercised and assigned options** are listed in the tax report but left out of its totals, and **short sales** count
  in gains, losses and net but in neither holding period: countries treat both differently.
  [How they are matched](investment-data.md#options-and-bonds).
- **Accounts kept by hand** count with what was entered. Nothing can check that every buy, sale and payment was, so the
  report names them beside the totals and in the CSV.
- **Hidden and archived accounts** still count in tax reports, contribution limits and monthly-plan lines linked to
  them: setting an account aside doesn't change what you owe or have paid in. Dividends, fees and gains across all
  accounts include a closed account up to the day it closed; combined returns and risk use only accounts still open at
  the end of the period.
- **Moves between accounts in returns.** Money leaving one account and arriving in another between the same two valued
  days counts as a move between them when the amounts are within 1% of each other. An unrelated withdrawal and deposit
  that match so closely cancel out.

## Exchange rates and rounding

- **Which day's rate.** Transactions, net worth history and reports use the rate of their day. Current balances,
  budgets, forecasts and investment returns use today's. In "what changed", a dividend, fee or deposit in another
  currency than its account's uses the rate of its day, or today's when that day's isn't saved.
- **No rate at all.** A payment no rate converts makes its month unknown, and averages use the other months. The cash
  forecast and runway leave an account in such a currency out whole and name it. Reports and budgets leave such payments
  out with a count, and net worth by month leaves the account out. In "what changed" it is named under the breakdown and
  stays in market movement.
- **Realised results** are converted close by close, from each close's own currency.
- **The same income can show different totals** in Key numbers and on the dividends card. Key numbers also counts
  interest and staking, and takes a payment in another currency than its account's at its day's rate, where the card
  uses today's. The explained change starts at an account's first saved value. A closed account's flows stop the day
  before it closed, everywhere.
- **Rounding.** An account owned in part is rounded once at its share, or per payment on the dividends card: half a cent
  at most. The rows of "what changed" can differ from the change itself by a cent.
- **Card repayments.** Days and amounts are learned from whole payments, also on a card owned in part.

## Imports and connectors

- **A card in credit through Enable Banking.** Banks sign a card's balance in different ways, so money the bank owes you
  on a card can show as owed by you.
- **Beta connectors** have not yet been verified with a real account. Some importers, the Revolut statements and the
  generic file imports among them, are verified with synthetic files only.
- **File types.** Spreadsheets must be saved as CSV first, except the eToro account statement, which is read as
  Excel (`.xlsx`). PDF statements aren't read. From Actual and YNAB only
  transactions come over, not budgets and categories.
- **Which account.** A first statement can bring its own account: the app reads what the file says and offers to add it.
  Later files go into an account you choose.
- **Amounts** are read only when they are digits, with separators where thousands go, and at most a sign, brackets, a
  debit or credit word or a currency around them. Anything else ("1O0", "1..23", "10 k", scientific notation) is listed
  as unreadable and skipped.
- **Encodings.** A file that isn't UTF-8 is read as Western European, Greek or Cyrillic, whichever it looks like. Other
  older encodings, such as Polish, Czech, Hungarian or Turkish ones, show some letters wrong: save the file as UTF-8
  first.
- **Duplicates.** An imported payment counts as one already held when the account, direction and amount match within
  three days. Equal amounts close together can match the wrong row; the import preview lets you keep them.
- **Changed names.** Recurring payments and merchant groups rely on similar descriptions, so a merchant that changes its
  billing name appears as a new one.
- **The spending map** shows only payments a source placed: card payments from Plaid and Basiq, and those whose merchant
  address a bank sends through Enable Banking (often the registered address, not the shop's).
- **Revolut savings vaults** aren't available through open banking or the trading statement.
- **Bank lines without a name** are looked up one by one only in a sync you start, at most twenty per account each time,
  stopping at the first refusal, and only where the bank offers a transaction's details. Many banks have nothing more to
  give: such lines can take one category for the account instead.
- **Sorting by your AI provider** asks about a merchant by its first two or three words. Merchants that share those
  words get one answer; a single shared first word is never asked about. When a bank adds a new prefix to its lines,
  learned merchants can stop matching and are asked about again. What is sent, a person's name at times, is under
  [outside services](outside-services.md#your-ai-provider).

## Markets

- **Headline pictures** show when the price service gives one. Otherwise a headline shows its publisher's icon, if it
  links to the publisher's own site, or the publisher's initials.
- **Candles**, and indicators that need each bar's high and low, are offered only for a history that has them; a history
  of closes is a line. An indicator's periods can be changed, its colours and other settings can't. A compared listing
  is drawn from the first bar the two share, with a gap where it didn't trade.
- **Drawings.** A listing keeps up to 60. When two tabs together draw more, the later tab says that its newest are not
  saved, keeps them while the page is open, and saves them once others are removed. Reloading or closing that page first
  loses them.

## Planning

- **Retirement** uses one assumed return and no tax. Locked money can have its own return, but it still rises and falls
  with the same market years in the stress test, as if it held similar investments.
- **Plan lines that follow a copied trader** are checked from money put into that copy. eToro reports only each copy's
  totals, so Olvos keeps the last one read each day.
  - A month counts only what grew between two reads inside it, and only when its first read matches the one from the day
    before. If the total grew between those two, the money could belong to either month, and the month stays unknown.
    The last read used is on a day no buy is due.
  - Months before the first read need an account statement.
  - A copy whose total falls, restarts or changes currency, and two copies of the same trader at once, stay unknown. A
    drop and a rise between two daily reads can't be seen.
- **The plan review's deposits** come only from dated deposit rows. For a month they don't cover, it says why and what
  would help: a connection that never dates deposits (eToro) names its account statement, a file-only source asks for a
  statement of that month. Purchases, copy money and changes in value are never read as deposits.

## Beneficiaries

- A beneficiary's summary is what Olvos holds when it is read; it can't help if the server is off or unreachable.
  Notices about a member's beneficiaries go to the household's channels, which the admin set up.

## Households

- A member can use 200 questions to the assistant, 60 news reads and 100 price reads a day from services that need a key.
  After that they see what is saved. The admin has no such limit.
- History saved before version 0.1.7 doesn't say whose source read it. If a member connects that account again, Olvos asks
  for the admin to connect it and share it, since it may be someone else's.
- Prices, charts, facts and news about listings are kept once for the whole server. Someone in the household can tell from
  how recent an answer is, or from what search finds at once, that a listing was looked up before, never by whom or why.
- On a network it can't trust, use the phone app with an `https://` address: over `http://` the session can be read.
- Behind Render or Railway the sign-in limit may count visitors together, so a flood of wrong passwords can keep
  everyone from signing in for a while. Who is signed in already is not affected.

## Deployment

- **Offline,** the installed app opens and keeps what was on screen, but shows no figures it hadn't loaded and saves
  nothing until it reconnects.
- **One workspace per installation.** A household shares it, each person with their own sign-in. Two separate households
  need two installations.
