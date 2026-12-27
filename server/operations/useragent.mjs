// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How this server names itself to the data providers it asks: the app and where its code lives (from package.json),
// so a provider can see what's calling. Nothing about the installation or the person.
import { readFileSync } from 'node:fs';

const { homepage, version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
/** This copy's version. */
export const VERSION = version;
/** The project's page on GitHub, without a trailing slash. */
export const REPOSITORY = String(homepage).split('#')[0].replace(/\/$/, '');
export const UA = `Olvos (+${REPOSITORY})`;
/** For the free price and rate services, which refuse clients that don't name themselves like a browser. */
export const BROWSER_UA = 'Mozilla/5.0 (compatible; Olvos)';
