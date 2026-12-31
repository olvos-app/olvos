// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The built-in spending categories in the interface language. Everything is stored, sent and matched by the English
// name; only what is shown passes through here.
import type { CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { i18n } from '../i18n';

/** A category as it is shown; a name that isn't built in is shown as it is. */
export const categoryName = (name: string) => i18n.t(`common:categories.${name as (typeof CATEGORIES)[number]}`, name);

/** Categories to choose from, in a SelectField. */
export const categoryOptions = (names: readonly string[]) =>
  names.map(name => ({ value: name, label: categoryName(name) }));
