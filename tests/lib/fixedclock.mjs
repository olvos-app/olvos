// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Browser tests run at a fixed mid-month date, so a run never depends on what day it is. Time still moves forward.
export const TEST_NOW = '2026-10-20T12:00:00.000Z';
const Real = Date;
const offset = Real.parse(TEST_NOW) - Real.now();

class ShiftedDate extends Real {
  constructor(...args) {
    if (args.length) super(...args);
    else super(Real.now() + offset);
  }
  static now() {
    return Real.now() + offset;
  }
}
globalThis.Date = ShiftedDate;
