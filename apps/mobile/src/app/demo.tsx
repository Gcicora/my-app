/**
 * Demo scenarios.
 *
 * Loading a scenario replaces the active trip with a fully-populated one so the
 * whole flow — exemption meter, verdict, breakdown — is exercised with real
 * arithmetic on sample inputs. Every price is labelled as sample data; none of
 * it is presented as a live price.
 */

import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { DEMO_SCENARIOS, type DemoScenario } from '@borderworth/providers';
import { inferCategory, parsePackageSize } from '@borderworth/shared';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Button, Card, DemoBadge, Notice, Screen } from '@/components/ui';
import { useTripStore } from '@/state/trip-store';

export default function DemoScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const createTrip = useTripStore((state) => state.createTrip);
  const addItem = useTripStore((state) => state.addItem);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  function load(scenario: DemoScenario): void {
    const tripId = createTrip({
      name: t(scenario.titleKey),
      departureAt: scenario.departureAt,
      returnAt: scenario.returnAt,
      provinceCode: scenario.provinceCode,
      usStateCodes: Array.from(new Set(scenario.items.map((item) => item.usStateCode))),
      travellerNames: [...scenario.travellerNames],
      cardMarkupPercent: scenario.cardMarkupPercent,
    });

    // `createTrip` generates traveller ids, so read them back to assign items.
    const trip = useTripStore.getState().trips.find((entry) => entry.id === tripId);
    if (!trip) return;

    for (const item of scenario.items) {
      const traveller = trip.travellers[item.travellerIndex] ?? trip.travellers[0];
      addItem({
        tripId,
        travellerId: traveller.id,
        product: {
          name: item.productName,
          brand: item.brand,
          model: item.model,
          variant: null,
          barcode: item.barcode,
          category:
            item.category === 'unknown' ? inferCategory(item.productName) : item.category,
          packageSize: parsePackageSize(null),
          countryOfOrigin: item.countryOfOrigin,
          retailer: null,
          notes: null,
        },
        quantity: item.quantity,
        usShelfPriceUsdMinor: item.unitShelfPriceUsdMinor,
        usSalePriceUsdMinor: item.unitSalePriceUsdMinor,
        usStateCode: item.usStateCode,
        zipCode: item.zipCode,
        manualSalesTaxRateNano: null,
        canadianPriceCadMinor: item.manualCanadianPriceCadMinor,
        canadianRetailer: null,
        selectedOfferId: null,
        offers: [],
        salesTaxEstimate: null,
        hasReceipt: false,
      });
    }

    setLoadedId(scenario.id);
    router.replace('/trip');
  }

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {t('demo.title')}
      </AppText>
      <DemoBadge />
      <AppText variant="footnote" color={theme.colors.textSecondary}>
        {t('demo.subtitle')}
      </AppText>

      {loadedId ? <Notice body={t('demo.loaded')} tone="success" /> : null}

      {DEMO_SCENARIOS.map((scenario, index) => (
        <Card key={scenario.id} style={{ gap: theme.spacing.sm }}>
          <View
            style={{ flexDirection: 'row', gap: theme.spacing.sm, alignItems: 'flex-start' }}
          >
            <AppText variant="footnote" weight="bold" color={theme.colors.textTertiary}>
              {index + 1}.
            </AppText>
            <View style={{ flex: 1, gap: 4 }}>
              <AppText variant="body" weight="semibold">
                {t(scenario.titleKey)}
              </AppText>
              <AppText variant="caption" color={theme.colors.textSecondary}>
                {t(scenario.descriptionKey)}
              </AppText>
              <AppText variant="caption" color={theme.colors.textTertiary}>
                → {t(scenario.expectedOutcomeKey)}
              </AppText>
            </View>
          </View>
          <Button
            testID={`button-load-${scenario.id}`}
            label={t('demo.load')}
            onPress={() => load(scenario)}
            variant="secondary"
          />
        </Card>
      ))}

      <Button label={t('common.close')} onPress={() => router.back()} variant="ghost" />
    </Screen>
  );
}
