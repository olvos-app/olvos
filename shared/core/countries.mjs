// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// ISO country codes stay in data; names (in English or the person's language) are only for reading and matching.
export const COUNTRY_CODES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(
    ' ',
  );

// Issuer names that differ from Intl's display names (older or longer official forms).
const ALIASES = {
  usa: 'US',
  unitedstatesofamerica: 'US',
  uk: 'GB',
  greatbritain: 'GB',
  britain: 'GB',
  korea: 'KR',
  korearepublicof: 'KR',
  republicofkorea: 'KR',
  koreasouth: 'KR',
  czechrepublic: 'CZ',
  turkey: 'TR',
  hongkong: 'HK',
  macau: 'MO',
  macao: 'MO',
  russianfederation: 'RU',
  vietnam: 'VN',
  ivorycoast: 'CI',
  taiwanprovinceofchina: 'TW',
  chinesetaipei: 'TW',
};
const key = text =>
  String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '');
let names = null;
function byName() {
  if (names) return names;
  names = new Map(Object.entries(ALIASES));
  // English first, then the person's own language, so a file in either is understood.
  const locales = ['en', new Intl.DateTimeFormat().resolvedOptions().locale];
  for (const locale of locales) {
    const display = new Intl.DisplayNames([locale], { type: 'region' });
    for (const code of COUNTRY_CODES) {
      const name = key(display.of(code) || '');
      if (name && !names.has(name)) names.set(name, code);
    }
  }
  return names;
}

/** A two-letter code for a code or a country name, or null when it isn't one. */
export function countryCode(text) {
  const value = String(text ?? '').trim();
  if (/^[A-Za-z]{2}$/.test(value) && COUNTRY_CODES.includes(value.toUpperCase())) return value.toUpperCase();
  return byName().get(key(value)) ?? null;
}

// The currency each market trades and reports in, for the countries companies are commonly based in. A country not
// listed has no currency here (unknown, never a guess).
const EURO = 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');
const CURRENCY_OF = new Map([
  ...EURO.map(code => [code, 'EUR']),
  ...Object.entries({
    US: 'USD',
    GB: 'GBP',
    CH: 'CHF',
    JP: 'JPY',
    CA: 'CAD',
    AU: 'AUD',
    NZ: 'NZD',
    HK: 'HKD',
    CN: 'CNY',
    TW: 'TWD',
    KR: 'KRW',
    IN: 'INR',
    SG: 'SGD',
    SE: 'SEK',
    DK: 'DKK',
    NO: 'NOK',
    PL: 'PLN',
    CZ: 'CZK',
    HU: 'HUF',
    IL: 'ILS',
    BR: 'BRL',
    MX: 'MXN',
    ZA: 'ZAR',
    SA: 'SAR',
    AE: 'AED',
    TH: 'THB',
    MY: 'MYR',
    ID: 'IDR',
    PH: 'PHP',
    TR: 'TRY',
    CL: 'CLP',
    IS: 'ISK',
    RO: 'RON',
  }),
]);
/** The currency of a country's market by its ISO code, or null when it isn't one listed here. */
export const currencyOfCountry = code => CURRENCY_OF.get(String(code ?? '').toUpperCase()) ?? null;
