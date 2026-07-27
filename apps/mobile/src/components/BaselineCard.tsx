/**
 * Cross-source baseline card.
 *
 * Answers the question a shopper actually has about a Canadian price: *can I
 * trust this number?* So the agreement status is the headline, not the price —
 * a C$64.99 consensus from three agreeing retailers and a C$64.99 guess from
 * one marketplace listing look completely different here.
 *
 * Rejected outliers are shown rather than hidden. A user who sees "Reseller
 * C$1,899.99 — excluded, 192% above the others" understands the app is being
 * careful; one who sees a silently cleaned number has to take it on faith.
 */

import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BaselineValidation } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Badge, Card, DataRow, Divider } from './ui';
import { formatMoney, formatPercent, type SupportedLanguage } from '@/i18n';
import { useSettingsStore } from '@/state/settings-store';

/** Status → glyph + tone. Colour is never the only signal. */
const STATUS_PRESENTATION = {
  corroborated: { glyph: '✓✓', tone: 'success' as const },
  single_source: { glyph: '✓', tone: 'warning' as const },
  conflicting: { glyph: '⚠', tone: 'danger' as const },
  insufficient: { glyph: '○', tone: 'neutral' as const },
};

export function BaselineCard({
  baseline,
  compact = false,
}: {
  baseline: BaselineValidation;
  /** Headline only — used on the result screen above the full breakdown. */
  compact?: boolean;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const presentation = STATUS_PRESENTATION[baseline.status];
  const money = (minor: number) => formatMoney(minor, 'CAD', language);

  return (
    <Card style={{ gap: theme.spacing.md }}>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
          {t('baseline.title').toUpperCase()}
        </AppText>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.sm,
            flexWrap: 'wrap',
          }}
        >
          <Badge
            label={t(`baseline.status.${baseline.status}`)}
            tone={presentation.tone}
            glyph={presentation.glyph}
            accessibilityLabel={t('a11y.baselineStatus', {
              status: t(`baseline.status.${baseline.status}`),
              sources: baseline.independentSourceCount,
            })}
          />
          {baseline.isDemoData ? (
            <Badge label={t('common.demoData')} tone="demo" glyph="◆" />
          ) : null}
        </View>

        {baseline.consensusPriceCad ? (
          <AppText variant="title2" weight="heavy">
            {money(baseline.consensusPriceCad.minor)}
          </AppText>
        ) : null}

        <AppText variant="caption" color={theme.colors.textSecondary}>
          {t(`baseline.explanation.${baseline.status}`, {
            sources: baseline.independentSourceCount,
            count: baseline.independentSourceCount,
          })}
        </AppText>
      </View>

      {compact ? null : (
        <>
          {/* Range across the sources that agreed. */}
          {baseline.lowPriceCad && baseline.highPriceCad && baseline.acceptedCount > 1 ? (
            <View style={{ gap: 0 }}>
              <DataRow
                label={t('baseline.range')}
                value={`${money(baseline.lowPriceCad.minor)} – ${money(baseline.highPriceCad.minor)}`}
              />
              {baseline.spreadPercent !== null ? (
                <DataRow
                  label={t('baseline.spread')}
                  value={formatPercent(baseline.spreadPercent, language)}
                  tone={baseline.status === 'conflicting' ? 'negative' : 'default'}
                />
              ) : null}
            </View>
          ) : null}

          {/* Who contributed. */}
          {baseline.contributingSources.length > 0 ? (
            <View style={{ gap: theme.spacing.xs }}>
              <Divider />
              <AppText variant="caption" weight="semibold" color={theme.colors.textSecondary}>
                {t('baseline.contributing').toUpperCase()}
              </AppText>
              {baseline.contributingSources.map((source, index) => (
                <DataRow
                  key={`${source.sourceId}-${index}`}
                  label={source.retailer}
                  value={money(source.priceCad.minor)}
                  sublabel={t(`baseline.trust.${source.sourceTrust}`)}
                />
              ))}
            </View>
          ) : null}

          {/* Rejected listings, shown rather than quietly dropped. */}
          {baseline.rejected.length > 0 ? (
            <View style={{ gap: theme.spacing.xs }}>
              <Divider />
              <AppText variant="caption" weight="semibold" color={theme.colors.textSecondary}>
                {t('baseline.excluded').toUpperCase()}
              </AppText>
              {baseline.rejected.map((entry, index) => (
                <DataRow
                  key={`${entry.offerId}-${index}`}
                  label={entry.retailer}
                  value={money(entry.priceCad.minor)}
                  tone="muted"
                  sublabel={
                    entry.deviationPercent === null
                      ? t(`baseline.rejected.${entry.reasonCode}`)
                      : t('baseline.rejected.priceOutlierDetail', {
                          percent: formatPercent(Math.abs(entry.deviationPercent), language, 0),
                          direction: t(
                            entry.deviationPercent > 0
                              ? 'baseline.rejected.above'
                              : 'baseline.rejected.below',
                          ),
                        })
                  }
                />
              ))}
            </View>
          ) : null}

          {/* Caveats. */}
          {baseline.warningKeys.length > 0 ? (
            <View style={{ gap: 2 }}>
              {baseline.warningKeys.map((key) => (
                <AppText key={key} variant="caption" color={theme.colors.textSecondary}>
                  • {t(key)}
                </AppText>
              ))}
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

/**
 * Per-source outcome list for the offers screen.
 *
 * Shows what each configured source did, including the ones that could not
 * answer. "Walmart.ca — not configured" is more useful than that source simply
 * being absent from the list with no explanation.
 */
export function SourceOutcomeList({
  outcomes,
}: {
  outcomes: readonly {
    sourceId: string;
    displayName: string;
    status: string;
    offerCount: number;
    reasonCode: string | null;
  }[];
}): React.JSX.Element | null {
  const { theme } = useTheme();
  const { t } = useTranslation();

  if (outcomes.length === 0) return null;

  return (
    <Card tone="sunken" style={{ gap: theme.spacing.xs }}>
      <AppText variant="caption" weight="bold" color={theme.colors.textSecondary}>
        {t('baseline.sources').toUpperCase()}
      </AppText>
      {outcomes.map((outcome) => {
        const succeeded = outcome.offerCount > 0;
        return (
          <View
            key={outcome.sourceId}
            accessible
            accessibilityLabel={`${outcome.displayName}: ${
              succeeded
                ? t('baseline.source.offerCount', { count: outcome.offerCount })
                : t(outcome.reasonCode ?? 'baseline.source.noResults')
            }`}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: theme.spacing.sm,
              minHeight: 28,
            }}
          >
            <AppText variant="caption" color={theme.colors.text}>
              {succeeded ? '✓' : '○'} {outcome.displayName}
            </AppText>
            <AppText
              variant="caption"
              color={succeeded ? theme.colors.textSecondary : theme.colors.textTertiary}
            >
              {succeeded
                ? t('baseline.source.offerCount', { count: outcome.offerCount })
                : t(outcome.reasonCode ?? 'baseline.source.noResults', {
                    source: outcome.displayName,
                    defaultValue: t('baseline.source.noResults'),
                  })}
            </AppText>
          </View>
        );
      })}
    </Card>
  );
}
