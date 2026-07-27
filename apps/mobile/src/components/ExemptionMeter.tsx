/**
 * Personal-exemption meter.
 *
 * The C$200 cliff is the hardest idea in the product to convey, so the meter
 * treats it specially: when the exemption is forfeited the bar turns into a
 * full-width warning state rather than simply reading "over", and the copy says
 * that the WHOLE basket became taxable, not just the excess.
 */

import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ExemptionResult, TravellerExemption } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Card, DataRow, Notice } from './ui';
import { formatMoney, type SupportedLanguage } from '@/i18n';
import { useSettingsStore } from '@/state/settings-store';

export function ExemptionMeter({
  exemption,
  travellerId,
}: {
  exemption: ExemptionResult;
  /** Show a single traveller; omit to show all of them. */
  travellerId?: string;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const travellers = travellerId
    ? exemption.perTraveller.filter((traveller) => traveller.travellerId === travellerId)
    : exemption.perTraveller;

  const tierKey = exemption.tier
    ? exemption.tier.labelKey.replace('exemption.tier.', '')
    : 'none';

  return (
    <Card style={{ gap: theme.spacing.md }}>
      <View style={{ gap: 2 }}>
        <AppText variant="footnote" weight="semibold" color={theme.colors.textSecondary}>
          {t('exemption.title')}
        </AppText>
        <AppText variant="callout" weight="bold">
          {t(`exemption.tier.${tierKey}`)}
        </AppText>
        <AppText variant="caption" color={theme.colors.textTertiary}>
          {t('exemption.duration', {
            days: exemption.durationLabel.days,
            hours: exemption.durationLabel.hours,
            minutes: exemption.durationLabel.minutes,
          })}
        </AppText>
      </View>

      {exemption.tier === null ? (
        <Notice body={t('exemption.warning.noExemptionUnder24h')} tone="warning" />
      ) : (
        travellers.map((traveller) => (
          <TravellerMeter
            key={traveller.travellerId}
            traveller={traveller}
            language={language}
          />
        ))
      )}

      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="caption" color={theme.colors.textTertiary}>
          {t('exemption.receiptsReminder')}
        </AppText>
        <AppText variant="caption" color={theme.colors.textTertiary}>
          {t('exemption.officerNotice')}
        </AppText>
      </View>
    </Card>
  );
}

function TravellerMeter({
  traveller,
  language,
}: {
  traveller: TravellerExemption;
  language: SupportedLanguage;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();

  const allowance = traveller.allowance.minor;
  const used = traveller.declaredTotal.minor;
  const fraction = allowance === 0 ? 0 : Math.min(1, used / allowance);
  const overCliff = traveller.exemptionForfeited;

  const barColor = overCliff
    ? theme.colors.danger
    : fraction > 0.9
      ? theme.colors.warning
      : theme.colors.buy;

  return (
    <View style={{ gap: theme.spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="footnote" weight="semibold">
          {traveller.displayName}
        </AppText>
        {overCliff ? (
          <AppText variant="footnote" weight="bold" color={theme.colors.danger}>
            ⚠ {t('exemption.forfeited')}
          </AppText>
        ) : null}
      </View>

      {/* The bar itself is decorative; the accessible label carries the numbers. */}
      <View
        accessible
        accessibilityLabel={t('a11y.exemptionMeter', {
          used: formatMoney(used, 'CAD', language),
          allowance: formatMoney(allowance, 'CAD', language),
          remaining: formatMoney(traveller.remaining.minor, 'CAD', language),
        })}
        style={{
          height: 12,
          borderRadius: 6,
          backgroundColor: theme.colors.surfaceSunken,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: `${Math.max(2, fraction * 100)}%`,
            height: '100%',
            backgroundColor: barColor,
            borderRadius: 6,
          }}
        />
      </View>

      <View style={{ gap: 0 }}>
        <DataRow
          label={t('exemption.allowance')}
          value={formatMoney(allowance, 'CAD', language)}
        />
        <DataRow label={t('exemption.declared')} value={formatMoney(used, 'CAD', language)} />
        <DataRow
          label={overCliff ? t('exemption.forfeited') : t('exemption.remaining')}
          value={
            overCliff
              ? formatMoney(0, 'CAD', language)
              : formatMoney(traveller.remaining.minor, 'CAD', language)
          }
          emphasis
          tone={overCliff ? 'negative' : 'positive'}
        />
      </View>

      {traveller.warnings.map((warning, index) => (
        <Notice
          key={`${warning.code}-${index}`}
          title={
            warning.code === 'twentyFourHourCliffExceeded'
              ? t('exemption.cliffWarningTitle')
              : undefined
          }
          body={t(`exemption.warning.${warning.code}`, {
            ...warning.params,
            // Money params arrive as minor units; format them for display.
            declared: formatMoney(traveller.declaredTotal.minor, 'CAD', language),
            remaining: formatMoney(traveller.remaining.minor, 'CAD', language),
            item: String(warning.params?.item ?? ''),
          })}
          tone={
            warning.severity === 'critical'
              ? 'critical'
              : warning.severity === 'warning'
                ? 'warning'
                : 'info'
          }
        />
      ))}
    </View>
  );
}
