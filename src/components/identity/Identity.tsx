// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One security as rows show it everywhere: its logo (or initials), the short name a person scans for, and the full
// name quietly beneath it. Numbers stay beside it, aligned, never in the sentence.
import type { ReactNode } from 'react';

import { useCopied } from '../ui/copied';
import { CopiedAvatar, HoldingAvatar } from './Avatar';

export type Identified = {
  symbol?: string | null;
  name: string;
  assetClass?: string | null;
  isin?: string | null;
  exchange?: string | null;
};

export function Identity({
  security,
  size = 28,
  title,
  detail,
}: {
  security: Identified;
  size?: number;
  /** In place of the ticker or name: a button or a phrase about it ("Through VOO"). */
  title?: ReactNode;
  /** Under the name: what else is worth knowing in a few words. */
  detail?: ReactNode;
}) {
  // A name alone may be an investor you copy: their own picture, not initials.
  const find = useCopied();
  const copied = security.symbol || security.isin ? undefined : find(security.name);
  const short = security.symbol || security.name;
  const full = security.symbol && security.symbol !== security.name ? security.name : null;
  return (
    <span className="identity">
      {copied ? (
        <CopiedAvatar name={copied.name} avatar={copied.avatar} size={size} />
      ) : (
        <HoldingAvatar
          symbol={security.symbol ?? null}
          name={security.name}
          crypto={security.assetClass === 'Crypto'}
          isin={security.isin}
          exchange={security.exchange}
          size={size}
        />
      )}
      <span className="identity-text">
        <strong>{title ?? short}</strong>
        {(title ? full || short : full) && <small>{title ? (full ?? short) : full}</small>}
        {detail && <small>{detail}</small>}
      </span>
    </span>
  );
}
