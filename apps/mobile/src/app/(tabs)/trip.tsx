/**
 * Trip screen: the basket and its summary.
 *
 * The exemption block sits above the basket because it is the thing that
 * changes as items are added — particularly the C$200 cliff, which the user
 * needs to see before they add one more thing, not after.
 */

import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { rateToDecimal } from '@borderworth/shared';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  DataRow,
  Divider,
  EmptyState,
  Notice,
  Screen,
} from '@/components/ui';
import { ExemptionMeter } from '@/components/ExemptionMeter';
import { useTripContext } from '@/hooks/use-trip-calculation';
import { useTripStore } from '@/state/trip-store';
import { useSettingsStore } from '@/state/settings-store';
import {
  formatDateTime,
  formatMoney,
  formatPercent,
  formatRate,
  type SupportedLanguage,
} from '@/i18n';

export default function TripScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { trip, items, calculation, rate } = useTripContext();
  const removeItem = useTripStore((state) => state.removeItem);
  const deleteTrip = useTripStore((state) => state.deleteTrip);
  const settings = useSettingsStore((state) => state.settings);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  if (!trip) {
    return (
      <Screen>
        <EmptyState
          title={t('trip.noTrip')}
          body={t('trip.noTripBody')}
          glyph="⊞"
          action={{ label: t('trip.create'), onPress: () => router.push('/trip/edit') }}
        />
      </Screen>
    );
  }

  if (!calculation) {
    return (
      <Screen>
        <Notice
          title={t('errors.genericTitle')}
          body={t('trip.departureHelp')}
          tone="warning"
          action={{ label: t('trip.edit'), onPress: () => router.push('/trip/edit') }}
        />
      </Screen>
    );
  }

  const summary = calculation.summary;

  return (
    <Screen>
      {/* Trip header */}
      <Card style={{ gap: theme.spacing.xs }}>
        <AppText variant="title3" weight="bold" accessibilityRole="header">
          {trip.name}
        </AppText>
        <AppText variant="footnote" color={theme.colors.textSecondary}>
          {t('trip.departure')}:{' '}
          {formatDateTime(trip.departureAt, language, settings.timeFormat)}
        </AppText>
        <AppText variant="footnote" color={theme.colors.textSecondary}>
          {t('trip.return')}:{' '}
          {trip.returnAt
            ? formatDateTime(trip.returnAt, language, settings.timeFormat)
            : t('common.notSet')}
        </AppText>
        <AppText variant="caption" color={theme.colors.textTertiary}>
          {t('province.' + trip.provinceCode)} ·{' '}
          {t('trip.exchangeSnapshot', {
            rate: formatRate(rateToDecimal(rate.effectiveRate), language),
            date: rate.observationDate,
          })}
        </AppText>
        <Button
          label={t('trip.edit')}
          onPress={() => router.push('/trip/edit')}
          variant="secondary"
        />
      </Card>

      {/* Exemption — above the basket, because it is what changes. */}
      <ExemptionMeter exemption={calculation.exemption} />

      {/* Basket */}
      <View style={{ gap: theme.spacing.sm }}>
        <AppText
          variant="footnote"
          weight="bold"
          color={theme.colors.textSecondary}
          accessibilityRole="header"
        >
          {t('trip.basket').toUpperCase()} ({items.length})
        </AppText>

        {items.length === 0 ? (
          <EmptyState
            title={t('trip.emptyBasket')}
            body={t('trip.emptyBasketBody')}
            action={{ label: t('tabs.scan'), onPress: () => router.replace('/') }}
          />
        ) : (
          calculation.items.map((result) => {
            const item = items.find((entry) => entry.id === result.itemId);
            if (!item) return null;
            const traveller = trip.travellers.find((entry) => entry.id === item.travellerId);
            const calc = result.calculation;

            return (
              <Card key={result.itemId} style={{ gap: theme.spacing.xs }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    gap: theme.spacing.md,
                  }}
                >
                  <AppText
                    variant="body"
                    weight="semibold"
                    style={{ flex: 1 }}
                    numberOfLines={2}
                  >
                    {item.product.name}
                  </AppText>
                  <AppText
                    variant="footnote"
                    weight="bold"
                    color={
                      calc.verdict === 'BUY'
                        ? theme.colors.buyText
                        : calc.verdict === 'SKIP'
                          ? theme.colors.skipText
                          : theme.colors.maybeText
                    }
                  >
                    {calc.verdict === 'BUY' ? '✓ ' : calc.verdict === 'SKIP' ? '✕ ' : '? '}
                    {t(`result.verdict.${calc.verdict}`)}
                  </AppText>
                </View>

                <DataRow
                  label={t('result.lines.usCheckoutTotal')}
                  value={formatMoney(calc.usCheckoutTotalUsd.minor, 'USD', language)}
                />
                <DataRow
                  label={t('result.lines.convertedTotal')}
                  value={formatMoney(calc.usCheckoutTotalCad.minor, 'CAD', language)}
                />
                <DataRow
                  label={t('result.lines.borderTotal')}
                  value={formatMoney(calc.estimatedBorderTotalCad.minor, 'CAD', language)}
                  tone={calc.estimatedBorderTotalCad.minor > 0 ? 'negative' : 'muted'}
                />
                <DataRow
                  label={t('result.canadianCost')}
                  value={
                    calc.canadianCheckoutTotalCad
                      ? formatMoney(calc.canadianCheckoutTotalCad.minor, 'CAD', language)
                      : t('result.noComparison')
                  }
                  tone={calc.canadianCheckoutTotalCad ? 'default' : 'muted'}
                />
                <DataRow
                  label={t('trip.assignedTo', { name: traveller?.displayName ?? '' })}
                  value={`${t('trip.receiptStatus')}: ${
                    result.hasReceipt ? t('trip.hasReceipt') : t('trip.noReceipt')
                  }`}
                  tone="muted"
                />

                {result.requiresReview ? (
                  <AppText variant="caption" color={theme.colors.warning}>
                    ⚠ {result.reviewReasonKeys.map((key) => t(key)).join(' · ')}
                  </AppText>
                ) : null}

                <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
                  <Button
                    label={t('common.showDetails')}
                    onPress={() => router.push(`/result/${result.itemId}`)}
                    variant="secondary"
                    size="small"
                    fullWidth={false}
                    style={{ flex: 1 }}
                  />
                  <Button
                    label={t('common.remove')}
                    accessibilityHint={t('a11y.removeItem', { name: item.product.name })}
                    onPress={() => removeItem(result.itemId)}
                    variant="ghost"
                    size="small"
                    fullWidth={false}
                  />
                </View>
              </Card>
            );
          })
        )}
      </View>

      {/* Summary */}
      <Card style={{ gap: theme.spacing.xs }}>
        <AppText
          variant="footnote"
          weight="bold"
          color={theme.colors.textSecondary}
          accessibilityRole="header"
        >
          {t('trip.summary').toUpperCase()}
        </AppText>
        <DataRow
          label={t('trip.totalSpentUsd')}
          value={formatMoney(summary.totalSpentUsd.minor, 'USD', language)}
        />
        <DataRow
          label={t('trip.totalSpentCad')}
          value={formatMoney(summary.totalSpentCad.minor, 'CAD', language)}
        />
        <DataRow
          label={t('trip.totalDeclared')}
          value={formatMoney(summary.totalDeclaredValueCad.minor, 'CAD', language)}
        />
        <DataRow
          label={t('trip.borderCharges')}
          value={formatMoney(summary.estimatedBorderChargesCad.minor, 'CAD', language)}
          tone={summary.estimatedBorderChargesCad.minor > 0 ? 'negative' : 'muted'}
        />
        <Divider />
        <DataRow
          label={t('trip.canadianEquivalent')}
          value={formatMoney(summary.estimatedCanadianEquivalentCad.minor, 'CAD', language)}
        />
        <DataRow
          label={t('trip.tripSavings')}
          value={`${formatMoney(summary.estimatedTripSavingsCad.minor, 'CAD', language)}${
            summary.estimatedTripSavingsPercent === null
              ? ''
              : ` · ${formatPercent(summary.estimatedTripSavingsPercent, language)}`
          }`}
          emphasis
          tone={summary.estimatedTripSavingsCad.minor > 0 ? 'positive' : 'negative'}
        />
        {summary.itemsRequiringReview > 0 ? (
          <AppText variant="caption" color={theme.colors.warning}>
            ⚠ {t('trip.itemsNeedingReview', { count: summary.itemsRequiringReview })}
          </AppText>
        ) : null}
      </Card>

      <Button
        label={t('trip.deleteTrip')}
        onPress={() => {
          deleteTrip(trip.id);
          router.replace('/');
        }}
        variant="danger"
      />
    </Screen>
  );
}
