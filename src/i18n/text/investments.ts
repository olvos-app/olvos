// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The English text of one area, added as the first file that shows it loads (see ../index.ts).
import text from '../en/investments.json';
import { i18n } from '../index';

i18n.addResourceBundle('en', 'investments', text);
