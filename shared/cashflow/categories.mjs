// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending categories and automatic categorisation. Precedence: user rules, the source's category, the card merchant
// code (MCC, ISO 18245), well-known merchant names, then "Uncategorized".
import { escapeRegExp } from '../core/text.mjs';

export const CATEGORIES = [
  'Groceries',
  'Food & drink',
  'Transport',
  'Fuel',
  'Housing',
  'Utilities',
  'Shopping',
  'Health',
  'Personal care',
  'Travel',
  'Subscriptions',
  'Entertainment',
  'Education',
  'Insurance',
  'Fees & charges',
  'Taxes',
  'Cash withdrawal',
  'Gifts & donations',
  'Payments to people',
  'Salary',
  'Money from people',
  'Other income',
  'Card repayment',
  'Internal transfer',
  'Investing',
  'Uncategorized',
];
/** Categories money is spent on: what budgets can cover. */
export const SPENDING_CATEGORIES = CATEGORIES.slice(0, CATEGORIES.indexOf('Salary'));
/** The most parts one payment is split into. */
export const MAX_SPLITS = 20;
/** Categories that are money moving between your own accounts: never income or spending. */
export const TRANSFER_CATEGORIES = new Set(['Card repayment', 'Internal transfer', 'Investing']);

/** Moves between your own money (pots, exchanges, top-ups, broker transfers); checked before merchants. */
const OWN_MONEY = {
  'Internal transfer': [
    'to flexible',
    'from flexible',
    'flexible cash',
    'savings vault',
    'to vault',
    'from vault',
    'vault withdrawal',
    'to pocket',
    'from pocket',
    'pocket withdrawal',
    'exchanged to',
    'exchanged from',
    'top up by',
    'pay top up',
    'account top up',
    'wallet top up',
    'own account',
    'own accounts',
    'between accounts',
    'internal transfer',
    'transfer to own',
    'transfer from own',
    'round up',
    'μεταφορα μεταξυ',
    'ιδιους λογαριασμους',
  ],
  Investing: [
    'etoro',
    'interactive brokers',
    'ibkr',
    'degiro',
    'trading 212',
    'trading212',
    'freedom24',
    'saxo bank',
    'revolut trading',
    'robinhood',
    'vanguard',
    'fidelity investments',
    'fidelity brokerage',
    'fidelity international',
    'charles schwab',
    'binance',
    'coinbase',
    'kraken',
    'bitstamp',
    'scalable capital',
    'trade republic',
    'xtb',
  ],
};

/** MCC ranges → category. */
const MCC = [
  [[5411, 5411], 'Groceries'],
  [[5422, 5499], 'Groceries'],
  [[5812, 5814], 'Food & drink'],
  [[4111, 4131], 'Transport'],
  [[4784, 4789], 'Transport'],
  [[7523, 7523], 'Transport'],
  [[5541, 5542], 'Fuel'],
  [[5983, 5983], 'Fuel'],
  [[4900, 4900], 'Utilities'],
  [[4812, 4816], 'Utilities'],
  [[4899, 4899], 'Subscriptions'],
  [[5815, 5818], 'Subscriptions'],
  [[3000, 3999], 'Travel'],
  [[4411, 4411], 'Travel'],
  [[4511, 4511], 'Travel'],
  [[4722, 4722], 'Travel'],
  [[7011, 7012], 'Travel'],
  [[5912, 5912], 'Health'],
  [[8011, 8099], 'Health'],
  [[7230, 7298], 'Personal care'],
  [[5977, 5977], 'Personal care'],
  [[7832, 7999], 'Entertainment'],
  [[8211, 8299], 'Education'],
  [[6300, 6399], 'Insurance'],
  [[5960, 5960], 'Insurance'],
  [[6010, 6011], 'Cash withdrawal'],
  [[9311, 9311], 'Taxes'],
  [[8398, 8398], 'Gifts & donations'],
  [[5200, 5799], 'Shopping'],
  [[5900, 5999], 'Shopping'],
];

