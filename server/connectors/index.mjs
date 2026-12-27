// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Connector registry: `npm run new-connector -- <id>` scaffolds a connector and adds its import and list entry.
// Only first-party code listed here runs; nothing user-supplied is executed.
import alpaca from './alpaca/index.mjs';
import basiq from './basiq/index.mjs';
import belvo from './belvo/index.mjs';
import binance from './binance/index.mjs';
import bitcoin from './bitcoin/index.mjs';
import bitget from './bitget/index.mjs';
import bitstamp from './bitstamp/index.mjs';
import bybit from './bybit/index.mjs';
import coinbase from './coinbase/index.mjs';
import cryptocom from './cryptocom/index.mjs';
import enablebanking from './enablebanking/index.mjs';
import etoro from './etoro/index.mjs';
import evm from './evm/index.mjs';
import finverse from './finverse/index.mjs';
import gate from './gate/index.mjs';
import ibkr from './ibkr/index.mjs';
import kraken from './kraken/index.mjs';
import kucoin from './kucoin/index.mjs';
import manual from './manual/index.mjs';
import mono from './mono/index.mjs';
import okx from './okx/index.mjs';
import plaid from './plaid/index.mjs';
import questrade from './questrade/index.mjs';
import revolut from './revolut/index.mjs';
import simplefin from './simplefin/index.mjs';
import snaptrade from './snaptrade/index.mjs';
import solana from './solana/index.mjs';
import tastytrade from './tastytrade/index.mjs';
import trading212 from './trading212/index.mjs';

const all = [
  // Brokers
  ibkr,
  etoro,
  manual,
  trading212,
  alpaca,
  tastytrade,
  questrade,
  revolut,
  // Broker and bank aggregators (sign in at the provider)
  snaptrade,
  enablebanking,
  plaid,
  simplefin,
  belvo,
  mono,
  basiq,
  finverse,
  // Crypto exchanges
  binance,
  coinbase,
  kraken,
  okx,
  bybit,
  bitget,
  kucoin,
  gate,
  bitstamp,
  cryptocom,
  // Crypto wallets (public addresses)
  bitcoin,
  evm,
  solana,
];

export const connectors = new Map(all.map(c => [c.manifest.id, c]));
