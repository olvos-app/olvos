// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reads the past-markets workbook away from the server's own thread (see parseInWorker in marketyears.mjs).
import { parentPort, workerData } from 'node:worker_threads';

import { parseYears } from './marketyears.mjs';

try {
  parentPort?.postMessage({ years: parseYears(workerData) });
} catch {
  parentPort?.postMessage({ years: null });
}
