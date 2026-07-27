/**
 * The verdict hero.
 *
 * This is the thing the user came for and it must be readable in under a second
 * at arm's length in a shop. Hierarchy, top to bottom:
 *   1. BUY / MAYBE / SKIP, huge, with a glyph
 *   2. Estimated saving in dollars and percent
 *   3. The two totals being compared
 *
 * Colour never carries meaning alone: each verdict has a distinct glyph
 * (✓ / ? / ✕) and the word itself.
 */

import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ItemCalculation } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import { verdictColors } from '@/theme/tokens';
import { AppText, Badge, Card, DataRow } from './ui';
import { formatMoney, formatPercent, type SupportedLanguage } from '@/i18n';
import { useSettingsStore } from '@/state/settings-store';

const VERDICT_GLYPHS: Record<string, string> = {
  BUY: '✓',
  MAYBE: '?',
  SKIP: '✕',
  BLOCKED: '⊘',
};

export function VerdictCard({
  calculation,
}: {
  calculation: ItemCalculation;
}): React.JSX.Element {
  const { theme, scaleFont } = useTheme();
  const { t } = useTranslation();
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const { verdict, estimatedSavingsCad, estimatedSavingsPercent } = calculation;
  const colors = verdictColors(theme, verdict);
  const isPositive = estimatedSavingsCad.minor > 0;

  const savingsLabel = isPositive
    ? t('result.estimatedSaving')
    : t('result.estimatedExtraCost');
  const savingsAmount = formatMoney(Math.abs(estimatedSavingsCad.minor), 'CAD', language);
  const savingsPercentText = formatPercent(
    estimatedSavingsPercent === null ? null : Math.abs(estimatedSavingsPercent),
    language,
  );

  return (
    <Card
      style={{
        backgroundColor: colors.surface,
        borderColor: colors.main,
        borderWidth: 2,
        gap: theme.spacing.lg,
      }}
    >
      {/* 1. Verdict */}
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={t('a11y.verdictBadge', { verdict: t(`result.verdict.${verdict}`) })}
        style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md }}
      >
        <View
          style={{
            width: scaleFont(56),
            height: scaleFont(56),
            borderRadius: theme.radius.md,
            backgroundColor: colors.main,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AppText variant="title1" weight="heavy" color="#FFFFFF" accessibilityLabel="">
            {VERDICT_GLYPHS[verdict]}
          </AppText>
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="hero" weight="heavy" color={colors.text}>
            {t(`result.verdict.${verdict}`)}
          </AppText>
          <AppText variant="footnote" color={theme.colors.textSecondary}>
            {t(`result.verdictHint.${verdict}`)}
          </AppText>
        </View>
      </View>

      {/* 2. Savings */}
      {calculation.canadianCheckoutTotalCad === null ? (
        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="footnote" color={theme.colors.textSecondary}>
            {t('result.estimatedSaving')}
          </AppText>
          <AppText variant="title2" weight="bold" color={theme.colors.textTertiary}>
            {t('result.noComparison')}
          </AppText>
        </View>
      ) : (
        <View
          accessible
          accessibilityLabel={t('a11y.savingsAnnouncement', {
            amount: savingsAmount,
            percent: savingsPercentText,
          })}
          style={{ gap: theme.spacing.xs }}
        >
          <AppText variant="footnote" color={theme.colors.textSecondary}>
            {savingsLabel}
          </AppText>
          <AppText
            variant="title1"
            weight="heavy"
            color={isPositive ? colors.text : theme.colors.skipText}
          >
            {savingsAmount}
            {estimatedSavingsPercent === null ? '' : `  ·  ${savingsPercentText}`}
          </AppText>
        </View>
      )}

      {/* 3. The two totals */}
      <View style={{ gap: 2 }}>
        <DataRow
          label={t('result.usAllIn')}
          value={formatMoney(calculation.estimatedAllInUsPurchaseCad.minor, 'CAD', language)}
          emphasis
        />
        <DataRow
          label={t('result.canadianCost')}
          value={
            calculation.canadianCheckoutTotalCad
              ? formatMoney(calculation.canadianCheckoutTotalCad.minor, 'CAD', language)
              : '—'
          }
          emphasis
          tone={calculation.canadianCheckoutTotalCad ? 'default' : 'muted'}
        />
      </View>

      {/* Confidence and freshness */}
      <View style={{ flexDirection: 'row', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
        <Badge
          label={`${t('result.confidence')}: ${t(
            `result.confidenceBand.${calculation.verdictResult.confidenceBand}`,
          )}`}
          tone={
            calculation.verdictResult.confidenceBand === 'high'
              ? 'success'
              : calculation.verdictResult.confidenceBand === 'medium'
                ? 'warning'
                : 'danger'
          }
          glyph={
            calculation.verdictResult.confidenceBand === 'high'
              ? '●'
              : calculation.verdictResult.confidenceBand === 'medium'
                ? '◐'
                : '○'
          }
        />
        <Badge
          label={t('result.freshness', { date: calculation.exchangeRateObservationDate })}
          tone="neutral"
          glyph="⟳"
        />
      </View>
    </Card>
  );
}

/**
 * The blocked-category card. Deliberately does NOT show any price or
 * calculation — BorderWorth must not give purchasing guidance on regulated
 * goods, so there is nothing here to accidentally read as advice.
 */
export function BlockedCategoryCard({ detailKey }: { detailKey: string }): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();

  return (
    <Card
      style={{
        borderColor: theme.colors.borderStrong,
        borderWidth: 2,
        gap: theme.spacing.md,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md }}>
        <AppText variant="title1" accessibilityLabel="">
          ⊘
        </AppText>
        <AppText variant="title3" weight="bold" accessibilityRole="header">
          {t('result.verdict.BLOCKED')}
        </AppText>
      </View>
      <AppText variant="body">{t('category.blocked.message')}</AppText>
      <AppText variant="footnote" color={theme.colors.textSecondary}>
        {t(detailKey)}
      </AppText>
    </Card>
  );
}
