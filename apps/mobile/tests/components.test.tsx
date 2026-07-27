/**
 * Component tests.
 *
 * Focused on the two things that would be most damaging to get wrong in the UI:
 *  1. The verdict is legible without relying on colour — the word and glyph are
 *     both present, in both languages.
 *  2. The C$200 cliff and other warnings actually render, rather than being
 *     swallowed by a happy-path layout.
 */

import { render, screen } from '@testing-library/react-native';
import {
  CURRENT_RULESET,
  calculateItem,
  calculateExemptions,
  computeEffectiveRate,
  validateBaseline,
  type BaselineObservation,
  type ItemCalculation,
} from '@borderworth/calculation-engine';
import { cad, usd, rateFromDecimal, rateFromPercent } from '@borderworth/shared';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { VerdictCard, BlockedCategoryCard } from '@/components/VerdictCard';
import { ExemptionMeter } from '@/components/ExemptionMeter';
import { CalculationBreakdown } from '@/components/CalculationBreakdown';
import { BaselineCard, SourceOutcomeList } from '@/components/BaselineCard';
import { initI18n, changeLanguage, formatMoney } from '@/i18n';
import { useSettingsStore } from '@/state/settings-store';

initI18n('en');

const THRESHOLDS = {
  minSavingsCadMinor: 1000,
  minSavingsPercent: 10,
  minConfidenceForBuy: 0.6,
  uncertaintyBandFraction: 0.5,
};

const RATE = computeEffectiveRate(
  {
    id: '00000000-0000-4000-8000-000000000001',
    baseUsdCadRateNano: rateFromDecimal(1.36),
    observationDate: '2026-07-27',
    retrievedAt: '2026-07-27T15:00:00.000Z',
    provider: 'test',
    isFallbackObservation: false,
    kind: 'official_reference',
  },
  { cardMarkupPercent: 2.5, staleAfterHours: 36, now: new Date('2026-07-27T15:00:00.000Z') },
);

const TAX = {
  stateCode: 'VT' as const,
  zipCode: '05401',
  city: 'Burlington',
  stateRateNano: rateFromPercent(6),
  countyRateNano: 0,
  cityRateNano: 0,
  specialRateNano: 0,
  combinedRateNano: rateFromPercent(6),
  taxability: 'taxable' as const,
  exemptionThresholdMinor: null,
  source: 'test',
  confidence: 1,
  effectiveDate: '2026-01-01',
  isStateLevelApproximation: false,
};

function buildCalculation(
  overrides: Partial<Parameters<typeof calculateItem>[0]> = {},
): ItemCalculation {
  return calculateItem({
    product: {
      name: 'Quilted Vest',
      brand: 'Northbound',
      model: null,
      category: 'clothing',
      packageSize: null,
      countryOfOrigin: 'US',
    },
    quantity: 1,
    unitShelfPriceUsd: usd(7999),
    usStateCode: 'VT',
    salesTaxEstimate: TAX,
    exchangeRate: RATE,
    provinceCode: 'QC',
    exemptValueCad: cad(11_800),
    dutiableValueCad: cad(0),
    exemptionCliffTriggered: false,
    selectedOffer: null,
    manualCanadianPriceCad: cad(19_999),
    thresholds: THRESHOLDS,
    ruleSet: CURRENT_RULESET,
    identificationConfidence: 0.95,
    salesTaxConfidence: 0.95,
    ...overrides,
  });
}

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

beforeEach(() => {
  changeLanguage('en');
  useSettingsStore.setState((state) => ({
    ...state,
    language: 'en',
    settings: { ...state.settings, language: 'en', themePreference: 'light' },
  }));
});

