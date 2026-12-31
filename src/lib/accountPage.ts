// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where an account's own page is, so a row naming an account opens it wherever it is listed: investments and coins
// under Investments, connected bank accounts, cards and loans under Cash flow, and anything kept by hand (a home, a
// mortgage, cash) on its page in Accounts & assets.
import type { Account } from '../types';

export function accountPage(
  account: Pick<Account, 'id' | 'kind' | 'source' | 'overdraftOf'>,
): [page: string, sub: string] {
  if (account.kind === 'Investments' || account.kind === 'Crypto') return ['investments', account.id];
  // An overdraft has no payments of its own: they are on the account it is on.
  if (account.overdraftOf && account.source) return ['cash-flow', account.overdraftOf];
  if ((account.kind === 'Cash' || account.kind === 'Debt') && account.source) return ['cash-flow', account.id];
  return ['assets', account.id];
}
