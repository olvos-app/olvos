// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reads a price link's web page away from the server's own thread (see readPage in pricefeeds.mjs).
import { parentPort, workerData } from 'node:worker_threads';

import { selected } from './pricefeeds.mjs';

try {
  parentPort?.postMessage({ found: selected(workerData.text, workerData.feed) });
} catch {
  parentPort?.postMessage({ found: null });
}
