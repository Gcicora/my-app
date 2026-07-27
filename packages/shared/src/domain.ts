/**
 * Core domain vocabulary: jurisdictions, categories and confidence.
 *
 * These are the values the calculation engine switches on. Adding a value here
 * forces the rule tables to be updated, because the rule lookups are exhaustive.
 */

/* ------------------------------------------------------------------ */
/* Canadian jurisdictions                                              */
/* ------------------------------------------------------------------ */

export const PROVINCE_CODES = [
  'AB',
  'BC',
  'MB',
  'NB',
  'NL',
  'NS',
  'NT',
  'NU',
  'ON',
  'PE',
  'QC',
  'SK',
  'YT',
] as const;

export type ProvinceCode = (typeof PROVINCE_CODES)[number];

/* ------------------------------------------------------------------ */
/* U.S. jurisdictions                                                  */
/* ------------------------------------------------------------------ */

export const US_STATE_CODES = [
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
] as const;

export type UsStateCode = (typeof US_STATE_CODES)[number];

/* ------------------------------------------------------------------ */
/* Product categories                                                  */
/* ------------------------------------------------------------------ */

/**
 * Categories the MVP can estimate duty for. Anything outside this list is
 * either `regulated` (hard-blocked) or `unknown` (manual review required).
 */
export const SUPPORTED_CATEGORIES = [
  'clothing',
  'footwear',
  'consumer_electronics',
  'small_appliances',
  'toys_and_games',
  'cosmetics_personal_care',
  'household_goods',
  'grocery_packaged_food',
  'furniture_home_decor',
  'automotive_accessories',
  'books_and_media',
] as const;

export type SupportedCategory = (typeof SUPPORTED_CATEGORIES)[number];

/**
 * Categories that are out of scope for the MVP for legal reasons. When one of
 * these is detected the app refuses to produce a verdict.
 *
 * This list is checked BEFORE any calculation runs — see `guardCategory`.
 */
export const REGULATED_CATEGORIES = [
  'alcohol',
  'tobacco',
  'cannabis',
  'weapons',
  'ammunition',
  'prescription_medication',
  'controlled_substances',
  'gambling_products',
  'vehicles',
] as const;

export type RegulatedCategory = (typeof REGULATED_CATEGORIES)[number];

/** Everything the app can be told about a product's category. */
export type ProductCategory = SupportedCategory | RegulatedCategory | 'unknown';

export const ALL_CATEGORIES: readonly ProductCategory[] = [
  ...SUPPORTED_CATEGORIES,
  ...REGULATED_CATEGORIES,
  'unknown',
];

export function isRegulatedCategory(category: ProductCategory): category is RegulatedCategory {
  return (REGULATED_CATEGORIES as readonly string[]).includes(category);
}

export function isSupportedCategory(category: ProductCategory): category is SupportedCategory {
  return (SUPPORTED_CATEGORIES as readonly string[]).includes(category);
}

/**
 * Keyword hints used to map free-text categories (from a barcode database or a
 * vision model) onto our taxonomy. Deliberately conservative: a miss returns
 * `unknown` and asks the user, rather than guessing a duty rate.
 *
 * The regulated patterns are intentionally broad — a false positive costs the
 * user one tap, a false negative gives shopping advice on restricted goods.
 */
/**
 * Builds a case-insensitive keyword matcher that also accepts regular plural
 * forms. Anchoring with `\b` alone would miss "cigarettes" while matching
 * "cigarette", which is exactly the kind of gap that must not exist on the
 * regulated list.
 */
function keywordPattern(keywords: readonly string[]): RegExp {
  return new RegExp(String.raw`\b(?:${keywords.join('|')})(?:e?s)?\b`, 'i');
}

const REGULATED_PATTERNS: ReadonlyArray<readonly [RegExp, RegulatedCategory]> = [
  [
    keywordPattern([
      'beer',
      'wine',
      'spirits',
      'liquor',
      'vodka',
      'whisk(?:e)?y',
      'rum',
      'gin',
      'tequila',
      'cider',
      'alcohol(?:ic)?',
      'brew',
      'champagne',
      'liqueur',
      'bourbon',
      'scotch',
      'seltzer',
      'proof',
    ]),
    'alcohol',
  ],
  [
    keywordPattern([
      'cigar',
      'cigarette',
      'tobacco',
      'vape',
      'vaping',
      'e-?liquid',
      'nicotine',
      'snuff',
      'shisha',
      'hookah',
      'rolling\\s*paper',
    ]),
    'tobacco',
  ],
  [
    keywordPattern(['cannabis', 'marijuana', 'thc', 'cbd', 'hemp\\s*flower', 'edible']),
    'cannabis',
  ],
  [
    keywordPattern([
      'firearm',
      'gun',
      'rifle',
      'shotgun',
      'pistol',
      'handgun',
      'weapon',
      'crossbow',
      'taser',
      'pepper\\s*spray',
      'switchblade',
    ]),
    'weapons',
  ],
  [
    keywordPattern(['ammunition', 'ammo', 'cartridge', 'bullet', 'primer', 'gunpowder']),
    'ammunition',
  ],
  [
    keywordPattern([
      'prescription',
      'pharmacy\\s*only',
      'rx',
      'antibiotic',
      'insulin',
      'opioid',
    ]),
    'prescription_medication',
  ],
  [keywordPattern(['controlled\\s*substance', 'narcotic', 'steroid']), 'controlled_substances'],
  [
    keywordPattern(['lottery', 'casino', 'gambling', 'scratch\\s*card', 'betting']),
    'gambling_products',
  ],
  [
    /\b(?:car|truck|motorcycle|atv|snowmobile)\s*(?:for\s*sale|vehicle|importation)\b/i,
    'vehicles',
  ],
];

