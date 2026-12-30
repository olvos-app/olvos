# Sources

Check what your source can provide. Every source only reads: none can move money or trade. **Beta** sources are
built from the provider’s documentation and tested with sample data; reports from real accounts move them to stable.

## Brokers

| Source              | Status | Where                                 | Provides                                                                                     | Connect with                     |
| ------------------- | ------ | ------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------- |
| Added by hand       | Beta   | Global                                | holdings, closed trades                                                                      | you type it in, or import a list |
| Alpaca              | Beta   | United States, Global                 | balances, holdings, activity (trades, income, fees, transfers), value history                | keys you create                  |
| eToro               | Stable | Global                                | balances, holdings, closed trades, activity (trades, income, fees, transfers), value history | keys you create, or a file       |
| Interactive Brokers | Stable | Global                                | balances, holdings, closed trades, activity (trades, income, fees, transfers), value history | keys you create                  |
| Questrade           | Beta   | Canada                                | balances, holdings, activity (trades, income, fees, transfers), value history                | keys you create                  |
| Revolut (trading)   | Beta   | Europe, United Kingdom, United States | holdings, closed trades, activity (trades, income, fees, transfers)                          | a file you import                |
| tastytrade          | Beta   | United States                         | balances, holdings, activity (trades, income, fees, transfers), value history                | keys you create                  |
| Trading 212         | Beta   | Europe, United Kingdom                | balances, holdings, activity (trades, income, fees, transfers), value history                | keys you create                  |

## Banks

| Source                   | Status | Where  | Provides               | Connect with                                    |
| ------------------------ | ------ | ------ | ---------------------- | ----------------------------------------------- |
| Banks via Enable Banking | Stable | Europe | balances, transactions | sign in at the provider; renewed every 180 days |

## Banks and brokers through a service

| Source                | Status | Where                                         | Provides                                                                      | Connect with            |
| --------------------- | ------ | --------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------- |
| Banks via Basiq       | Beta   | Australia                                     | balances, transactions                                                        | sign in at the provider |
| Banks via Belvo       | Beta   | Latin America                                 | balances, transactions                                                        | sign in at the provider |
| Banks via Finverse    | Beta   | Asia                                          | balances, transactions                                                        | sign in at the provider |
| Banks via Mono        | Beta   | Africa                                        | balances, transactions                                                        | sign in at the provider |
| Banks via Plaid       | Beta   | United States, Canada, United Kingdom, Europe | balances, transactions                                                        | sign in at the provider |
| Banks via SimpleFIN   | Beta   | United States, Canada                         | balances, transactions                                                        | keys you create         |
| Brokers via SnapTrade | Beta   | United States, Canada                         | balances, holdings, activity (trades, income, fees, transfers), value history | sign in at the provider |

## Crypto

| Source                | Status | Where  | Provides                                                                      | Connect with     |
| --------------------- | ------ | ------ | ----------------------------------------------------------------------------- | ---------------- |
| Binance               | Beta   | Global | balances, holdings, activity (trades, income, fees, transfers), value history | keys you create  |
| Bitcoin wallet        | Beta   | Global | balances, holdings, value history                                             | a public address |
| Bitget                | Beta   | Global | balances, holdings, value history                                             | keys you create  |
| Bitstamp              | Beta   | Global | balances, holdings, value history                                             | keys you create  |
| Bybit                 | Beta   | Global | balances, holdings, activity (trades, income, fees, transfers), value history | keys you create  |
| Coinbase              | Beta   | Global | balances, holdings, activity (trades, income, fees, transfers), value history | keys you create  |
| Crypto.com Exchange   | Beta   | Global | balances, holdings, value history                                             | keys you create  |
| Ethereum & EVM wallet | Beta   | Global | balances, holdings, value history                                             | a public address |
| Gate                  | Beta   | Global | balances, holdings, value history                                             | keys you create  |
| Kraken                | Beta   | Global | balances, holdings, activity (trades, income, fees, transfers), value history | keys you create  |
| KuCoin                | Beta   | Global | balances, holdings, activity (trades, income, fees, transfers), value history | keys you create  |
| OKX                   | Beta   | Global | balances, holdings, activity (trades, income, fees, transfers), value history | keys you create  |
| Solana wallet         | Beta   | Global | balances, holdings, value history                                             | a public address |

---

For contributors: this page is written from the connectors themselves. `npm run sources` rewrites it.