describe('VerdictCard', () => {
  it('renders BUY with both a word and a glyph, not colour alone', () => {
    renderWithTheme(<VerdictCard calculation={buildCalculation()} />);
    expect(screen.getByText('BUY')).toBeTruthy();
    // The ✓ glyph carries the same meaning for colour-blind users.
    expect(screen.getByText('✓')).toBeTruthy();
  });

  it('renders SKIP when the U.S. option is more expensive', () => {
    const calculation = buildCalculation({ manualCanadianPriceCad: cad(9_000) });
    renderWithTheme(<VerdictCard calculation={calculation} />);
    expect(screen.getByText('SKIP')).toBeTruthy();
    expect(screen.getByText('✕')).toBeTruthy();
  });

  it('renders MAYBE and says so when there is no Canadian comparison', () => {
    const calculation = buildCalculation({ manualCanadianPriceCad: null });
    renderWithTheme(<VerdictCard calculation={calculation} />);
    expect(screen.getByText('MAYBE')).toBeTruthy();
    expect(screen.getByText('No Canadian price yet')).toBeTruthy();
  });

  it('shows the saving amount', () => {
    const calculation = buildCalculation();
    renderWithTheme(<VerdictCard calculation={calculation} />);
    const expected = formatMoney(Math.abs(calculation.estimatedSavingsCad.minor), 'CAD', 'en');
    expect(screen.getByText(new RegExp(expected.replace(/[$.]/g, '\\$&')))).toBeTruthy();
  });

  it('shows the exchange-rate date so freshness is always visible', () => {
    renderWithTheme(<VerdictCard calculation={buildCalculation()} />);
    expect(screen.getByText(/2026-07-27/)).toBeTruthy();
  });

  it('renders in French when the language changes', () => {
    changeLanguage('fr');
    useSettingsStore.setState((state) => ({ ...state, language: 'fr' }));
    renderWithTheme(<VerdictCard calculation={buildCalculation()} />);
    expect(screen.getByText('ACHETER')).toBeTruthy();
    expect(screen.getByText('Économie estimée')).toBeTruthy();
  });
});

