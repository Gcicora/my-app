/**
 * The expandable calculation breakdown.
 *
 * Every number the verdict rests on, in the order the chain computes them, so a
 * sceptical user can follow the arithmetic from the shelf price to the verdict.
 * Duty is shown as a range whenever the engine produced one — never flattened
 * to a single figure the app cannot justify.
 */

import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ItemCalculation } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Card, DataRow, Divider, Notice } from './ui';
import { formatMoney, formatPercent, formatRate, type SupportedLanguage } from '@/i18n';
import { useSettingsStore } from '@/state/settings-store';

export function CalculationBreakdown({
  calculation,
}: {
  calculation: ItemCalculation;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const usd = (minor: number) => formatMoney(minor, 'USD', language);
  const cad = (minor: number) => formatMoney(minor, 'CAD', language);

  const customs = calculation.customs;

  return (
    <Card style={{ gap: theme.spacing.lg }}>
      {/* --- U.S. side --- */}
      <Section title={t('result.sections.usSide')}>
        <DataRow
          label={t('result.lines.shelfPrice')}
          value={usd(calculation.usShelfPriceUsd.minor)}
        />
        {calculation.usDiscountUsd.minor > 0 ? (
          <DataRow
            label={t('result.lines.discount')}
            value={`− ${usd(calculation.usDiscountUsd.minor)}`}
            tone="positive"
          />
        ) : null}
        <DataRow
          label={t('result.lines.taxableSubtotal')}
          value={usd(calculation.usTaxableSubtotalUsd.minor)}
        />
        <DataRow
          label={t('result.lines.salesTax', {
            rate: formatPercent(calculation.usBreakdown.appliedRatePercent, language, 3),
          })}
          value={usd(calculation.usSalesTaxUsd.minor)}
          sublabel={
            calculation.usBreakdown.exemptionApplied
              ? t('reason.approximateSalesTax')
              : undefined
          }
        />
        <DataRow
          label={t('result.lines.usCheckoutTotal')}
          value={usd(calculation.usCheckoutTotalUsd.minor)}
          emphasis
        />
        {calculation.usBreakdown.isApproximate ? (
          <Notice body={t('reason.approximateSalesTax')} tone="warning" />
        ) : null}
      </Section>

      <Divider />

      {/* --- Conversion --- */}
      <Section title={t('result.sections.conversion')}>
        <DataRow
          label={t('result.lines.baseRate')}
          value={formatRate(calculation.baseUsdCadRate, language)}
          sublabel={t('fx.observationDate', { date: calculation.exchangeRateObservationDate })}
        />
        <DataRow
          label={t('result.lines.cardMarkup')}
          value={formatPercent(calculation.cardMarkupPercent, language, 2)}
        />
        <DataRow
          label={t('result.lines.effectiveRate')}
          value={formatRate(calculation.effectiveUsdCadRate, language)}
          emphasis
        />
        <DataRow
          label={t('result.lines.convertedTotal')}
          value={cad(calculation.usCheckoutTotalCad.minor)}
          emphasis
        />
      </Section>

      <Divider />

      {/* --- Border --- */}
      <Section title={t('result.sections.border')}>
        <DataRow
          label={t('result.lines.exemptAmount')}
          value={cad(customs.exemptValue.minor)}
          tone="positive"
        />
        <DataRow
          label={t('result.lines.dutiableAmount')}
          value={cad(customs.dutiableValue.minor)}
        />

        {customs.isRange ? (
          <>
            <DataRow
              label={t('result.lines.duty')}
              value={t('result.dutyRange', {
                low: cad(customs.low.duty.minor),
                high: cad(customs.high.duty.minor),
              })}
              sublabel={t('result.dutyRangeHelp')}
            />
            <DataRow
              label={t('result.lines.borderTotal')}
              value={t('result.dutyRange', {
                low: cad(customs.low.total.minor),
                high: cad(customs.high.total.minor),
              })}
              emphasis
            />
          </>
        ) : (
          <>
            <DataRow
              label={t('result.lines.duty')}
              value={cad(calculation.estimatedBorderDutyCad.minor)}
              sublabel={formatPercent(customs.expected.dutyRatePercent, language, 2)}
            />
            <DataRow
              label={t('result.lines.importTaxes')}
              value={cad(customs.expected.gstHst.minor)}
            />
            {customs.expected.pstQst.minor > 0 ? (
              <DataRow
                label={t('result.lines.provincialTax', {
                  label: calculation.canadianTaxBreakdown?.provincialLabel ?? 'PST',
                })}
                value={cad(customs.expected.pstQst.minor)}
              />
            ) : null}
            <DataRow
              label={t('result.lines.borderTotal')}
              value={cad(calculation.estimatedBorderTotalCad.minor)}
              emphasis
            />
          </>
        )}

        <DataRow
          label={t('result.lines.allInTotal')}
          value={cad(calculation.estimatedAllInUsPurchaseCad.minor)}
          emphasis
        />

        {customs.assumptions.map((assumption, index) => (
          <AppText
            key={`${assumption.code}-${index}`}
            variant="caption"
            color={theme.colors.textSecondary}
          >
            • {t(`customs.assumption.${assumption.code}`, assumption.params ?? {})}
          </AppText>
        ))}

        <Notice body={t('customs.disclaimer')} tone="info" />
      </Section>

      <Divider />

      {/* --- Canadian side --- */}
      <Section title={t('result.sections.canadianSide')}>
        {calculation.canadianShelfPriceCad === null ? (
          <AppText variant="footnote" color={theme.colors.textTertiary}>
            {t('result.noComparison')}
          </AppText>
        ) : (
          <>
            <DataRow
              label={t('result.lines.canadianShelf')}
              value={cad(calculation.canadianShelfPriceCad.minor)}
            />
            <DataRow
              label={t('result.lines.canadianTax')}
              value={cad(calculation.canadianSalesTaxCad?.minor ?? 0)}
              sublabel={
                calculation.canadianTaxBreakdown
                  ? formatPercent(
                      calculation.canadianTaxBreakdown.combinedRatePercent,
                      language,
                      3,
                    )
                  : undefined
              }
            />
            <DataRow
              label={t('result.lines.canadianTotal')}
              value={cad(calculation.canadianCheckoutTotalCad?.minor ?? 0)}
              emphasis
            />
          </>
        )}
      </Section>

      <Divider />

      {/* --- Comparison --- */}
      <Section title={t('result.sections.comparison')}>
        <DataRow
          label={
            calculation.estimatedSavingsCad.minor >= 0
              ? t('result.lines.savings')
              : t('result.lines.extraCost')
          }
          value={cad(Math.abs(calculation.estimatedSavingsCad.minor))}
          emphasis
          tone={calculation.estimatedSavingsCad.minor > 0 ? 'positive' : 'negative'}
        />
        {calculation.estimatedSavingsPercent !== null ? (
          <DataRow
            label="%"
            value={formatPercent(Math.abs(calculation.estimatedSavingsPercent), language)}
          />
        ) : null}
      </Section>

      {/* --- Why this verdict --- */}
      <View style={{ gap: theme.spacing.xs }}>
        {calculation.verdictResult.reasons.map((reason, index) => (
          <AppText
            key={`${reason.code}-${index}`}
            variant="caption"
            color={
              reason.severity === 'critical'
                ? theme.colors.danger
                : reason.severity === 'warning'
                  ? theme.colors.warning
                  : theme.colors.textSecondary
            }
          >
            {reason.severity === 'info' ? '•' : '⚠'}{' '}
            {t(`reason.${reason.code}`, {
              ...reason.params,
              threshold:
                reason.code === 'savingsBelowAmountThreshold'
                  ? cad(Number(reason.params?.thresholdMinor ?? 0))
                  : (reason.params?.thresholdPercent ?? ''),
            })}
          </AppText>
        ))}
      </View>

      <AppText variant="caption" color={theme.colors.textTertiary}>
        {t('settings.rulesVersion')}: {calculation.ruleVersionId} ·{' '}
        {t('settings.rulesVerified', { date: customs.sourceLastVerifiedAt })}
      </AppText>
    </Card>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <AppText
        variant="footnote"
        weight="bold"
        color={theme.colors.textSecondary}
        accessibilityRole="header"
      >
        {title.toUpperCase()}
      </AppText>
      {children}
    </View>
  );
}
