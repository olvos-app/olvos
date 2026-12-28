// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a holding's share is measured against, the same in every view.
import { owned } from '../../shared/core/domain.mjs';
import type { Account } from '../types';
import type { Totals } from './model';

export const inPortfolio = (a: Account) => a.kind === 'Investments' || a.kind === 'Crypto';

/**
 * What a holding's share is of: everything in investment accounts, cash included. Null while any of it is unknown (an
 * empty account is nothing in any currency, so it needs no rate).
 */
export function portfolioTotal({ byKind, unconverted, unknown }: Totals): number | null {
  if (unknown.some(inPortfolio) || unconverted.some(a => inPortfolio(a) && Number(owned(a)) !== 0)) return null;
  return (byKind.Investments || 0) + (byKind.Crypto || 0);
}
