// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where a payment was made, as a source reports it: a country (ISO 3166-1 alpha-2), a town, and a point when the
// source has one. Kept on the transaction for the spending map; never looked up or guessed from the description.

const finite = (value, limit) => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
};

// Codes that name no country: groupings, the unknown region and the private-use ranges (Kosovo's XK is a country).
const NOT_A_COUNTRY = /^(?:AA|EU|EZ|UN|ZZ|Q[M-Z]|X[A-JL-Z])$/;
let names = null;
/** A two-letter code as it is used today (UK is GB), or null when it names no country. */
function region(code) {
  const today = Intl.getCanonicalLocales(`und-${code.toUpperCase()}`)[0].slice(4);
  if (!/^[A-Z]{2}$/.test(today) || NOT_A_COUNTRY.test(today)) return null;
  names ??= new Intl.DisplayNames(['en'], { type: 'region' });
  return names.of(today) !== today ? today : null;
}
let byName = null;
/**
 * A country code from what a source sends: a two-letter code, or an English country name looked up exactly as the
 * Unicode CLDR writes it ("Australia" is AU; ISO's long forms such as "Viet Nam" are not). Null when it is neither.
 */
export function countryCode(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (/^[A-Za-z]{2}$/.test(text)) return region(text);
  if (!byName) {
    byName = new Map();
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const first of letters) {
      for (const second of letters) {
        const code = first + second;
        // Only a code as it is today: an old alias (UK for GB, BU for MM) shares the name.
        if (region(code) !== code) continue;
        byName.set(names.of(code).toLowerCase(), code);
      }
    }
  }
  return byName.get(text.toLowerCase()) ?? null;
}

/** A place from a source's fields, or null when it says nothing usable. Points keep about a hundred metres. */
export function cleanPlace({ country, city, lat, lon } = {}) {
  const code = typeof country === 'string' && /^[A-Za-z]{2}$/.test(country.trim()) ? region(country.trim()) : null;
  const town = typeof city === 'string' ? city.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  const latitude = finite(lat, 90);
  const longitude = finite(lon, 180);
  const point = latitude !== null && longitude !== null && (latitude !== 0 || longitude !== 0);
  if (!code && !point) return null;
  return {
    ...(code ? { country: code } : {}),
    ...(town ? { city: town } : {}),
    ...(point ? { lat: Math.round(latitude * 1000) / 1000, lon: Math.round(longitude * 1000) / 1000 } : {}),
  };
}

/** Whether a saved place is in the shape cleanPlace makes. */
export function placeValid(place) {
  if (!place || typeof place !== 'object' || Array.isArray(place)) return false;
  const again = cleanPlace(place);
  return Boolean(again) && JSON.stringify(again) === JSON.stringify(place);
}
