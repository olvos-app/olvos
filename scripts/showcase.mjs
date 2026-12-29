// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Loaded before the server that scripts/screenshots.mjs photographs: the sample portfolio with one of each kind of
// asset, at the same total. The app's own sample stays as it is, since many tests count on its figures.
import { PORTFOLIOS } from '../shared/app/seed.mjs';

PORTFOLIOS['demo:broker'].positions = [
  ['VOO', 'Vanguard S&P 500 ETF', 'ETF', 12, 470, 512.3],
  ['XAU', 'Gold', 'Metal', 1.2, 2890, 3480],
  ['AAPL', 'Apple', 'Stock', 16, 168, 231.4],
  ['VTSAX', 'Vanguard Total Stock Market', 'Fund', 25, 121.4, 142.6],
  ['TLT', 'iShares 20+ Year Treasury', 'Bond', 18, 91.2, 94.1],
  ['KO', 'Coca-Cola', 'Stock', 24, 63.1, 70.575],
  ['MSFT', 'Microsoft', 'Stock', 7, 372, 428.9],
  ['NVDA', 'NVIDIA', 'Stock', 15, 61.5, 132.2],
  ['ASML', 'ASML Holding', 'Stock', 2, 905, 742.1],
  ['XAG', 'Silver', 'Metal', 34, 27.6, 38.2],
];