/** Lower-case fragments of well-known merchant names → category. */
const MERCHANTS = {
  Groceries: [
    'supermarket',
    'supermercat',
    'supermercado',
    'supermarche',
    'supermercato',
    'supermarkt',
    'familymart',
    'lawson',
    'grocery',
    'σουπερ μαρκετ',
    'seven eleven',
    '7-eleven',
    'minimarket',
    'mini market',
    'lidl',
    'aldi',
    'carrefour',
    'tesco',
    'sainsbury',
    'asda',
    'morrisons',
    'waitrose',
    'walmart',
    'kroger',
    'costco',
    'safeway',
    'whole foods',
    'trader joe',
    'edeka',
    'rewe',
    'kaufland',
    'netto',
    'penny',
    'auchan',
    'leclerc',
    'intermarche',
    'monoprix',
    'mercadona',
    'eroski',
    'albert heijn',
    'jumbo',
    'delhaize',
    'coop',
    'migros',
    'spar',
    'billa',
    'biedronka',
    'zabka',
    'esselunga',
    'conad',
    'pingo doce',
    'continente',
    'woolworths',
    'coles',
    'loblaws',
    'sklavenitis',
    'σκλαβενιτης',
    'vasilopoulos',
    'βασιλοπουλος',
    'masoutis',
    'μασουτης',
    'my market',
    'kritikos',
    'κρητικος',
  ],
  'Food & drink': [
    'forn',
    'panaderia',
    'boulangerie',
    'trattoria',
    'ramen',
    'cafeteria',
    'izakaya',
    'bistro',
    'box food',
    'taverna',
    'souvlaki',
    'pizza',
    'burger',
    'sushi',
    'mcdonald',
    'burger king',
    'kfc',
    'starbucks',
    'costa coffee',
    'subway',
    'domino',
    'pizza hut',
    'uber eats',
    'deliveroo',
    'just eat',
    'doordash',
    'grubhub',
    'wolt',
    'glovo',
    'efood',
    'box.gr',
    'restaurant',
    'cafe',
    'coffee',
    'bakery',
    'bar',
  ],
  Transport: [
    'easypark',
    'parkaround',
    'parkhaus',
    'car park',
    'bird',
    'lime',
    'jr east',
    'jr west',
    'railway',
    'renfe',
    'sncf',
    'trenitalia',
    'deutsche bahn',
    'sbb',
    'suica',
    'pasmo',
    'tram',
    'uber',
    'bolt',
    'lyft',
    'free now',
    'cabify',
    'didi',
    'grab',
    'taxi',
    'metro',
    'transport for london',
    'tfl',
    'oasa',
    'parking',
  ],
  Fuel: [
    'tankstelle',
    'petrol',
    'gasolinera',
    'gas station',
    'fuel',
    'carburant',
    'benzin',
    'avia',
    'βενζινη',
    'καυσιμα',
    'shell',
    'bp',
    'esso',
    'exxon',
    'chevron',
    'texaco',
    'totalenergies',
    'repsol',
    'eko',
    'avin',
    'aegean oil',
  ],
  Utilities: [
    // Water, power and gas companies, as bank lines name them ("ΔΕΥΑ" is followed by a town).
    'δευα',
    'δεη',
    'ευδαπ',
    'ευαθ',
    'φυσικο αεριο',
    'vodafone',
    't-mobile',
    'cosmote',
    'verizon',
    'at&t',
    'comcast',
    'electricity',
    'water bill',
    'gas bill',
    'eydap',
    'edf',
    'enel',
    'iberdrola',
    'e.on',
    'octopus energy',
    'british gas',
  ],
  Subscriptions: [
    'hbomax',
    'hbo max',
    'netflix',
    'spotify',
    'disney plus',
    'disney+',
    'hbo',
    'max.com',
    'prime video',
    'apple.com/bill',
    'icloud',
    'google storage',
    'youtube premium',
    'youtube',
    'chatgpt',
    'openai',
    'anthropic',
    'claude.ai',
    'github',
    'adobe',
    'microsoft 365',
    'dropbox',
    'notion',
    'patreon',
    'audible',
    'deezer',
    'tidal',
  ],
  Shopping: [
    'kickstarter',
    'amazon',
    'ebay',
    'aliexpress',
    'temu',
    'shein',
    'zalando',
    'asos',
    'ikea',
    'zara',
    'h&m',
    'uniqlo',
    'decathlon',
    'mediamarkt',
    'media markt',
    'currys',
    'best buy',
    'apple store',
    'skroutz',
    'kotsovolos',
    'etsy',
  ],
  Travel: [
    'kiwi',
    'getyourguide',
    'viator',
    'klook',
    'hostel',
    'skyscanner',
    'airlines',
    'aeroporikes',
    'sky express',
    'holafly',
    'airalo',
    'ferry',
    'blue star',
    'ktel',
    'booking.com',
    'airbnb',
    'expedia',
    'hotels.com',
    'ryanair',
    'easyjet',
    'wizz',
    'aegean',
    'lufthansa',
    'british airways',
    'air france',
    'klm',
    'emirates',
    'vueling',
    'hotel',
    'airline',
  ],
  Health: [
    'pharmacy',
    'farmacia',
    'apotheke',
    'φαρμακειο',
    'boots',
    'cvs',
    'walgreens',
    'clinic',
    'hospital',
    'dentist',
    'doctor',
  ],
  Entertainment: [
    'ocio',
    'museum',
    'museo',
    'tickets',
    'cinema',
    'steam',
    'playstation',
    'xbox',
    'nintendo',
    'ticketmaster',
    'eventbrite',
    'theatre',
    'concert',
    'onlyfans',
    'twitch',
  ],
  'Cash withdrawal': ['atm', 'cash withdrawal', 'cash at', 'ανάληψη', 'αναληψη'],
  'Fees & charges': ['fee', 'commission', 'προμηθεια', 'charge', 'interest charge'],
  Insurance: ['insurance', 'ασφαλεια', 'ασφαλιση', 'ασφαλιστικη'],
  Salary: ['salary', 'payroll', 'μισθοδοσια', 'μισθος'],
  Housing: [
    'rent',
    'miete',
    'loyer',
    'alquiler',
    'affitto',
    'aluguel',
    'huur',
    'czynsz',
    'ενοικιο',
    'mortgage payment',
  ],
  'Card repayment': [
    // Unambiguous phrases only: some banks write "card payment to <shop>" for ordinary purchases.
    'credit card payment',
    'card repayment',
    'kreditkartenabrechnung',
    'pago tarjeta credito',
    'πληρωμη καρτας',
    'πλ καρτας',
    'εξοφληση καρτας',
  ],
};
// Lower case, no accents, final sigma as sigma, punctuation as spaces ("ΠΛ.ΚΑΡΤΑΣ" ≈ "πλ καρτασ").
const normaliseText = text =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ς/g, 'σ')
    .replace(/[^\p{L}\p{N}&+]+/gu, ' ')
    .replace(/\s+/g, ' ');
