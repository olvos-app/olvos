// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Round logos for holdings, accounts and sources. Images come from this server (/api/logo), which
// fetches and caches them; when there is no logo (or logos are off) a monogram in a chart colour shows.
import { type CSSProperties, useEffect, useRef, useState } from 'react';

import { spotMetal } from '../../../shared/investments/assets.mjs';
import { logoLook } from '../../../shared/markets/logolook.mjs';
import { usePreferences } from '../../app/preferences';
import { useNearView } from '../../app/useNearView';
import { api, fetchImage } from '../../lib/api';
import { chartColour } from '../../lib/model';
import { onceEach } from '../../lib/onceEach.mjs';
import { APP, DEMO, serverUrl } from '../../lib/server';
import type { Account } from '../../types';
import { SourceIcon } from './SourceIcon';

type LogoKey = {
  type: 'ticker' | 'crypto' | 'domain' | 'security' | 'url';
  id: string;
  isin?: string | null;
  exchange?: string | null;
};

/** Initials: "Apple Inc." → "AP", "Electricity" → "EL", a ticker like "VUSA" kept up to `most` letters. */
function initials(label: string, most = 4) {
  // A ticker with its exchange after a dot (XEON.DE): the ticker's own letters, not one from each part.
  const ticker = /^([A-Z0-9]{1,8})\.[A-Z]{1,4}$/.exec(label.trim());
  if (ticker) return ticker[1].slice(0, most);
  const words = label
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length > 1 && !/^\p{N}/u.test(words[1])) return (words[0][0] + words[1][0]).toUpperCase();
  const word = words[0] || '?';
  // A one-word name (mixed case) gives two letters like any other name; a ticker (capitals) keeps its own.
  return word.slice(0, word === word.toUpperCase() ? most : 2).toUpperCase();
}
type Look = {
  fit: 'fill' | 'mark';
  plate: 'light' | 'dark' | 'tint' | 'none';
  tint?: string;
  ink: null | 'white' | 'dark' | 'invert';
  zoom?: { scale: number; x: number; y: number };
};
// What each logo looked like, by its address: read once from the loaded image, then remembered.
const looks = new Map<string, Look>();
/** An image that can't be read (cross-origin) or drawn shows as a mark on the pale plate. */
const UNREAD: Look = { fit: 'mark', plate: 'light', ink: null };
// Enough to tell a badge from a mark and to see where a badge sits in its square.
const SAMPLE = 64;
function readLook(image: HTMLImageElement): Look {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SAMPLE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return UNREAD;
    context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
    return logoLook(context.getImageData(0, 0, SAMPLE, SAMPLE).data, SAMPLE, SAMPLE) as Look;
  } catch {
    return UNREAD;
  }
}

// Logos that failed to load this session are not requested again.
const missing = new Set<string>();

// In the phone app an image can't say who is asking, and in the live demo it can't reach the server in the page, so
// there a logo is fetched like any other request and shown from memory; each address is fetched once. Elsewhere the
// address itself is the image's source.
const FETCHED = APP || DEMO;
const imageOf = onceEach(fetchImage);
/** What to put in an image's source for a picture this server answers with. */
export function useLogoSource(address: string | null, onMissing: () => void) {
  const [source, setSource] = useState<string | null>(FETCHED ? null : address);
  useEffect(() => {
    if (!FETCHED) return setSource(address);
    setSource(null);
    if (!address) return;
    let live = true;
    imageOf(address).then(
      url => live && setSource(url),
      () => live && onMissing(),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the listener can change without another image being asked for
  }, [address]);
  return source;
}

export function Avatar({
  label,
  logo,
  size = 36,
  letters = 4,
}: {
  label: string;
  logo?: LogoKey | null;
  size?: number;
  /** How many letters a one-word fallback keeps: a ticker reads in four, a company name in two. */
  letters?: number;
}) {
  const { logos } = usePreferences();
  const key = logo ? `${logo.type}:${logo.id}:${logo.isin ?? ''}:${logo.exchange ?? ''}` : '';
  const query = logo
    ? new URLSearchParams({
        type: logo.type,
        id: logo.id,
        ...(logo.isin ? { isin: logo.isin } : {}),
        ...(logo.exchange ? { exchange: logo.exchange } : {}),
      })
    : null;
  const [failed, setFailed] = useState(() => missing.has(key));
  const wereOn = useRef(logos);
  useEffect(() => {
    // Turning logos on asks once more for one that failed.
    if (logos && !wereOn.current) missing.delete(key);
    wereOn.current = logos;
    setFailed(missing.has(key));
  }, [key, logos]);
  const style = {
    width: size,
    height: size,
    fontSize: Math.round(size * (initials(label, letters).length > 2 ? 0.27 : 0.34)),
  };
  const wanted = logo && logos && !failed;
  // The browser leaves off-screen images alone by itself; a fetched one waits for the row to come near.
  const monogram = useRef<HTMLSpanElement>(null);
  const near = useNearView(monogram, FETCHED);
  const source = useLogoSource(wanted && near ? serverUrl(`/api/logo?${query}`) : null, () => {
    missing.add(key);
    setFailed(true);
  });
  // How this logo is framed, once its image has been looked at (shared/markets/logolook.mjs); unseen until then, so it
  // never shows one way and then jumps to another.
  const [look, setLook] = useState<Look | null>(() => (source ? (looks.get(source) ?? null) : null));
  useEffect(() => setLook(source ? (looks.get(source) ?? null) : null), [source]);
  if (wanted && source) {
    return (
      // The disc is the frame and the plate; the image inside is what gets a margin or a new tone, so recolouring
      // it never touches the plate.
      <span
        className={[
          'avatar',
          'logo',
          look ? `logo-${look.fit}` : 'logo-unseen',
          look?.plate === 'dark' || look?.plate === 'none' ? `plate-${look.plate}` : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ ...style, ...(look?.plate === 'tint' && look.tint ? { background: look.tint } : {}) }}
      >
        <img
          className={look?.ink ? `ink-${look.ink}` : undefined}
          // A mark keeps a margin in proportion to its frame; a badge reaches the edge.
          style={{
            padding: look?.fit === 'mark' ? Math.round(size * 0.16) : 0,
            // A round badge is centred and enlarged to sit in the frame (see shared/markets/logolook.mjs).
            ...(look?.zoom
              ? { transform: `scale(${look.zoom.scale}) translate(${look.zoom.x}%, ${look.zoom.y}%)` }
              : {}),
          }}
          src={source}
          onLoad={event => {
            const seen = looks.get(source) ?? readLook(event.currentTarget);
            looks.set(source, seen);
            setLook(seen);
          }}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => {
            missing.add(key);
            setFailed(true);
          }}
        />
      </span>
    );
  }
  // Each name keeps one of the chart colours, so a list of monograms reads as different things at a glance.
  const tint = { '--tint': chartColour(label) } as CSSProperties;
  return (
    <span ref={monogram} className="avatar monogram" style={{ ...style, ...tint }} aria-hidden="true">
      {initials(label, letters)}
    </span>
  );
}

