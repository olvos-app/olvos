// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Packages the demo leaves out (spreadsheets, mail, the assistant's provider): loading them is fine, using them isn't.
import { missing } from './system.mjs';

export default class Missing {
  constructor() {
    missing();
  }
}
export const read = missing;
export const utils = {};