/** Whole-word matcher, so "shell" doesn't match "seashell". */
const word = text =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(normaliseText(text).trim())}(?![\\p{L}\\p{N}])`, 'u');
const MERCHANT_LIST = Object.entries(MERCHANTS).flatMap(([category, names]) =>
  names.map(name => [word(name), category]),
);
const OWN_MONEY_LIST = Object.entries(OWN_MONEY).flatMap(([category, names]) =>
  names.map(name => [word(name), category]),
);
// The whole line: more words name what was topped up (a phone, a travel card).
const TOP_UP = /^\s*top ?up\s*$/;
// "To Sample Person" / "From Sample Person": a person (letters only, 1–4 words), not a shop.
const TO_PERSON = /^\s*(to|payment to|transfer to|sent to|προς)\s+\p{L}+(\s+\p{L}+){0,3}\s*$/u;
const FROM_PERSON = /^\s*(from|payment from|transfer from|received from|απο)\s+\p{L}+(\s+\p{L}+){0,3}\s*$/u;
// Word lists for bank lines, like the ones above. An instant transfer names the other person in two or three words
// ("IRIS SAMPLE PERSON"); with a shop word ("IRIS ECOM <shop>") it is a card payment, and one word may be a shop.
const SHOP_WORD = '(?:ecom|pos|pay|payment|shop|store|market|cafe|bar)';
const INSTANT_PERSON = new RegExp(`^\\s*iris\\s+(?!${SHOP_WORD}\\b)\\p{L}+(\\s+\\p{L}+){1,2}\\s*$`, 'u');
const INSTANT = new RegExp(`(^| )(iris|ιρισ)( (?!${SHOP_WORD}( |$))|$)`, 'u');
/**
 * Whether a bank line reads as an instant transfer ("IRIS <someone>", Latin or Greek, anywhere in the line) rather than
 * "IRIS ECOM <shop>". Wider than the sorting pattern: it keeps such lines from being sent anywhere.
 */
export const instantTransfer = text => INSTANT.test(normaliseText(text ?? '').trim());
// "COM IRIS <name>", at the start of the line: the commission a bank posts beside an instant transfer.
const INSTANT_FEE = new RegExp(`^\\s*com iris(?!\\s+${SHOP_WORD}\\b)`, 'u');
// "ΠΛ.MAST MASTERC *****1234": a card paid off (only masked digits after the network; a shop name means a purchase).
// Written so that each character can match in one way only: a long run of digits is read once, not over and over.
const CARD_PAID = /^\s*πλ\s+(?:(?:mast(?:erc(?:ard)?)?|visa|amex|diners)\s*)+(?:\d[\d\s]*)?$/u;

const normalise = normaliseText;

// Money back from a shop, in the languages the categories know: a refund, never a repayment.
const REFUND_WORDS = [
  'refund',
  'reversal',
  'chargeback',
  'cashback',
  'gutschrift',
  'erstattung',
  'reembolso',
  'remboursement',
  'rimborso',
  'storno',
  'επιστροφη',
  'αντιλογισμος',
].map(name => word(name));
/** Whether a line reads as money given back by a shop (a refund or reversal), in any language the categories know. */
export const refundText = text => {
  const said = normaliseText(text ?? '');
  return REFUND_WORDS.some(pattern => pattern.test(said));
};

function byMcc(mcc) {
  const code = Number(mcc);
  if (!Number.isInteger(code)) return null;
  return MCC.find(([[from, to]]) => code >= from && code <= to)?.[1] ?? null;
}

/**
 * The bank's own transaction code, for rows with no payee or merchant code: only sub-families that say plainly what
 * happened (ISO 20022: CWDL cash withdrawal; CHRG, FEES, COMM charges; INTR interest).
 */
function byBankCode(code, kind) {
  const parts = String(code || '').split('-');
  if (kind === 'Expense' && parts.includes('CWDL')) return 'Cash withdrawal';
  if (kind === 'Expense' && parts.some(part => ['CHRG', 'FEES', 'COMM'].includes(part))) return 'Fees & charges';
  if (kind === 'Income' && parts.includes('INTR')) return 'Other income';
  return null;
}

// Greek letters to Latin, so a Greek-lettered "ΕΦΟΟΔ" also meets the "efood" rule.
const GREEK = {
  α: 'a',
  β: 'b',
  γ: 'g',
  δ: 'd',
  ε: 'e',
  ζ: 'z',
  η: 'i',
  θ: 'th',
  ι: 'i',
  κ: 'k',
  λ: 'l',
  μ: 'm',
  ν: 'n',
  ξ: 'x',
  ο: 'o',
  π: 'p',
  ρ: 'r',
  σ: 's',
  τ: 't',
  υ: 'y',
  φ: 'f',
  χ: 'ch',
  ψ: 'ps',
  ω: 'o',
};
const latin = text => text.replace(/[α-ω]/g, letter => GREEK[letter] ?? letter);
/** Text a rule matches: description and counterparty normalised, plus a Latin spelling of any Greek letters. */
const ruleHaystack = t => {
  const text = ` ${normalise(t.description)} ${normalise(t.counterparty)} `;
  return /[α-ω]/.test(text) ? `${text}${latin(text)} ` : text;
};
/** A rule's conditions beyond text: `kind`, one account, and an inclusive positive amount range in its currency. */
export function ruleConditionsMet(t, rule) {
  const kind = t.originalKind ?? t.kind;
  if (rule.kind && kind !== rule.kind) return false;
  if (rule.accountId && t.accountId !== rule.accountId) return false;
  const amount = Number(t.amount);
  if (rule.min !== undefined && !(amount >= Number(rule.min))) return false;
  if (rule.max !== undefined && !(amount <= Number(rule.max))) return false;
  return true;
}
/** A rule's text as it is looked for, kept with the rule: every transaction asks for it. */
const needles = new WeakMap();
const needleOf = rule => {
  const kept = needles.get(rule);
  if (kept?.text === rule.text) return kept.needle;
  const needle = normalise(rule.text).trim();
  needles.set(rule, { text: rule.text, needle });
  return needle;
};
/** Does a rule (its text, or the whole rule with its conditions) match this transaction, as categorize() would? */
export const ruleMatches = (t, rule) => {
  const whole = typeof rule === 'string' ? { text: rule } : rule;
  const needle = needleOf(whole);
  return Boolean(needle) && ruleConditionsMet(t, whole) && ruleHaystack(t).includes(needle);
};
export { normaliseText };

/** The first user rule whose text is in the description or counterparty and whose conditions hold. */
function byRules(haystack, rules, t) {
  for (const rule of rules || []) {
    const needle = needleOf(rule);
    if (needle && haystack.includes(needle) && CATEGORIES.includes(rule.category) && ruleConditionsMet(t, rule)) {
      return rule.category;
    }
  }
  return null;
}

/** Category for a transaction `t`: description, counterparty?, mcc?, bankCode?, category? (from the source), kind. */
export function categorize(transaction, rules = []) {
  const t = transaction.originalKind ? { ...transaction, kind: transaction.originalKind } : transaction;
  // Real transfers keep their category; ones Olvos turned into transfers (originalKind) are re-evaluated.
  if ((t.kind === 'Transfer' || t.kind === 'Contribution') && !t.originalKind) return t.category || 'Internal transfer';
  const haystack = ruleHaystack(t);
  const fromRule = byRules(haystack, rules, transaction);
  if (fromRule) return fromRule;
  if (t.category && t.category !== 'Uncategorized') return t.category;
  // The shop's own code before any word: "Pocket Cafe" is a cafe.
  const fromMcc = byMcc(t.mcc);
  if (fromMcc) return fromMcc;
  for (const [pattern, category] of OWN_MONEY_LIST) if (pattern.test(haystack)) return category;
  const line = normalise(t.description);
  if (TOP_UP.test(line)) return 'Internal transfer';
  if (t.kind === 'Expense' && CARD_PAID.test(line)) return 'Card repayment';
  if (t.kind === 'Expense' && INSTANT_FEE.test(line)) return 'Fees & charges';
  for (const [pattern, category] of MERCHANT_LIST) {
    if (pattern.test(haystack)) {
      // Income and spending categories don't mix (transfers fit either direction).
      if (t.kind === 'Income' && category !== 'Salary' && !TRANSFER_CATEGORIES.has(category)) continue;
      if (t.kind === 'Expense' && category === 'Salary') continue;
      return category;
    }
  }
  const text = normalise(t.description);
  if (t.kind === 'Expense' && (TO_PERSON.test(text) || INSTANT_PERSON.test(text))) return 'Payments to people';
  if (t.kind === 'Income' && (FROM_PERSON.test(text) || INSTANT_PERSON.test(text))) return 'Money from people';
  return byBankCode(t.bankCode, t.kind) ?? (t.kind === 'Income' ? 'Other income' : 'Uncategorized');
}
