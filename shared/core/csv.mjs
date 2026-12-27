// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One cell of a CSV file, safe to open in a spreadsheet.

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** Text a spreadsheet would run as a formula (it starts with = + - or @) made plain; a plain number stays one. */
export const csvSafe = text => (/^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text) ? `'${text}` : text);

/** The value as one cell, quoted where commas, quotes or line breaks need it. */
export const csvCell = value => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
