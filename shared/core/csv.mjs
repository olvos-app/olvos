// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One cell of a CSV file, safe to open in a spreadsheet.

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** Text a spreadsheet would run as a formula (it starts with = + - or @) made plain; a plain number stays one. */
export const csvSafe = text =>
  PLAIN_NUMBER.test(text)
    ? text
    : text
        .replace(/^(?=[=+\-@\t\r])/, "'")
        // Where a semicolon parts the columns, what follows one in a text is a cell of its own.
        .replace(/([;\t\r\n][ \t]{0,20})(?=[=+\-@])/g, "$1'");

/** The value as one cell, quoted where commas, quotes or line breaks need it. */
export const csvCell = value => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
