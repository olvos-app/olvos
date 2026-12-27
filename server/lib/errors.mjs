// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Errors meant for the person: the handler sends `message` with `status` as is; anything else becomes a plain 500.

/** Throw-ready error with an HTTP status, 400 unless given, and optionally a stable `code` the page can put in words. */
export const fail = (message, status = 400, code = undefined) =>
  Object.assign(new Error(message), { status }, code ? { code } : {});

/** A page or app from before a check existed: it can't say what it showed, so nothing is saved for it. */
export const outdated = () =>
  refuse(
    'This page or app is from an earlier version. Reload it, or update the app, then try again. Nothing was saved.',
    'older',
  );

/** A refusal the page says in its own words, by `reason` (sent as the error's data); `message` is the fallback. */
export const refuse = (message, reason, status = 409) => Object.assign(fail(message, status), { data: { reason } });
