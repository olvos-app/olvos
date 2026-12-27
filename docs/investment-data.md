# Investment data

Where an investment figure comes from: how Olvos identifies holdings, stores the facts you add, rebuilds lots and checks
saved data against what providers reported. Lots and checks use only data already saved on your server, and nothing here
changes imported positions, trades or balances. Facts and fund contents you didn't add yourself are asked of the services
in [Outside services](outside-services.md), which you can turn off.

## Holding facts

Open **Investments → Facts and overlap** (combined, or on one source's page), or open any holding and choose **Edit
holding facts**. Facts are stored locally and included in complete encrypted backups and the full JSON export.

### Identity and classification

You can correct a name, ISIN or asset class and add sector and issuer country. Facts have an as-of date and a
reference (for example an issuer factsheet). They override display metadata without changing imported positions,
quantities, trades, account amounts or reconciliation evidence. **Use source** beside a field takes the
source's value back. Saving offers Undo; a revision check prevents an old editor from replacing a newer edit.

A corrected ISIN can combine rows across sources when the security class agrees. Derivative contracts remain
source-scoped. The original identity keys are kept, so resetting the correction restores source matching. Merged
holdings use the most recently dated facts for that security. Countries mean issuer domicile, not revenue geography.
Missing facts remain Unknown. A fund's domicile is not a substitute for the countries of its underlying holdings.

### Fund holdings and overlap

Under **Fund holdings & costs**, enter constituents or import an issuer CSV into a draft. A name and a weight are
required; ISIN, sector and country are optional. Common issuer headings (such as `Name`, `Holding`, `Security Name`,
`Weight (%)`, `% of Net Assets`, `Market Value Weight`, `Location`) are recognised, lines above the heading are skipped,
and any column can be chosen by hand in the review. Countries can be two-letter codes or names; a name that isn't
recognised stays Unknown and is listed. Comma and semicolon delimiters are supported, with quoted names.

Files can be up to 10 MB. A fund keeps up to 5,000 holdings: a larger file can keep its largest 5,000 by weight, and
the rest stays Unknown. Weights must be positive, unique per ISIN or name, and total at most 100%; places beyond four
are cut. In the list, the sector or country of every holding shown can be set at once, and undone before saving.

Without constituents of your own, a fund's holdings come from its issuer (iShares, Amundi, SPDR) or, for a fund on a
swap or run by another issuer, from another fund on the same index, read with its countries at most monthly. Each
pair of funds shows how much of each is the same holdings: the smaller weight of every security both hold, summed.
Contents you saved stand before the issuer's. A fund held without an ISIN is found at iShares or SPDR by its ticker
when its name names that issuer; a holding added by hand takes its ISIN from the asset list it was picked from. A
fund earning the overnight rate, or a money market fund, is read as cash: no sector, country or holdings to find.

Constituents decompose the fund's value; they are never added to net worth. Matching ISINs identify exposure shared by
different funds, or by a fund and a direct holding. Missing ISINs or constituents are not proof of no overlap. Facts
from different dates are shown with their references; they are not a live holdings feed.

### Costs and announced payments

A saved annual fund charge gives an annualised estimate on the owned value. Known zero rates are distinct from missing
rates. These charges are already inside fund prices and are not subtracted again from values or returns. The ten-year
illustration assumes unchanged allocations, 0% gross return and unchanged rates: a scenario, not a forecast. Dealing
fees and tax are separate.

Announced dividends need an ex-dividend date, payment date, native currency and gross amount per share. The calendar
uses today's long-position quantity and ownership share, rounding once to the currency's precision. Only future
ex-dates produce an estimate; past ex-dates have unknown eligibility, even if the payment is still due. Shorts,
derivatives and unsupported quantities get no invented income. Announcements are separate from received income and
from the twelve-month estimate based on past payments.

## Known imported positions

Statement-valued accounts get a separate **Known imported positions** chart under Facts and overlap. It replays known
share-quantity activity using saved closing prices in the account currency, and also covers holdings since sold. It
does not fetch prices when the page loads.

This is partial history of known lots, assuming no unreported opening positions. It excludes cash and earlier
holdings, and never replaces total wealth or drives returns. Simple splits replay on their source dates once they
match the provider's saved ratio within three days. Split-adjusted provider closes become raw-equivalent closes using
every later split through the date they were fetched. Missing prices (including gaps over seven days), unmatched
sales, unsupported actions and discrepancies stay unknown. A complete reconstruction would need independently
established opening positions, cash and transaction coverage.

## Lot ledger

Holding details → **Lots** shows each source account separately. The account editor chooses FIFO (default), LIFO,
HIFO or average cost. The setting is only for this explanatory ledger: it is not a tax election and does not replace
broker-reported investments, gains, net worth or returns.

- FIFO consumes the oldest buy first; LIFO the newest. HIFO consumes the highest fee-inclusive cost per unit first,
  comparing exact ratios; ties keep the saved order.
- Average cost pools the remaining cost, re-averages after each buy and removes proportional pooled cost on each sale.
  Origin lots and their holding periods stay visible. A disposal's days are the quantity-weighted mean, rounded down,
  not a jurisdiction's tax holding period.
- Prices and quantities accept at most 12 decimals, parsed without floating point. Trade principal rounds half up
  once to minor units; buy fees add cost and sell fees reduce proceeds. Omitted fees mean zero; explicitly unknown fees
  are withheld.
- An oversale, unsupported corporate action, mixed account currency, invalid quantity, unreadable price, fee or date,
  or a short, leveraged or copied trade makes that whole symbol unknown, including earlier disposals. Prices are not
  inferred from cash amounts.
- **Complete saved trades** means only that the saved events reconcile: unreported opening positions or actions
  cannot be detected, and the page says so. Broker figures are compared only where saved quantities match.
  Differences are ledger minus broker, in native currency.

The ledger is rebuilt from immutable history records each time; it is never a second stored source of truth. The
chosen method travels with the account in exports and complete backups.

### Corporate actions

Reported corporate actions apply on their effective date, without changing broker figures, tax treatment or the stored
source records. The holding's Lots section lists them.

- **Splits:** the ratio comes from the reported quantities or an explicit `numerator`/`denominator`. Each open lot's
  quantity scales; its total cost and acquisition date stay the same. A quantity not exactly representable at 12
  decimals is unknown, never silently rounded.
- **Cash in lieu:** a disposal after the split at the reported cash proceeds, using the chosen matching method.
- **Dividend reinvestment:** a dividend with a received quantity and price creates a buy lot, and the dividend
  remains income. A matching buy on the same date, currency, quantity and price is used once; otherwise an explicit
  trade reference is required. Missing or ambiguous links stay unknown.
- **Spin-offs and dividends in kind:** a received lot needs the reported cost basis, including an explicit zero.
  Omitted basis is unknown for that symbol only; no percentage split from the parent is invented.
- **Mergers paid in shares, and changes of symbol or ISIN:** the lots move to the new listing with their cost and
  acquisition dates; quantities scale by the two reported quantities, and the new listing's quantity must match
  exactly. No sale is recorded, which is how a tax-free reorganisation is treated; where your country taxes such an
  exchange, the tax report won't show it. A later sale matches the original dates.
- **Mergers paid in cash:** a sale of the whole position at the reported proceeds.
- **Mergers paying both cash and shares:** the lots move to the new listing as for shares alone, and the cash is
  named with the exchange. How the cost splits between the cash and the new shares depends on your country, so it is
  left open: the tax report names the cash in its year and lists a later sale of those lots without counting it in
  the totals, and the holding says part of its cost may belong to the merger's cash payment.
- Other actions stay unknown with a reason.

### Short sales

A short sale counts only where the broker says whether each trade opened or closed the position. What the sale brought
in (less fees) is its basis; buying back is the cost, and the gain is the difference, matched oldest sale first (newest
under LIFO, pooled under average; highest cost has no meaning for a short sale, so it stays unknown). In the tax report
each short sale keeps its own proceeds, converted at the short sale's date, and the buy-back cost at its own. Countries
treat short sales differently, so the report marks the gain as a short sale and puts it in neither holding period; it
still counts in gains, losses and net. A short lot shows a negative quantity and what it brought in as a negative cost.
Long and short in the same listing at once, a corporate action while short, and short positions from brokers that don't
say open or close (leveraged positions among them) stay unknown.

### Options and bonds

An option counts in contracts: each at its quoted price times the contract's multiplier, so a hundred-share call
bought at 1.50 costs 150 a contract, plus fees. A bond counts in face value, its price quoted per hundred. Both are
checked against the proceeds the broker reports, to the cent; a contract that doesn't match stays unknown rather
than being read the wrong way. Writing an option is a short sale (above).

An option that expires is closed at nothing: a bought one loses what it cost, a written one keeps what it brought in. An
exercise or assignment also closes the option at nothing, and the shares are bought or sold at the strike as their own
trade. Some countries add an exercised option's cost to the shares' cost instead (or take a written option's premium off
it), so the tax report lists an exercised or assigned option but leaves it out of the totals, which then say they are
incomplete; each row says whether the option expired, was exercised or was assigned. A bond repaid at maturity is a sale
of its face value at what was paid out. Coupons are interest income; accrued interest paid on a purchase keeps the
broker's own label. Futures and other contracts stay unknown.

What each broker reports:

- **IBKR Flex:** splits (`FS`, `RS`) need matching old and new quantity legs, or a single change proven by the earlier
  trade history; any stated ratio must agree. Spin-offs and stock dividends (`SO`, `SD`) need an explicit cost basis.
  Mergers and issue changes (`TC`, `IC`) need both legs under one `actionID` in one currency (any cash they report is
  carried with the exchange), or a single old leg with cash proceeds. Other codes stay unknown unless the row reports
  cash in lieu with a disposed quantity. Reinvestment trades (`R`) pair with a dividend only through a trade reference
  or an exact unique match. Each execution's open or close indicator (`O`, `C`) marks a short sale and its buy-back.
  Options (`OPT`) need a multiplier; their codes `Ep`, `Ex` and `A` mark an expiry, exercise and assignment. Bonds
  (`BOND`) are repaid at maturity by `BM` (or `TM` for a bill). A share or bond delisted worthless (`DW`) is a disposal
  at nothing, when nothing was paid.
- **tastytrade:** the actions "Buy to Open", "Sell to Close", "Sell to Open" and "Buy to Close" mark a short sale
  and its buy-back. An equity option is its own listing, priced per contract from its gross value over the contracts
  traded, so no multiplier is assumed. Expiries, assignments and exercises carry no documented price yet, so an option
  that ends that way stays unknown (on the option, never on the share). Futures and other contracts stay unknown.
- **Revolut:** explicit trade prices, split adjustments, and labelled reinvestment and cash-in-lieu rows.
- **eToro:** statements and the API carry no verified ratios or cost allocations, so action rows stay unknown. An
  action without a symbol withholds the ledger rather than guessing the instrument from its description.

A row imported again adds what was missing and never takes away what is saved; a changed ratio or basis is reported
as a conflict. A row saved as unknown is read again on the next import, once Olvos can read it.

## Saved evidence and reconciliation

### Data health

**Settings → Data health** (listed when Settings → Appearance → Detail is Advanced) gathers, in one list: source
warnings and dated values, missing or stale daily prices, holdings valued at cost, missing exchange rates, possible
transfers, uncategorised payments, reconciliation differences, booked coverage gaps and unknown lots. Each issue has an
area, a severity, a count-based explanation, up to ten named examples and one action. No amounts are returned.

The review never calls a provider, refreshes exchange rates or changes saved records. A missing connection is unknown,
not healthy. To stay fast, matching is skipped above 2,000 payments, and reconciliation and lots above 50 accounts or
10,000 evidence records; skipped or failed checks show as **Not checked**, never as healthy.

### Check saved data

**Sources → Check saved data** reads local records only. Each check names what it compares; agreement is not a
financial audit.

- **Snapshot:** the saved account amount against the original import, with the same account, currency and timestamp.
- **Holdings:** explicitly scoped positions on the valuation day plus independently reported cash. Long, unleveraged
  positions use invested amount plus reported open gain or loss. Missing cash is unknown. A connection holding several
  accounts counts only when the report identifies this account.
- **Cash bridge:** closing booked balance = previous closing booked balance + the original signed booked movements in
  between. Repayments and transfers count; pending items do not. Available and intraday balances cannot stand in for
  dated closing booked balances.

### What is retained

API transactions are archived by provider account and external ID, separately from editable spending records.
Changing a category, type, split or note, or deleting a spending record, does not change that archive. A later
response with a conflicting date, amount or currency is not silently substituted; its coverage becomes partial. The
transaction details panel shows the original signed evidence.

File imports keep the interpreted signed movement, the original parsed amount and whether you reversed the
statement's direction. They never claim complete coverage from the first and last dates: a CSV cannot prove that an
empty day had no transactions. No file names or raw statements are archived.

Enable Banking records the request bounds, booking-date basis, completed pagination and pending counts. Page limits,
unreadable rows and failed reads produce partial or missing coverage. Only explicit booked rows with booking dates
establish complete booked coverage, and dated closing booked balances are kept even when another balance is displayed.
This records what the API returned; it does not prove that the bank exposed all history.

A coverage observation includes a digest of the exact booked rows, verified against the archive. Adjacent complete
windows join; missing days remain gaps. A newer partial observation invalidates overlapping older proofs until intact
evidence returns. Complete encrypted backups keep both the archive and the coverage observations.

### Instruments and listings

An ISIN and asset class identify a security. Exchange, ticker and **quote** currency identify a listing; the account's
reporting currency is not a quote currency. Known exchange aliases are normalised. One security can have several
listings, shown in its holding details. Ticker-only identities stay scoped to their source account, so unrelated
securities in different sources are not merged, and derivatives never inherit an underlying security's ISIN.

### Limits

Older records are not rewritten to invent missing evidence. A cash bridge needs at least two comparable booked
balances. Broker dividend and deposit activity is not a complete cash ledger, because it can omit trade principal.
Currencies without a reference rate (COP, GHS, KES, NGN and VND) work with a manual exchange rate, which later syncs
keep; otherwise conversion stays unknown.
