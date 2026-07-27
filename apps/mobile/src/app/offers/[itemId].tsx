/**
 * Canadian offers.
 *
 * Shows up to five ranked offers and lets the user pick the one that actually
 * matches what they are holding. Manual entry sits at the top, not the bottom:
 * when the user knows the Canadian price, that is the best data available and
 * the UI should not make them scroll past guesses to enter it.
 */

import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { hasValue, parseUserAmount, type RetailOfferData } from '@borderworth/shared';
import {
  rankOffers,
  toBaselineObservations,
  validateBaseline,
  type BaselineValidation,
  type EvaluatedOffer,
} from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Badge,
  Button,
  Card,
  DemoBadge,
  EmptyState,
  Field,
  LoadingState,
  Notice,
  Screen,
} from '@/components/ui';
import { BaselineCard, SourceOutcomeList } from '@/components/BaselineCard';
import { useProviders } from '@/hooks/use-providers';
import { useActiveTrip, useTripStore } from '@/state/trip-store';
import { useSettingsStore } from '@/state/settings-store';
import { formatMoney, type SupportedLanguage } from '@/i18n';

export default function OffersScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const providers = useProviders();
  const trip = useActiveTrip();
  const items = useTripStore((state) => state.items);
  const updateItem = useTripStore((state) => state.updateItem);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const item = items.find((entry) => entry.id === itemId);

  const [status, setStatus] = useState<'idle' | 'searching' | 'done'>('idle');
  const [evaluated, setEvaluated] = useState<readonly EvaluatedOffer[]>([]);
  const [baseline, setBaseline] = useState<BaselineValidation | null>(null);
  const [outcomes, setOutcomes] = useState<
    readonly {
      sourceId: string;
      displayName: string;
      status: string;
      offerCount: number;
      reasonCode: string | null;
    }[]
  >([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualPrice, setManualPrice] = useState(
    item?.canadianPriceCadMinor === null || item?.canadianPriceCadMinor === undefined
      ? ''
      : (item.canadianPriceCadMinor / 100).toFixed(2),
  );
  const [manualRetailer, setManualRetailer] = useState(item?.canadianRetailer ?? '');

  const search = useCallback(async () => {
    if (!item || !trip) return;
    setStatus('searching');
    setNotice(null);

    const query = {
      barcode: item.product.barcode,
      brand: item.product.brand,
      productName: item.product.name,
      model: item.product.model,
      variant: item.product.variant,
      packageSize: item.product.packageSize,
      provinceCode: trip.provinceCode,
      maxResults: 5,
    };

    // When a multi-source fan-out is configured, use it: it reports what each
    // source did, which is what makes "Walmart.ca is not set up" visible rather
    // than that source silently missing from the results.
    if (providers.multiSource) {
      const { offers, outcomes: sourceOutcomes } = await providers.multiSource.searchAll(query);
      setOutcomes(sourceOutcomes);

      const target = {
        barcode: item.product.barcode,
        brand: item.product.brand,
        model: item.product.model,
        name: item.product.name,
        variant: item.product.variant,
        packageSize: item.product.packageSize,
      };
      const ranked = rankOffers(target, offers, 5);
      setEvaluated(ranked);
      setBaseline(ranked.length > 0 ? validateBaseline(toBaselineObservations(ranked)) : null);
      updateItem(item.id, { offers: [...offers] });

      if (offers.length === 0) {
        const unconfigured = sourceOutcomes.find((o) => o.status === 'unsupported');
        setNotice(unconfigured ? t('canadaPrice.notConfigured') : t('offers.noOffers'));
      }
      setStatus('done');
      return;
    }

    const result = await providers.canadaPrice.search(query);

    if (hasValue(result)) {
      const offers = result.value as RetailOfferData[];
      const ranked = rankOffers(
        {
          barcode: item.product.barcode,
          brand: item.product.brand,
          model: item.product.model,
          name: item.product.name,
          variant: item.product.variant,
          packageSize: item.product.packageSize,
        },
        offers,
        5,
      );
      setEvaluated(ranked);
      setBaseline(ranked.length > 0 ? validateBaseline(toBaselineObservations(ranked)) : null);
      updateItem(item.id, { offers });
      if (result.status === 'approximate') {
        setNotice(t(`${result.warnings[0]?.code ?? 'canadaPrice.warning.verifyMatch'}`));
      }
    } else {
      // Not an error state: this is the normal path to manual entry.
      setEvaluated([]);
      setBaseline(null);
      setNotice(
        result.status === 'unsupported'
          ? t('canadaPrice.notConfigured')
          : t(result.reason.code, {
              ...result.reason.params,
              defaultValue: t('offers.noOffers'),
            }),
      );
    }
    setStatus('done');
  }, [item, trip, providers, updateItem, t]);

  useEffect(() => {
    if (status === 'idle') void search();
  }, [status, search]);

  if (!item) {
    return (
      <Screen>
        <EmptyState
          title={t('errors.notFound')}
          action={{ label: t('common.back'), onPress: () => router.back() }}
        />
      </Screen>
    );
  }

  function saveManualPrice(): void {
    if (!item) return;
    const parsed = parseUserAmount(manualPrice, 'CAD');
    if (!parsed) return;
    updateItem(item.id, {
      canadianPriceCadMinor: parsed.minor,
      canadianRetailer: manualRetailer.trim() || null,
      // A manual price supersedes any selected offer.
      selectedOfferId: null,
    });
    router.back();
  }

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {t('offers.title')}
      </AppText>
      <AppText variant="footnote" color={theme.colors.textSecondary}>
        {t('offers.subtitle')}
      </AppText>

      {/* Manual entry first — it is the most reliable source. */}
      <Card style={{ gap: theme.spacing.md }}>
        <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
          {t('offers.enterManually').toUpperCase()}
        </AppText>
        <Field
          testID="field-manual-canadian-price"
          label={t('manualEntry.canadianPrice')}
          value={manualPrice}
          onChangeText={setManualPrice}
          keyboardType="decimal-pad"
          prefix="C$"
          helpText={t('manualEntry.canadianPriceHelp')}
        />
        <Field
          label={t('manualEntry.canadianRetailer')}
          value={manualRetailer}
          onChangeText={setManualRetailer}
        />
        <Button
          testID="button-save-canadian-price"
          label={t('common.save')}
          onPress={saveManualPrice}
          disabled={parseUserAmount(manualPrice, 'CAD') === null}
        />
      </Card>

      {notice ? <Notice body={notice} tone="warning" /> : null}

      {status === 'searching' ? <LoadingState label={t('offers.searching')} /> : null}

      {/* What each configured source returned — including the ones that could not. */}
      <SourceOutcomeList outcomes={outcomes} />

      {/* The cross-source consensus, above the individual listings it came from. */}
      {baseline ? <BaselineCard baseline={baseline} /> : null}

      {status === 'done' && evaluated.length === 0 ? (
        <EmptyState title={t('offers.noOffers')} body={t('offers.noOffersBody')} />
      ) : null}

      {evaluated.map((entry) => {
        const selected = item.selectedOfferId === entry.offer.id;
        return (
          <Card
            key={entry.offer.id}
            style={{
              gap: theme.spacing.sm,
              borderColor: selected ? theme.colors.primary : theme.colors.border,
              borderWidth: selected ? 2 : 1,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                gap: theme.spacing.md,
              }}
            >
              <AppText variant="body" weight="semibold" style={{ flex: 1 }} numberOfLines={2}>
                {entry.offer.title}
              </AppText>
              <AppText variant="callout" weight="bold">
                {formatMoney(entry.landedPriceCad.minor, 'CAD', language)}
              </AppText>
            </View>

            <AppText variant="caption" color={theme.colors.textSecondary}>
              {entry.offer.retailer}
              {' · '}
              {entry.offer.shippingCadMinor === null
                ? t('offers.shippingUnknown')
                : entry.offer.shippingCadMinor === 0
                  ? t('offers.freeShipping')
                  : t('offers.shipping', {
                      amount: formatMoney(entry.offer.shippingCadMinor, 'CAD', language),
                    })}
            </AppText>

            <View style={{ flexDirection: 'row', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
              <Badge
                label={t(`match.${entry.matchTier}`)}
                tone={
                  entry.matchTier === 'exact_upc' || entry.matchTier === 'exact_model'
                    ? 'success'
                    : entry.matchTier === 'similar_only'
                      ? 'danger'
                      : 'warning'
                }
                glyph={entry.matchTier === 'exact_upc' ? '✓' : '≈'}
              />
              <Badge
                label={t(`offers.availability.${entry.offer.availability}`)}
                tone={entry.offer.availability === 'in_stock' ? 'success' : 'neutral'}
              />
              {entry.offer.isDemoData ? <DemoBadge /> : null}
            </View>

            {/* Normalization is always disclosed, never silently applied. */}
            {entry.wasRescaled && entry.offer.packageSize && item.product.packageSize ? (
              <AppText variant="caption" color={theme.colors.warning}>
                ≈{' '}
                {t('offers.normalizedNote', {
                  originalSize: `${entry.offer.packageSize.quantity} ${entry.offer.packageSize.unit}`,
                  targetSize: `${item.product.packageSize.quantity} ${item.product.packageSize.unit}`,
                })}
              </AppText>
            ) : null}

            {entry.unitPrice ? (
              <AppText variant="caption" color={theme.colors.textTertiary}>
                {t('offers.unitPriceNote', {
                  price: formatMoney(
                    Math.round(entry.unitPrice.amountMinorPerBaseUnit * 100),
                    'CAD',
                    language,
                  ),
                  unit: `100 ${entry.unitPrice.baseUnit}`,
                })}
              </AppText>
            ) : null}

            {entry.cautionKeys.map((key) => (
              <AppText key={key} variant="caption" color={theme.colors.textSecondary}>
                • {t(key)}
              </AppText>
            ))}

            <Button
              label={selected ? t('offers.selected') : t('offers.selectOffer')}
              onPress={() => {
                updateItem(item.id, {
                  selectedOfferId: entry.offer.id,
                  canadianRetailer: entry.offer.retailer,
                  // Clear any manual price so the selected offer actually drives
                  // the verdict — the engine prefers a manual price otherwise.
                  canadianPriceCadMinor: null,
                });
                router.back();
              }}
              variant={selected ? 'secondary' : 'primary'}
            />
          </Card>
        );
      })}

      <Button label={t('common.retry')} onPress={() => void search()} variant="ghost" />
    </Screen>
  );
}