/** Chemical symbol and disc colour: a metal has no company, so no logo (the same look as on Markets). */
const METAL: Record<string, [string, string]> = {
  gold: ['Au', 'gold'],
  silver: ['Ag', 'silver'],
  platinum: ['Pt', 'platinum'],
  palladium: ['Pd', 'platinum'],
};

/** A holding: the listed security's logo (by exchange and ISIN) or the coin's, else initials. */
export function HoldingAvatar({
  symbol,
  name,
  crypto = false,
  isin,
  exchange,
  size = 36,
}: {
  symbol: string | null;
  name: string;
  crypto?: boolean;
  isin?: string | null;
  exchange?: string | null;
  size?: number;
}) {
  const metal = crypto ? null : spotMetal(symbol);
  if (metal) {
    const [element, colour] = METAL[metal];
    return (
      <span
        className={`avatar market-glyph element ${colour}`}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
        aria-hidden="true"
      >
        {element}
      </span>
    );
  }
  const id = symbol?.split(/[/:]/)[0] || (isin ? '' : null);
  const logo =
    id === null || id === undefined
      ? null
      : crypto
        ? ({ type: 'crypto', id } as const)
        : ({ type: 'security', id, isin, exchange } as const);
  return <Avatar label={symbol || name} logo={logo} size={size} />;
}

/** An investor you copy: their public profile picture when the source gave one, otherwise their initials. */
export function CopiedAvatar({ name, avatar, size }: { name: string; avatar?: string | null; size?: number }) {
  return <Avatar label={name} logo={avatar ? { type: 'url', id: avatar } : null} size={size} letters={2} />;
}

// Provider websites, loaded once, so accounts from a connected source can show its logo.
let websites: Promise<Record<string, string | null>> | null = null;
function useWebsites() {
  const [map, setMap] = useState<Record<string, string | null>>({});
  useEffect(() => {
    websites ??= api<{ providers: { id: string; website: string | null }[] }>('sources')
      .then(d => Object.fromEntries(d.providers.map(p => [p.id, p.website])))
      .catch(() => {
        // Asked again by the next account shown: a failure isn't "no websites".
        websites = null;
        return {};
      });
    void websites.then(setMap);
  }, []);
  return map;
}

/** An account: its source's logo when connected, otherwise a glyph for its kind. */
export function AccountAvatar({ account, size = 36 }: { account: Account; size?: number }) {
  const sites = useWebsites();
  // The institution's own logo (e.g. your bank) beats the source's (e.g. the open-banking provider).
  if (account.logo) {
    return <Avatar label={account.institution || account.name} logo={{ type: 'url', id: account.logo }} size={size} />;
  }
  const site = account.source ? sites[account.source.providerId] : null;
  if (!site) return <SourceIcon kind={account.kind} size={size} />;
  return <Avatar label={account.institution || account.name} logo={{ type: 'domain', id: site }} size={size} />;
}

/** A provider in the source catalog. */
export function ProviderAvatar({ name, website, size = 40 }: { name: string; website: string | null; size?: number }) {
  return (
    <Avatar
      label={name.replace(/^.* via /, '')}
      logo={website ? { type: 'domain', id: website } : null}
      size={size}
      letters={2}
    />
  );
}