const SUPPORTED_PATTERNS: ReadonlyArray<readonly [RegExp, SupportedCategory]> = [
  [
    keywordPattern([
      'shoe',
      'sneaker',
      'boot',
      'sandal',
      'footwear',
      'runner',
      'loafer',
      'heel',
    ]),
    'footwear',
  ],
  [
    keywordPattern([
      'shirt',
      'pant',
      'jean',
      'jacket',
      'coat',
      'dress',
      'sweater',
      'hoodie',
      'sock',
      'apparel',
      'clothing',
      't-?shirt',
      'skirt',
      'blouse',
      'underwear',
      'legging',
      'fleece',
      'parka',
    ]),
    'clothing',
  ],
  [
    keywordPattern([
      'laptop',
      'phone',
      'tablet',
      'headphone',
      'earbud',
      'television',
      'tv',
      'camera',
      'console',
      'monitor',
      'electronic',
      'speaker',
      'smartwatch',
      'router',
      'drone',
    ]),
    'consumer_electronics',
  ],
  [
    keywordPattern([
      'blender',
      'toaster',
      'kettle',
      'microwave',
      'air\\s*fryer',
      'coffee\\s*maker',
      'vacuum',
      'mixer',
      'appliance',
    ]),
    'small_appliances',
  ],
  [
    keywordPattern([
      'toy',
      'lego',
      'puzzle',
      'board\\s*game',
      'doll',
      'action\\s*figure',
      'plush',
    ]),
    'toys_and_games',
  ],
  [
    keywordPattern([
      'shampoo',
      'lotion',
      'makeup',
      'cosmetic',
      'skincare',
      'perfume',
      'cologne',
      'deodorant',
      'toothpaste',
      'razor',
      'moisturi[sz]er',
    ]),
    'cosmetics_personal_care',
  ],
  [
    keywordPattern(['book', 'novel', 'magazine', 'dvd', 'blu-?ray', 'vinyl', 'cd']),
    'books_and_media',
  ],
  [
    keywordPattern([
      'sofa',
      'couch',
      'chair',
      'table',
      'desk',
      'lamp',
      'rug',
      'curtain',
      'furniture',
      'd[eé]cor',
      'mattress',
      'shelf',
    ]),
    'furniture_home_decor',
  ],
  [
    keywordPattern([
      'tire',
      'wiper',
      'floor\\s*mat',
      'car\\s*charger',
      'roof\\s*rack',
      'motor\\s*oil',
      'automotive',
    ]),
    'automotive_accessories',
  ],
  [
    keywordPattern([
      'cereal',
      'snack',
      'candy',
      'chocolate',
      'coffee',
      'tea',
      'pasta',
      'sauce',
      'grocery',
      'food',
      'juice',
      'cracker',
      'cookie',
      'chip',
    ]),
    'grocery_packaged_food',
  ],
  [
    keywordPattern([
      'towel',
      'bedding',
      'sheet',
      'pillow',
      'cookware',
      'pan',
      'pot',
      'storage\\s*bin',
      'cleaning',
      'detergent',
      'kitchenware',
      'household',
    ]),
    'household_goods',
  ],
];

/**
 * Best-effort mapping of a free-text category or product title onto our taxonomy.
 * Regulated patterns are checked first and always win.
 */
export function inferCategory(text: string | null | undefined): ProductCategory {
  if (!text) return 'unknown';
  for (const [pattern, category] of REGULATED_PATTERNS) {
    if (pattern.test(text)) return category;
  }
  for (const [pattern, category] of SUPPORTED_PATTERNS) {
    if (pattern.test(text)) return category;
  }
  return 'unknown';
}

/* ------------------------------------------------------------------ */
/* Origin and trade agreements                                         */
/* ------------------------------------------------------------------ */

/**
 * Where the goods were manufactured. This — not where they were bought —
 * determines the tariff treatment.
 */
export type CountryOfOrigin = string; // ISO 3166-1 alpha-2, or 'UNKNOWN'

export const UNKNOWN_ORIGIN = 'UNKNOWN';

/** CUSMA/USMCA parties. Goods originating here may qualify for duty-free entry. */
export const CUSMA_COUNTRIES = ['US', 'MX', 'CA'] as const;

export type CusmaEligibility = 'eligible' | 'not_eligible' | 'unknown';

export function inferCusmaEligibility(origin: CountryOfOrigin | null): CusmaEligibility {
  if (!origin || origin === UNKNOWN_ORIGIN) return 'unknown';
  return (CUSMA_COUNTRIES as readonly string[]).includes(origin.toUpperCase())
    ? 'eligible'
    : 'not_eligible';
}

/* ------------------------------------------------------------------ */
/* Confidence                                                          */
/* ------------------------------------------------------------------ */

/** A confidence value constrained to [0, 1]. */
export type Confidence = number;

export function clampConfidence(value: number): Confidence {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Overall confidence is the product of its components, not the average: a
 * chain of estimates is only as trustworthy as its weakest link, and averaging
 * would let a certain FX rate mask an unknown duty rate.
 */
export function combineConfidence(...values: readonly Confidence[]): Confidence {
  if (values.length === 0) return 0;
  return clampConfidence(values.reduce((acc, v) => acc * clampConfidence(v), 1));
}

export type ConfidenceBand = 'high' | 'medium' | 'low';

export function confidenceBand(value: Confidence): ConfidenceBand {
  if (value >= 0.75) return 'high';
  if (value >= 0.45) return 'medium';
  return 'low';
}
