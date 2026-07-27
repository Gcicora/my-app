/**
 * Manual product entry.
 *
 * This screen is the floor of the whole product: it works with no camera, no
 * network, no credentials and no provider of any kind. Every other input path
 * (barcode, photo) funnels into the same form so the user can correct anything
 * before the calculation runs.
 */

import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  US_STATE_CODES,
  SUPPORTED_CATEGORIES,
  type ProductCategory,
  type UsStateCode,
  inferCategory,
  parsePackageSize,
  parseUserAmount,
  rateFromPercent,
} from '@borderworth/shared';
import { guardCategory } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  Field,
  Notice,
  OptionPicker,
  Screen,
  Spacer,
} from '@/components/ui';
import { useActiveTrip, useTripStore } from '@/state/trip-store';
import { useSettingsStore } from '@/state/settings-store';

interface FormErrors {
  name?: string;
  usPrice?: string;
  salePrice?: string;
  quantity?: string;
  taxRate?: string;
  canadianPrice?: string;
}

export default function ManualEntryScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const trip = useActiveTrip();
  const addItem = useTripStore((state) => state.addItem);
  const addHistoryEntry = useTripStore((state) => state.addHistoryEntry);
  const settings = useSettingsStore((state) => state.settings);

  // Prefilled by the barcode and photo flows.
  const params = useLocalSearchParams<{
    name?: string;
    brand?: string;
    model?: string;
    barcode?: string;
    category?: string;
    price?: string;
    salePrice?: string;
    retailer?: string;
    packageSize?: string;
    countryOfOrigin?: string;
    source?: string;
  }>();

  const [name, setName] = useState(params.name ?? '');
  const [usPrice, setUsPrice] = useState(params.price ?? '');
  const [salePrice, setSalePrice] = useState(params.salePrice ?? '');
  const [quantity, setQuantity] = useState('1');
  const [usState, setUsState] = useState<UsStateCode>(
    (trip?.usStateCodes[0] as UsStateCode | undefined) ?? settings.defaultUsStateCode,
  );
  const [barcode, setBarcode] = useState(params.barcode ?? '');
  const [brand, setBrand] = useState(params.brand ?? '');
  const [model, setModel] = useState(params.model ?? '');
  const [retailer, setRetailer] = useState(params.retailer ?? '');
  const [zipCode, setZipCode] = useState('');
  const [taxRate, setTaxRate] = useState('');
  const [category, setCategory] = useState<ProductCategory>(
    (params.category as ProductCategory | undefined) ?? 'unknown',
  );
  const [packageSize, setPackageSize] = useState(params.packageSize ?? '');
  const [countryOfOrigin, setCountryOfOrigin] = useState(params.countryOfOrigin ?? '');
  const [canadianPrice, setCanadianPrice] = useState('');
  const [canadianRetailer, setCanadianRetailer] = useState('');
  const [notes, setNotes] = useState('');
  const [travellerId, setTravellerId] = useState(trip?.travellers[0]?.id ?? '');
  const [errors, setErrors] = useState<FormErrors>({});

  /**
   * Re-checks the regulated list against the free text on every keystroke, so a
   * user typing "Jack Daniel's" is blocked before they can reach Calculate —
   * not after the app has already produced a price.
   */
  const guard = useMemo(
    () => guardCategory(category, `${name} ${brand} ${params.category ?? ''}`),
    [category, name, brand, params.category],
  );

  const categoryOptions = useMemo(
    () => [
      { value: 'unknown' as ProductCategory, label: t('category.unknown') },
      ...SUPPORTED_CATEGORIES.map((value) => ({
        value: value as ProductCategory,
        label: t(`category.${value}`),
      })),
    ],
    [t],
  );

  function validate(): FormErrors {
    const next: FormErrors = {};

    if (name.trim() === '') next.name = t('manualEntry.errors.nameRequired');

    if (usPrice.trim() === '') {
      next.usPrice = t('manualEntry.errors.priceRequired');
    } else if (parseUserAmount(usPrice, 'USD') === null) {
      next.usPrice = t('manualEntry.errors.priceInvalid');
    }

    const shelf = parseUserAmount(usPrice, 'USD');
    const sale = salePrice.trim() === '' ? null : parseUserAmount(salePrice, 'USD');
    if (salePrice.trim() !== '' && sale === null) {
      next.salePrice = t('manualEntry.errors.priceInvalid');
    } else if (shelf && sale && sale.minor > shelf.minor) {
      next.salePrice = t('manualEntry.errors.salePriceAboveShelf');
    }

    const parsedQuantity = Number(quantity);
    if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1) {
      next.quantity = t('manualEntry.errors.quantityInvalid');
    }

    if (taxRate.trim() !== '') {
      const rate = Number(taxRate.replace(',', '.'));
      if (!Number.isFinite(rate) || rate < 0 || rate > 25) {
        next.taxRate = t('manualEntry.errors.taxRateInvalid');
      }
    }

    if (canadianPrice.trim() !== '' && parseUserAmount(canadianPrice, 'CAD') === null) {
      next.canadianPrice = t('manualEntry.errors.canadianPriceInvalid');
    }

    return next;
  }

  function handleCalculate(): void {
    const validationErrors = validate();
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;
    if (!trip || !guard.allowed) return;

    const shelf = parseUserAmount(usPrice, 'USD');
    if (!shelf) return;
    const sale = salePrice.trim() === '' ? null : parseUserAmount(salePrice, 'USD');
    const canadian = canadianPrice.trim() === '' ? null : parseUserAmount(canadianPrice, 'CAD');
    const manualRate =
      taxRate.trim() === '' ? null : rateFromPercent(Number(taxRate.replace(',', '.')));

    const resolvedCategory =
      category === 'unknown' ? inferCategory(`${name} ${brand}`) : category;

    const itemId = addItem({
      tripId: trip.id,
      travellerId: travellerId || trip.travellers[0].id,
      product: {
        name: name.trim(),
        brand: brand.trim() || null,
        model: model.trim() || null,
        variant: null,
        barcode: barcode.trim() || null,
        category: resolvedCategory,
        packageSize: parsePackageSize(packageSize),
        // Uppercased ISO code; empty stays null so the engine reports "unknown
        // origin" rather than treating a blank as a country.
        countryOfOrigin: countryOfOrigin.trim().toUpperCase() || null,
        retailer: retailer.trim() || null,
        notes: notes.trim() || null,
      },
      quantity: Number(quantity),
      usShelfPriceUsdMinor: shelf.minor,
      usSalePriceUsdMinor: sale?.minor ?? null,
      usStateCode: usState,
      zipCode: zipCode.trim() || null,
      manualSalesTaxRateNano: manualRate,
      canadianPriceCadMinor: canadian?.minor ?? null,
      canadianRetailer: canadianRetailer.trim() || null,
      selectedOfferId: null,
      offers: [],
      salesTaxEstimate: null,
      hasReceipt: false,
    });

    addHistoryEntry({
      kind: (params.source as 'barcode' | 'photo' | 'manual' | undefined) ?? 'manual',
      barcode: barcode.trim() || null,
      product: {
        name: name.trim(),
        brand: brand.trim() || null,
        model: model.trim() || null,
        variant: null,
        barcode: barcode.trim() || null,
        category: resolvedCategory,
        packageSize: parsePackageSize(packageSize),
        countryOfOrigin: countryOfOrigin.trim().toUpperCase() || null,
        retailer: retailer.trim() || null,
        notes: null,
      },
      resultSummary: null,
    });

    router.replace(`/result/${itemId}`);
  }

  if (!trip) {
    return (
      <Screen>
        <Notice
          title={t('scan.noTripTitle')}
          body={t('scan.noTripBody')}
          tone="info"
          action={{ label: t('scan.createTrip'), onPress: () => router.replace('/trip/edit') }}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {t('manualEntry.title')}
      </AppText>

      {/* Regulated categories are blocked before anything can be calculated. */}
      {!guard.allowed ? (
        <Notice
          title={t('result.verdict.BLOCKED')}
          body={t('category.blocked.message')}
          tone="critical"
        />
      ) : null}

      {/* Required */}
      <Card style={{ gap: theme.spacing.lg }}>
        <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
          {t('manualEntry.requiredSection').toUpperCase()}
        </AppText>

        <Field
          testID="field-name"
          label={t('manualEntry.productName')}
          value={name}
          onChangeText={setName}
          placeholder={t('manualEntry.productNamePlaceholder')}
          error={errors.name}
          required
        />
        <Field
          testID="field-price"
          label={t('manualEntry.usPrice')}
          value={usPrice}
          onChangeText={setUsPrice}
          placeholder="0.00"
          prefix="US$"
          keyboardType="decimal-pad"
          helpText={t('manualEntry.usPriceHelp')}
          error={errors.usPrice}
          required
        />
        <Field
          label={t('manualEntry.salePrice')}
          value={salePrice}
          onChangeText={setSalePrice}
          placeholder="0.00"
          prefix="US$"
          keyboardType="decimal-pad"
          helpText={t('manualEntry.salePriceHelp')}
          error={errors.salePrice}
        />
        <OptionPicker
          label={t('manualEntry.usState')}
          value={usState}
          options={US_STATE_CODES.map((code) => ({ value: code, label: code }))}
          onChange={setUsState}
        />
        <Field
          testID="field-quantity"
          label={t('manualEntry.quantity')}
          value={quantity}
          onChangeText={setQuantity}
          keyboardType="number-pad"
          error={errors.quantity}
          required
        />
        {trip.travellers.length > 1 ? (
          <OptionPicker
            label={t('manualEntry.traveller')}
            value={travellerId}
            options={trip.travellers.map((traveller) => ({
              value: traveller.id,
              label: traveller.displayName,
            }))}
            onChange={setTravellerId}
            helpText={t('manualEntry.accompaniesHelp')}
          />
        ) : null}
      </Card>

      {/* Canadian comparison */}
      <Card style={{ gap: theme.spacing.lg }}>
        <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
          {t('manualEntry.canadianSection').toUpperCase()}
        </AppText>
        <Field
          testID="field-canadian-price"
          label={t('manualEntry.canadianPrice')}
          value={canadianPrice}
          onChangeText={setCanadianPrice}
          placeholder="0.00"
          prefix="C$"
          keyboardType="decimal-pad"
          helpText={t('manualEntry.canadianPriceHelp')}
          error={errors.canadianPrice}
        />
        <Field
          label={t('manualEntry.canadianRetailer')}
          value={canadianRetailer}
          onChangeText={setCanadianRetailer}
        />
      </Card>

      {/* Optional */}
      <Card style={{ gap: theme.spacing.lg }}>
        <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
          {t('manualEntry.optionalSection').toUpperCase()}
        </AppText>

        <OptionPicker
          label={t('manualEntry.category')}
          value={category}
          options={categoryOptions}
          onChange={setCategory}
        />
        <Field label={t('manualEntry.brand')} value={brand} onChangeText={setBrand} />
        <Field label={t('manualEntry.model')} value={model} onChangeText={setModel} />
        <Field
          label={t('manualEntry.barcode')}
          value={barcode}
          onChangeText={setBarcode}
          keyboardType="number-pad"
        />
        <Field label={t('manualEntry.retailer')} value={retailer} onChangeText={setRetailer} />
        <Field
          label={t('manualEntry.zipCode')}
          value={zipCode}
          onChangeText={setZipCode}
          keyboardType="number-pad"
          helpText={t('manualEntry.zipCodeHelp')}
        />
        <Field
          label={t('manualEntry.taxOverride')}
          value={taxRate}
          onChangeText={setTaxRate}
          keyboardType="decimal-pad"
          suffix="%"
          helpText={t('manualEntry.taxOverrideHelp')}
          error={errors.taxRate}
        />
        <Field
          label={t('manualEntry.packageSize')}
          value={packageSize}
          onChangeText={setPackageSize}
          placeholder={t('manualEntry.packageSizePlaceholder')}
        />
        <Field
          label={t('manualEntry.countryOfOrigin')}
          value={countryOfOrigin}
          onChangeText={setCountryOfOrigin}
          autoCapitalize="characters"
          placeholder="US, CN, VN…"
          helpText={t('manualEntry.countryOfOriginHelp')}
        />
        <Field label={t('manualEntry.notes')} value={notes} onChangeText={setNotes} multiline />
      </Card>

      <View style={{ gap: theme.spacing.sm }}>
        <Button
          testID="button-calculate"
          label={t('manualEntry.calculate')}
          onPress={handleCalculate}
          size="large"
          disabled={!guard.allowed}
        />
        <Button label={t('common.cancel')} onPress={() => router.back()} variant="ghost" />
      </View>
      <Spacer size="xxl" />
    </Screen>
  );
}
