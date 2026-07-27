/**
 * Result screen.
 *
 * Hierarchy, top to bottom, matching what a shopper needs in order:
 *   1. Verdict + saving
 *   2. Exemption impact
 *   3. Warnings that could change the answer
 *   4. Canadian comparison (or a prompt to supply one)
 *   5. Expandable calculation detail
 *   6. Edit assumptions / add to trip
 */

import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { isRegulatedCategory } from '@borderworth/shared';
import { guardCategory } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  Collapsible,
  DemoBadge,
  EmptyState,
  Notice,
  Screen,
} from '@/components/ui';
import { VerdictCard, BlockedCategoryCard } from '@/components/VerdictCard';
import { CalculationBreakdown } from '@/components/CalculationBreakdown';
import { BaselineCard } from '@/components/BaselineCard';
import { ExemptionMeter } from '@/components/ExemptionMeter';
import { useTripContext } from '@/hooks/use-trip-calculation';
import { useSettingsStore } from '@/state/settings-store';
import { useTripStore } from '@/state/trip-store';
import { formatMoney, type SupportedLanguage } from '@/i18n';

export default function ResultScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const { items, calculation } = useTripContext();
  const demoMode = useSettingsStore((state) => state.settings.demoMode);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;
  const removeItem = useTripStore((state) => state.removeItem);

  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const item = items.find((entry) => entry.id === itemId);
  const result = calculation?.items.find((entry) => entry.itemId === itemId);

  if (!item || !calculation || !result) {
    return (
      <Screen>
        <EmptyState
          title={t('errors.notFound')}
          body={t('errors.screenNotFound')}
          action={{ label: t('common.back'), onPress: () => router.replace('/') }}
        />
      </Screen>
    );
  }

  // Belt and braces: the guard also runs at entry, but a category can be edited
  // after the item was added, so it is re-checked here before anything is shown.
  const guard = guardCategory(item.product.category, item.product.name);
  if (!guard.allowed || isRegulatedCategory(item.product.category)) {
    return (
      <Screen>
        <BlockedCategoryCard
          detailKey={guard.allowed ? 'category.blocked.detail.alcohol' : guard.detailKey}
        />
        <Button
          label={t('common.remove')}
          onPress={() => {
            removeItem(item.id);
            router.replace('/');
          }}
          variant="danger"
        />
      </Screen>
    );
  }

  const calc = result.calculation;

  return (
    <Screen>
      {demoMode ? <DemoBadge /> : null}

      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="title3" weight="bold" accessibilityRole="header">
          {item.product.name}
        </AppText>
        <AppText variant="footnote" color={theme.colors.textSecondary}>
          {[item.product.brand, item.product.retailer, item.usStateCode]
            .filter(Boolean)
            .join(' · ')}
          {item.quantity > 1
            ? ` · ${t('result.quantityLine', {
                quantity: item.quantity,
                unitPrice: formatMoney(item.usShelfPriceUsdMinor, 'USD', language),
              })}`
            : ''}
        </AppText>
      </View>

      {/* 1. Verdict */}
      <VerdictCard calculation={calc} />

      {/* 2. Exemption */}
      <ExemptionMeter exemption={calculation.exemption} travellerId={item.travellerId} />

      {/* 3. Things that could change the answer */}
      {result.reviewReasonKeys.length > 0 ? (
        <Card tone="sunken" style={{ gap: theme.spacing.xs }}>
          <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
            {t('trip.itemsNeedingReview', {
              count: result.reviewReasonKeys.length,
            }).toUpperCase()}
          </AppText>
          {result.reviewReasonKeys.map((key) => (
            <AppText key={key} variant="caption" color={theme.colors.textSecondary}>
              • {t(key)}
            </AppText>
          ))}
        </Card>
      ) : null}

      {/* 4a. Cross-source baseline, when one was validated */}
      {calc.baseline ? <BaselineCard baseline={calc.baseline} /> : null}

      {/* 4b. Canadian comparison */}
      {calc.canadianCheckoutTotalCad === null ? (
        <Notice
          title={t('result.noComparison')}
          body={t('offers.noOffersBody')}
          tone="warning"
          action={{
            label: t('result.searchCanadianPrice'),
            onPress: () => router.push(`/offers/${item.id}`),
          }}
        />
      ) : (
        <Card style={{ gap: theme.spacing.sm }}>
          <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
            {t('result.sections.canadianSide').toUpperCase()}
          </AppText>
          <AppText variant="body" weight="semibold">
            {formatMoney(calc.canadianShelfPriceCad?.minor ?? 0, 'CAD', language)}
            {item.canadianRetailer ? ` · ${item.canadianRetailer}` : ''}
          </AppText>
          <AppText variant="caption" color={theme.colors.textTertiary}>
            {calc.canadianSource === 'manual'
              ? t('match.manual')
              : calc.canadianSource === 'baseline'
                ? t('result.baselineSource')
                : t('match.exact_upc')}
          </AppText>
          <Button
            label={t('result.searchCanadianPrice')}
            onPress={() => router.push(`/offers/${item.id}`)}
            variant="secondary"
          />
        </Card>
      )}

      {/* 5. Breakdown */}
      <Card>
        <Collapsible
          title={t('result.breakdown')}
          expanded={detailsExpanded}
          onToggle={() => setDetailsExpanded((value) => !value)}
        >
          <CalculationBreakdown calculation={calc} />
        </Collapsible>
      </Card>

      {/* 6. Actions */}
      <View style={{ gap: theme.spacing.sm }}>
        <Button
          label={t('result.editAssumptions')}
          onPress={() =>
            router.push({
              pathname: '/scan/manual',
              params: {
                name: item.product.name,
                brand: item.product.brand ?? '',
                model: item.product.model ?? '',
                barcode: item.product.barcode ?? '',
                category: item.product.category,
                price: (item.usShelfPriceUsdMinor / 100).toFixed(2),
                countryOfOrigin: item.product.countryOfOrigin ?? '',
                retailer: item.product.retailer ?? '',
              },
            })
          }
          variant="secondary"
        />
        <Button label={t('trip.title')} onPress={() => router.replace('/trip')} />
        <Button
          label={t('common.remove')}
          onPress={() => {
            removeItem(item.id);
            router.replace('/');
          }}
          variant="ghost"
        />
      </View>
    </Screen>
  );
}
