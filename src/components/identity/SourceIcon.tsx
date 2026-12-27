// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Generic glyph for an account by type, used when there is no logo.
import { Bitcoin, ChartNoAxesCombined, CircleDollarSign, CreditCard, Gem, Home, Wallet } from 'lucide-react';

const ICONS = {
  Cash: Wallet,
  Investments: ChartNoAxesCombined,
  Crypto: Bitcoin,
  Property: Home,
  Metals: Gem,
  Debt: CreditCard,
} as const;

/** Decorative: it always sits beside the account's name, which says the same in words. */
export function SourceIcon({ kind, size = 36 }: { kind: string; size?: number }) {
  const Icon = ICONS[kind as keyof typeof ICONS] ?? CircleDollarSign;
  return (
    <span className="source-icon" style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.52)} strokeWidth={1.7} />
    </span>
  );
}
