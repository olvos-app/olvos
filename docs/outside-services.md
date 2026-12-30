# Outside services

Every service Olvos can contact, when it does, what it sends and how to turn it off, for anyone who wants to know where
their data goes. There is no telemetry: Olvos never contacts its authors. How data is protected on your own server is in
the [security model](security-model.md).

Two switches cover most of it. **Market prices** (`OLVOS_PRICES=off` or Settings → Display) stops the price, fund and
listing services below, and **Logos** (`OLVOS_LOGOS=off` or Settings → Display) stops the logo services. **Settings →
Market data** turns single providers off.

## Services

### Frankfurter (ECB reference rates)

- **When:** Daily, and for past days your history needs. It can't be turned off
- **What is sent:** Nothing about you

### The providers you connect

For example a broker or an open-banking aggregator.

- **When:** When you sync, and on the automatic schedule (Settings → Data & backups)
- **What is sent:** Your credentials for that provider, and what to read

### Crypto prices and chains

Exchange tickers, mempool.space, Etherscan, CoinGecko, Jupiter and Solana RPC.

- **When:** Only for crypto sources you add, when they sync
- **What is sent:** Asset symbols; for wallets, the public addresses you entered

### Logo services

- **Securities:** Financial Modeling Prep and Parqet. **Coins:** CoinCap.
- **Banks, brokers and other sources:** DuckDuckGo, Enable Banking and the providers' own sites.
- **News publishers:** the publisher's own site or DuckDuckGo, for the icon beside a headline that links to that site.
- **Investors you copy:** their public profile picture, at the address your broker gave for it (eToro's image host).
- **Headline pictures:** the price service's own image host (`s.yimg.com`), when a headline is shown. They are held in
  memory for a while and never saved.

For all of them:

- **When:** Once per symbol or provider, by this server, then cached
- **What is sent:** The ticker, coin or provider domain looked up; never amounts. Off with `OLVOS_LOGOS=off` or Settings
  → Display

### Yahoo Finance

Market prices, asset search and fund names.

- **When:**
  - Twice a day at most: current prices and daily history of holdings from statements or added by hand, of each index or
    ticker you have compared performance with, and of listings you sold (once the trade journal has been opened, to show
    what their price did afterwards).
  - When you search Markets or open a chart or a listing there, and when you open Markets, for today's prices.
  - For a listing's signals: its daily closes, cached for an hour, for up to eight listings you hold or watch when you
    open Markets. While the Signals alert is on, also every six hours for up to twenty of them.
  - At most monthly: the full name of each held ISIN, and the facts of a holding you haven't described.
- **What is sent:** The ticker symbols and ISINs held, watched or sold, the benchmarks you compare with, and the words
  you search for; never quantities or amounts. Off with `OLVOS_PRICES=off`, Settings → Display or its switch in Settings
  → Market data. [The exact requests](#yahoo-finance-requests) are below.

### US Treasury

`home.treasury.gov` (daily par yield curve) and TreasuryDirect (`treasurydirect.gov`, a security's coupon and maturity).

- **When:** Only for holdings of US Treasury bills, notes and bonds in dollars (by CUSIP or ISIN): the curve twice a day
  at most, each security's terms at most monthly
- **What is sent:** The CUSIP of each Treasury held; never quantities or amounts. Off with the same switches as market
  prices

### Past markets

`shillerdata.com` (Robert Shiller's public US market data) and the file host it links to (`img1.wsimg.com`).

- **When:** Only when Retirement's past-markets card is shown: the page and its data file, at most every six months (a
  failed try waits a day); the yearly returns read from it are kept on this server
- **What is sent:** Nothing about you: a plain download of a public file. Off with the same switches as market prices

### Your AI provider

The one you set up for the assistant (Anthropic, OpenAI, Google AI, OpenRouter, Groq, or your own Ollama or
OpenAI-compatible server).

- **When:** For a question you ask it, and to list its models when its settings or the assistant open (at most once in
  ten minutes; that sends only the key)
- **What is sent:** Your question, earlier messages in that conversation (other providers' answers too), and what the
  read-only tools return for it: balances, holdings, transactions, budgets, goals, and the cash flow, forecasts,
  returns and costs worked out from them, with real amounts. It is also told the currency you read in. A question
  asked beside a page also names that page and the account, holding or listing open on it, never amounts; it is shown
  above the question box, where you can take it off first.
- **How to stop:** Nothing is sent until you set a provider up. Remove its key or the provider to stop. The key is
  sealed with this server's key and never shown again.
- **What Anthropic keeps:** Claude Opus 5.6 and the Fable 5 models require Anthropic to keep conversations for 30 days;
  its other models keep none by default, so Olvos uses one of those unless you choose otherwise.

The assistant can't change data or move money: a rule or goal it suggests is saved only when you apply it.

Three more uses are off until you switch each one on:

**Headline tone** (Settings → Market data → Your AI assistant). It is sent the headlines about a listing that came
without a sentiment score, with the ticker symbol and nothing else, once per headline: when you open a listing's page,
and in the background while the News tone alert is on.

**Sort spending with my AI provider** (Settings → AI assistant).

- It is sent the shortened names of merchants you paid that have no category yet, after a sync or when you press **Sort
  for me**, in at most twelve runs a day. A name is its first words in lower case, without any word that holds a digit
  (card numbers, references, dates, amounts).
- Never sent: amounts, dates, accounts, balances, money coming in, hidden accounts, accounts assigned to people in a
  household, or anything from the sample workspace.
- Payments your bank marks as transfers to a named party, and instant transfers between people, are left out. **A source
  that doesn't mark them** (a statement file, some banks) can still have a payment to a person among its lines. The
  first words of that line, a person's name or the start of a payment note, are then sent like a merchant's. Leave this
  off if that matters to you.
- Its answers only fill in transactions that had no category, and can be forgotten in one press.

**Read receipts** (Cash flow → Add a payment, for each person). A receipt photo you choose is sent to read the shop, day
and total, at most forty a day. Your browser makes the photo smaller and redraws it first, so its embedded details
(place, camera, time) are not sent. Olvos never writes it to disk or logs it, and what comes back only fills in the form
for you to check.

Sorting and receipts stay on only for the provider, address and model in use when you switched them on. Changing any of
these, or restoring a backup, turns them off.

### Market data providers with your key

The ones you add in Settings → Market data: Twelve Data, Alpha Vantage, Finnhub, MarketData.app, Marketaux and
Metals.dev.

- **When:** Only after you save a key:
  - Prices: in the order you set, when the providers above can't price a holding; twice a day at most per holding.
  - Facts (Alpha Vantage): at most monthly per held instrument without saved facts and a few times a day in all, for a
    company's sector and country, a fund's charge and sector split, and announced dividends.
  - Headlines (Marketaux, Finnhub): when you open a listing's page, and for up to six listings you hold or watch when
    you open Markets. Only while the News tone alert is on, also every six hours for up to fifteen of them. At most
    every two hours per listing.
- **What is sent:** The ticker symbols and your key for that provider, in a header where the provider allows it; never
  quantities or amounts. The key is sealed with this server's key and never shown again. Off with `OLVOS_PRICES=off`,
  the provider's switch, or by removing the key.

### Wikidata

`query.wikidata.org`, open data under CC0.

- **When:** At most monthly per held share without saved facts, when Yahoo doesn't give its country
- **What is sent:** The holding's ISIN; nothing else. Off with `OLVOS_PRICES=off` or its switch in Settings → Market
  data

### Fund issuers

`www.ishares.com`, `www.amundietf.de` and `www.ssga.com`.

- **When:** At most monthly per held fund without saved facts, for its countries, sectors and holdings. Which issuer
  runs a fund is remembered, and a fund none of them knows isn't asked about again for a month
- **What is sent:** The fund's ISIN; nothing else about you. Off with `OLVOS_PRICES=off` or its switch in Settings →
  Market data. In detail:
  - iShares answers with its own number for the fund, which is then sent to read it. SPDR's public list of funds is
    downloaded, and the fund is found in it here.
  - A fund held without an ISIN, whose name names iShares or SPDR: its ticker instead, to that issuer alone.
  - A fund none of them runs, or one that follows its index with a swap: the name of its index is searched for at
    iShares, to read another fund on the same index. That is at most six words of the fund's name, from the index
    maker's name on, and only when nothing but the issuer's and share class's words stand before them.

### Nasdaq Trader and Deutsche Börse

Public lists of listed assets.

- **When:** A minute after start, then weekly: plain downloads of the public lists of everything traded, for the asset
  search
- **What is sent:** Nothing about you. Off with the price setting

### Coinbase Exchange

The public live ticker.

- **When:** Only while a coin is open on Markets: one connection for every open page, closed when the last one leaves
- **What is sent:** The coin pair being viewed (e.g. BTC-EUR); nothing about you. Off with the price setting

### api.ipify.org

- **When:** Only for open-banking syncs you start, to tell the bank you are present
- **What is sent:** Your public IP (as seen by any website)

### GitHub

`api.github.com`, for the project's latest release.

- **When:** Only with `OLVOS_UPDATE_CHECK=on`: at most once a day, when Settings is opened
- **What is sent:** The request itself: no version, identifier or data. Off by default

### Price links you add

A holding added by hand can take its price from a web address you enter under **Price from a link**.

- **When:** At most once a day per saved link (a failed check counts), and when you press **Test** or **Check now**
- **What is sent:** The request for that address, and up to five headers you add, such as an API key; no cookies,
  quantities or account data. The destination sees the address and your server's network address. Off with the price
  switch, or **Stop using link** for one holding; prices already saved stay

Header values are sealed with this server's key, sent only to that link, never shown again and left out of exports
(backups keep them sealed). The address itself is saved in backups and in the **unencrypted** full export, so don't use
one that contains a token or personal details. Check that a site's terms allow it. Only public HTTPS addresses are
reached, redirects are refused, and a read stops after ten seconds or 512 KB.

### Alert channels you set up

ntfy, a webhook, a mail server or a Signal bridge.

- **When:** Only with a channel in the server's environment **and** delivery turned on in Settings → Alerts, when an
  alert is due. A [beneficiary's](beneficiaries.md) waiting period is announced on every channel even when alerts are
  off
- **What is sent:** A generic title and a link back, without names or amounts unless you turn on **Include amounts in
  notifications**. See [alert delivery](self-hosting.md#alert-delivery-optional)

A [Signal bridge](self-hosting.md#asking-from-signal-optional) with **Ask from Signal** on also gets the assistant's
answers, amounts included.

### Your identity provider

- **When:** Only with `OLVOS_OIDC_ISSUER` set: when someone signs in with it
- **What is sent:** Requests for its public configuration and keys, and the sign-in exchange (client credentials,
  authorization code, return address and PKCE verifier). No financial data

## From your browser, not the server

**Voice.** In a browser, asking the assistant or searching by voice uses the browser's own speech recognition, and the
browser decides where speech becomes text: Chrome and Edge send the audio to Google's or Microsoft's servers, and Safari
can do it on the device. Olvos asks first with a notice, never records or keeps audio, and sends on only the resulting
words, as a typed question. The [phone app](phone-app.md) doesn't offer it. Reading answers aloud uses the device's own
voice.

**Links.** Opening a headline or a company's website visits that site in a new tab, without telling it where you came
from.

**AI clients and scripts** you connect over [MCP](self-hosting.md#connect-an-ai-client-optional-mcp) or the
[REST API](api.md) ask Olvos, not the other way round, and may pass on what they read.

## Yahoo Finance requests

The first two go to `query1.finance.yahoo.com`, the others to `query2.finance.yahoo.com`. Each names only listing
symbols (a search, the words you type), and the price switch stops them all.

| Request                               | For                                                                                                                                  | Kept                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `/v8/finance/chart`                   | Prices, charts and daily history                                                                                                     | An hour; five minutes for 1D and 5D |
| `/v7/finance/spark`                   | Today's prices on Markets, for the fixed list of indices, coins, commodities and currencies, the watchlist and the listings you hold | Five minutes                        |
| `/v10/finance/quoteSummary`           | Public facts about a listing or fund, and the result and dividend dates of what you hold                                             | A day                               |
| `/v1/finance/search`                  | Asset search, and a listing's headlines                                                                                              | Seven days; headlines 30 minutes    |
| `/ws/fundamentals-timeseries`         | Reported revenue, net income and free cash flow                                                                                      | A day                               |
| `/v6/finance/recommendationsbysymbol` | Related listings                                                                                                                     | Seven days                          |

If Yahoo asks for a public session, `fc.yahoo.com` supplies a cookie and `query1.finance.yahoo.com/v1/test/getcrumb` its
code. Both stay in memory for at most an hour and never reach the database, logs, backups or your browser.

Facts you enter yourself and fund files you import are read on your server. Their references are shown as text and never
fetched.