describe('BlockedCategoryCard', () => {
  it('shows the required message and no price at all', () => {
    renderWithTheme(<BlockedCategoryCard detailKey="category.blocked.detail.alcohol" />);
    expect(
      screen.getByText(
        'This product category is not supported by BorderWorth. Consult the applicable official Canadian import rules.',
      ),
    ).toBeTruthy();
    // Critically: no dollar figure is rendered anywhere on this card.
    expect(screen.queryByText(/C\$|US\$/)).toBeNull();
  });

  it('renders the French message', () => {
    changeLanguage('fr');
    useSettingsStore.setState((state) => ({ ...state, language: 'fr' }));
    renderWithTheme(<BlockedCategoryCard detailKey="category.blocked.detail.alcohol" />);
    expect(screen.getByText(/n'est pas prise en charge par BorderWorth/)).toBeTruthy();
  });
});

describe('ExemptionMeter', () => {
  const travellers = [{ id: 't1', displayName: 'Camille', kind: 'adult' as const }];

  function exemptionFor(valueMinor: number, returnAt: string) {
    return calculateExemptions({
      departureAt: '2026-07-24T19:00:00.000Z',
      returnAt,
      travellers,
      items: [
        {
          itemId: 'i1',
          travellerId: 't1',
          declaredValueCad: cad(valueMinor),
          accompanies: true,
          description: 'Vest',
        },
      ],
      provinceCode: 'QC',
      ruleSet: CURRENT_RULESET,
    });
  }

  it('shows the 24-hour tier and remaining allowance', () => {
    renderWithTheme(
      <ExemptionMeter exemption={exemptionFor(10_000, '2026-07-26T01:00:00.000Z')} />,
    );
    expect(screen.getByText('24-hour exemption — C$200 per traveller')).toBeTruthy();
    expect(screen.getByText('Camille')).toBeTruthy();
  });

  it('renders the cliff warning when the exemption is forfeited', () => {
    renderWithTheme(
      <ExemptionMeter exemption={exemptionFor(25_000, '2026-07-26T01:00:00.000Z')} />,
    );
    // Appears both as the traveller's status chip and as the remaining-row label.
    expect(screen.getAllByText(/Exemption lost/).length).toBeGreaterThan(0);
    expect(screen.getByText(/removes the 24-hour exemption entirely/)).toBeTruthy();
  });

  it('warns that there is no exemption under 24 hours', () => {
    renderWithTheme(
      <ExemptionMeter exemption={exemptionFor(5_000, '2026-07-25T01:00:00.000Z')} />,
    );
    expect(screen.getByText('No exemption — under 24 hours')).toBeTruthy();
  });

  it('always shows the officer-decides notice', () => {
    renderWithTheme(
      <ExemptionMeter exemption={exemptionFor(5_000, '2026-07-26T01:00:00.000Z')} />,
    );
    expect(screen.getByText(/border officer makes the final decision/)).toBeTruthy();
  });
});

describe('CalculationBreakdown', () => {
  it('shows every stage of the chain', () => {
    renderWithTheme(<CalculationBreakdown calculation={buildCalculation()} />);
    expect(screen.getByText('IN THE UNITED STATES')).toBeTruthy();
    expect(screen.getByText('CONVERTED TO CANADIAN DOLLARS')).toBeTruthy();
    expect(screen.getByText('AT THE BORDER')).toBeTruthy();
    expect(screen.getByText('BUYING IT IN CANADA')).toBeTruthy();
  });

  it('shows the duty as a range when origin is unknown', () => {
    const calculation = buildCalculation({
      product: {
        name: 'Jacket',
        brand: null,
        model: null,
        category: 'clothing',
        packageSize: null,
        countryOfOrigin: null,
      },
      exemptValueCad: cad(0),
      dutiableValueCad: cad(11_800),
    });
    renderWithTheme(<CalculationBreakdown calculation={calculation} />);
    // Both the duty line and the border-total line render as ranges.
    expect(screen.getAllByText(/Between/).length).toBe(2);
    // Surfaced twice on purpose: once as a customs assumption, once as a
    // verdict reason, so the user sees it wherever they are looking.
    expect(screen.getAllByText(/Country of manufacture is unknown/).length).toBe(2);
  });

  it('always shows the customs disclaimer', () => {
    renderWithTheme(<CalculationBreakdown calculation={buildCalculation()} />);
    expect(screen.getByText(/This is an estimate, not a ruling/)).toBeTruthy();
  });

  it('records the rule version used', () => {
    renderWithTheme(<CalculationBreakdown calculation={buildCalculation()} />);
    expect(screen.getByText(new RegExp(CURRENT_RULESET.id))).toBeTruthy();
  });
});

/* ================================================================== */
/* BaselineCard                                                       */
/* ================================================================== */

describe('BaselineCard', () => {
  function observation(
    sourceId: string,
    retailer: string,
    priceMinor: number,
    overrides: Partial<BaselineObservation> = {},
  ): BaselineObservation {
    return {
      offerId: `${sourceId}-${priceMinor}`,
      sourceId,
      sourceTrust: 'primary_retailer',
      retailer,
      landedPriceCad: cad(priceMinor),
      matchScore: 0.95,
      matchTier: 'exact_upc',
      observedAt: '2026-07-27T12:00:00.000Z',
      isDemoData: false,
      ...overrides,
    };
  }

  const NOW = new Date('2026-07-27T15:00:00.000Z');

  it('leads with the agreement status, not just the price', () => {
    const baseline = validateBaseline(
      [
        observation('amazon-ca', 'Amazon.ca', 64_999),
        observation('walmart-ca', 'Walmart.ca', 65_999),
        observation('google-shopping', 'Best Buy', 63_999, { sourceTrust: 'aggregator' }),
      ],
      { now: NOW },
    );

    renderWithTheme(<BaselineCard baseline={baseline} />);
    expect(screen.getByText('Confirmed by several sources')).toBeTruthy();
    expect(screen.getByText(/3 independent sources agree/)).toBeTruthy();
  });

  it('names every contributing source', () => {
    const baseline = validateBaseline(
      [
        observation('amazon-ca', 'Amazon.ca', 64_999),
        observation('walmart-ca', 'Walmart.ca', 65_999),
      ],
      { now: NOW },
    );
    renderWithTheme(<BaselineCard baseline={baseline} />);
    expect(screen.getByText('Amazon.ca')).toBeTruthy();
    expect(screen.getByText('Walmart.ca')).toBeTruthy();
  });

  it('shows excluded outliers rather than hiding them', () => {
    const baseline = validateBaseline(
      [
        observation('amazon-ca', 'Amazon.ca', 64_999),
        observation('walmart-ca', 'Walmart.ca', 65_999),
        observation('google-shopping', 'Best Buy', 63_999),
        observation('google-shopping', 'Reseller', 199_999),
      ],
      { now: NOW },
    );

    renderWithTheme(<BaselineCard baseline={baseline} />);
    expect(screen.getByText('EXCLUDED LISTINGS')).toBeTruthy();
    expect(screen.getByText('Reseller')).toBeTruthy();
    // The reason is spelled out, so the exclusion is auditable by the user.
    expect(screen.getByText(/above the other sources/)).toBeTruthy();
  });

  it('warns clearly when sources disagree', () => {
    const baseline = validateBaseline(
      [
        observation('amazon-ca', 'Amazon.ca', 40_000),
        observation('walmart-ca', 'Walmart.ca', 65_000),
      ],
      { now: NOW },
    );
    renderWithTheme(<BaselineCard baseline={baseline} />);
    expect(screen.getByText('Sources disagree')).toBeTruthy();
    expect(screen.getByText(/can't support a confident BUY/)).toBeTruthy();
  });

  it('flags a single-source baseline as unverified', () => {
    const baseline = validateBaseline([observation('amazon-ca', 'Amazon.ca', 64_999)], {
      now: NOW,
    });
    renderWithTheme(<BaselineCard baseline={baseline} />);
    expect(screen.getByText('One source only')).toBeTruthy();
    expect(screen.getByText(/nothing has checked it/)).toBeTruthy();
  });

  it('renders in French', () => {
    changeLanguage('fr');
    useSettingsStore.setState((state) => ({ ...state, language: 'fr' }));
    const baseline = validateBaseline(
      [
        observation('amazon-ca', 'Amazon.ca', 64_999),
        observation('walmart-ca', 'Walmart.ca', 65_999),
      ],
      { now: NOW },
    );
    renderWithTheme(<BaselineCard baseline={baseline} />);
    expect(screen.getByText('Confirmé par plusieurs sources')).toBeTruthy();
    // One label per contributing source, so two sources means two labels.
    expect(screen.getAllByText('Directement du détaillant')).toHaveLength(2);
  });
});

/* ================================================================== */
/* SourceOutcomeList                                                  */
/* ================================================================== */

describe('SourceOutcomeList', () => {
  it('says which sources are not configured rather than omitting them', () => {
    renderWithTheme(
      <SourceOutcomeList
        outcomes={[
          {
            sourceId: 'amazon-ca',
            displayName: 'Amazon.ca',
            status: 'ok',
            offerCount: 2,
            reasonCode: null,
          },
          {
            sourceId: 'walmart-ca',
            displayName: 'Walmart.ca',
            status: 'unsupported',
            offerCount: 0,
            reasonCode: 'baseline.source.notConfigured',
          },
        ]}
      />,
    );

    expect(screen.getByText(/Amazon\.ca/)).toBeTruthy();
    expect(screen.getByText(/Walmart\.ca/)).toBeTruthy();
    expect(screen.getByText('Not set up on this build')).toBeTruthy();
    expect(screen.getByText('2 listings')).toBeTruthy();
  });

  it('renders nothing when there are no sources', () => {
    const { toJSON } = renderWithTheme(<SourceOutcomeList outcomes={[]} />);
    expect(toJSON()).toBeNull();
  });
});
