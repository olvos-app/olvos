// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Small round glyphs for Markets tiles (flags, metals, fuels, coin logos), drawn inline. Decorative: hidden from
// assistive tech, since the tile's name says the same.
import { Droplet, Flame } from 'lucide-react';
import type { ReactNode } from 'react';

import { HoldingAvatar } from './Avatar';

type Flag = 'us' | 'eu' | 'de' | 'gb' | 'jp' | 'hk' | 'ch';

/** Flags reduced to what reads at the size of a letter: stripes, crosses and discs, no fine detail. */
const FLAGS: Record<Flag, ReactNode> = {
  us: (
    <>
      <rect width="24" height="24" fill="var(--flag-white)" />
      {[0, 1, 2, 3, 4, 5, 6].map(stripe => (
        <rect key={stripe} y={stripe * 3.7} width="24" height="1.85" fill="var(--flag-us-red)" />
      ))}
      <rect width="12" height="12.95" fill="var(--flag-us-blue)" />
      {[3, 6, 9].flatMap(x =>
        [3.2, 6.5, 9.8].map(y => <circle key={`${x}-${y}`} cx={x} cy={y} r="0.75" fill="var(--flag-white)" />),
      )}
    </>
  ),
  eu: (
    <>
      <rect width="24" height="24" fill="var(--flag-eu-blue)" />
      {Array.from({ length: 12 }, (_, i) => {
        const angle = (i / 12) * 2 * Math.PI;
        return (
          <circle
            key={i}
            cx={12 + 6.6 * Math.sin(angle)}
            cy={12 - 6.6 * Math.cos(angle)}
            r="1.05"
            fill="var(--flag-eu-gold)"
          />
        );
      })}
    </>
  ),
  de: (
    <>
      <rect width="24" height="8" fill="var(--flag-black)" />
      <rect y="8" width="24" height="8" fill="var(--flag-de-red)" />
      <rect y="16" width="24" height="8" fill="var(--flag-de-gold)" />
    </>
  ),
  gb: (
    <>
      <rect width="24" height="24" fill="var(--flag-gb-blue)" />
      <path d="M0,0 L24,24 M24,0 L0,24" stroke="var(--flag-white)" strokeWidth="4.8" />
      <path d="M0,0 L24,24 M24,0 L0,24" stroke="var(--flag-gb-red)" strokeWidth="1.7" />
      <path d="M12,0 V24 M0,12 H24" stroke="var(--flag-white)" strokeWidth="7.6" />
      <path d="M12,0 V24 M0,12 H24" stroke="var(--flag-gb-red)" strokeWidth="4.4" />
    </>
  ),
  jp: (
    <>
      <rect width="24" height="24" fill="var(--flag-white)" />
      <circle cx="12" cy="12" r="5.6" fill="var(--flag-jp-red)" />
    </>
  ),
  hk: (
    <>
      <rect width="24" height="24" fill="var(--flag-hk-red)" />
      {[0, 72, 144, 216, 288].map(turn => (
        <ellipse
          key={turn}
          cx="12"
          cy="7.6"
          rx="1.9"
          ry="4"
          fill="var(--flag-white)"
          transform={`rotate(${turn} 12 12)`}
        />
      ))}
    </>
  ),
  ch: (
    <>
      <rect width="24" height="24" fill="var(--flag-ch-red)" />
      <rect x="10" y="5.5" width="4" height="13" fill="var(--flag-white)" />
      <rect x="5.5" y="10" width="13" height="4" fill="var(--flag-white)" />
    </>
  ),
};

function FlagDisc({ flag }: { flag: Flag }) {
  return (
    <svg className="market-glyph flag" viewBox="0 0 24 24" aria-hidden="true">
      {FLAGS[flag]}
    </svg>
  );
}

/** What each overview listing wears, by its id in shared/markets/marketoverview.mjs. */
const INDEX: Record<string, Flag> = {
  sp500: 'us',
  nasdaq: 'us',
  dow: 'us',
  stoxx50: 'eu',
  dax: 'de',
  ftse: 'gb',
  nikkei: 'jp',
  hangSeng: 'hk',
};
const PAIR: Record<string, [Flag, Flag]> = {
  eurUsd: ['eu', 'us'],
  gbpUsd: ['gb', 'us'],
  eurGbp: ['eu', 'gb'],
  usdJpy: ['us', 'jp'],
  usdChf: ['us', 'ch'],
};
/** A metal: its chemical symbol on a disc of its colour. */
const METAL: Record<string, [string, string]> = {
  gold: ['Au', 'gold'],
  silver: ['Ag', 'silver'],
  platinum: ['Pt', 'platinum'],
  copper: ['Cu', 'copper'],
};
const FUEL: Record<string, 'oil' | 'gas'> = { wti: 'oil', brent: 'oil', gas: 'gas' };

export function MarketGlyph({ id, symbol, name }: { id: string; symbol: string; name: string }) {
  if (INDEX[id]) return <FlagDisc flag={INDEX[id]} />;
  if (id === 'us10y') return <FlagDisc flag="us" />;
  if (PAIR[id]) {
    return (
      <span className="market-glyph pair" aria-hidden="true">
        <FlagDisc flag={PAIR[id][0]} />
        <FlagDisc flag={PAIR[id][1]} />
      </span>
    );
  }
  if (METAL[id]) {
    return (
      <span className={`market-glyph element ${METAL[id][1]}`} aria-hidden="true">
        {METAL[id][0]}
      </span>
    );
  }
  if (FUEL[id]) {
    return (
      <span className={`market-glyph fuel ${FUEL[id]}`} aria-hidden="true">
        {FUEL[id] === 'oil' ? <Droplet size={13} /> : <Flame size={13} />}
      </span>
    );
  }
  // A coin (BTC-USD): its own logo, or its letters when logos are off.
  if (/^[A-Z0-9]+-[A-Z]{3}$/.test(symbol)) {
    return <HoldingAvatar symbol={symbol.split('-')[0]} name={name} crypto size={22} />;
  }
  return null;
}
