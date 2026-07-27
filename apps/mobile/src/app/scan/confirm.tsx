/**
 * Vision-extraction confirmation.
 *
 * Mandatory. An extraction never reaches the calculation without passing
 * through this screen, because the model can misread a shelf label and a wrong
 * price produces a confidently wrong verdict.
 *
 * Every field shows the text the model claims it read from the image, so the
 * user can check the reading rather than just the result. Fields the model
 * could not read are shown as "Not readable" rather than blank, making the gap
 * explicit instead of invisible.
 */

import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { inferCategory } from '@borderworth/shared';
import { guardCategory } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Button, Card, DemoBadge, Field, Notice, Screen } from '@/components/ui';
import { useExtractionStore } from '@/state/extraction-store';

export default function ConfirmExtractionScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const extraction = useExtractionStore((state) => state.extraction);
  const isDemoData = useExtractionStore((state) => state.isDemoData);
  const clear = useExtractionStore((state) => state.clear);

  const [name, setName] = useState(extraction?.productName ?? '');
  const [brand, setBrand] = useState(extraction?.brand ?? '');
  const [model, setModel] = useState(extraction?.model ?? '');
  const [price, setPrice] = useState(
    // Prefer the sale price: it is what the shopper actually pays.
    formatOptionalNumber(extraction?.salePriceUsd ?? extraction?.shelfPriceUsd ?? null),
  );
  const [regularPrice, setRegularPrice] = useState(
    formatOptionalNumber(extraction?.regularPriceUsd ?? null),
  );
  const [retailer, setRetailer] = useState(extraction?.retailer ?? '');
  const [countryOfOrigin, setCountryOfOrigin] = useState(extraction?.countryOfOrigin ?? '');

  const evidenceByField = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of extraction?.evidence ?? []) {
      if (!map.has(entry.field)) map.set(entry.field, entry.observedText);
    }
    return map;
  }, [extraction]);

  const guard = useMemo(
    () => guardCategory(inferCategory(`${name} ${brand}`), `${name} ${brand}`),
    [name, brand],
  );

  if (!extraction) {
    return (
      <Screen>
        <Notice body={t('errors.genericBody')} tone="warning" />
        <Button
          label={t('scan.enterManually')}
          onPress={() => router.replace('/scan/manual')}
        />
      </Screen>
    );
  }

  function proceed(): void {
    clear();
    router.replace({
      pathname: '/scan/manual',
      params: {
        name,
        brand,
        model,
        price,
        // Only pass a sale price when there genuinely was a markdown.
        salePrice: regularPrice && regularPrice !== price ? price : '',
        retailer,
        countryOfOrigin,
        category: inferCategory(`${name} ${brand}`),
        source: 'photo',
      },
    });
  }

  const currencyWarning = extraction.currency !== 'USD';

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {t('photo.confirmTitle')}
      </AppText>
      <AppText variant="footnote" color={theme.colors.textSecondary}>
        {t('photo.confirmInstruction')}
      </AppText>

      {isDemoData ? <DemoBadge /> : null}
      {!guard.allowed ? (
        <Notice
          title={t('result.verdict.BLOCKED')}
          body={t('category.blocked.message')}
          tone="critical"
        />
      ) : null}
      {currencyWarning ? (
        <Notice
          body={t('reason.approximateSalesTax')}
          tone="warning"
          title={t('common.approximate')}
        />
      ) : null}

      {/* Model-reported warnings are shown verbatim: they are the model's own
          account of what was ambiguous, and paraphrasing would lose detail. */}
      {extraction.warnings.map((warning, index) => (
        <Notice key={index} body={warning} tone="warning" />
      ))}

      <Card style={{ gap: theme.spacing.lg }}>
        <ConfirmField
          label={t('manualEntry.productName')}
          value={name}
          onChangeText={setName}
          evidence={evidenceByField.get('productName')}
        />
        <ConfirmField
          label={t('manualEntry.brand')}
          value={brand}
          onChangeText={setBrand}
          evidence={evidenceByField.get('brand')}
        />
        <ConfirmField
          label={t('manualEntry.model')}
          value={model}
          onChangeText={setModel}
          evidence={evidenceByField.get('model')}
        />
        <ConfirmField
          label={t('manualEntry.usPrice')}
          value={price}
          onChangeText={setPrice}
          keyboardType="decimal-pad"
          prefix="US$"
          evidence={evidenceByField.get('salePriceUsd') ?? evidenceByField.get('shelfPriceUsd')}
        />
        <ConfirmField
          label={t('manualEntry.salePriceHelp')}
          value={regularPrice}
          onChangeText={setRegularPrice}
          keyboardType="decimal-pad"
          prefix="US$"
          evidence={evidenceByField.get('regularPriceUsd')}
        />
        <ConfirmField
          label={t('manualEntry.retailer')}
          value={retailer}
          onChangeText={setRetailer}
          evidence={evidenceByField.get('retailer')}
        />
        <ConfirmField
          label={t('manualEntry.countryOfOrigin')}
          value={countryOfOrigin}
          onChangeText={setCountryOfOrigin}
          autoCapitalize="characters"
          helpText={t('manualEntry.countryOfOriginHelp')}
          evidence={evidenceByField.get('countryOfOrigin')}
        />
      </Card>

      <View style={{ gap: theme.spacing.sm }}>
        <Button
          label={t('common.confirm')}
          onPress={proceed}
          size="large"
          disabled={!guard.allowed || name.trim() === ''}
        />
        <Button
          label={t('common.cancel')}
          onPress={() => {
            clear();
            router.back();
          }}
          variant="ghost"
        />
      </View>
    </Screen>
  );
}

/**
 * A field that shows the text the model read alongside the editable value.
 * When there is no evidence for a field, it says so explicitly.
 */
function ConfirmField({
  label,
  value,
  onChangeText,
  evidence,
  keyboardType,
  prefix,
  helpText,
  autoCapitalize,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  evidence?: string;
  keyboardType?: 'default' | 'decimal-pad';
  prefix?: string;
  helpText?: string;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();

  return (
    <View style={{ gap: 4 }}>
      <Field
        label={label}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        prefix={prefix}
        helpText={helpText}
        autoCapitalize={autoCapitalize}
      />
      <AppText variant="caption" color={theme.colors.textTertiary}>
        {evidence
          ? `${t('photo.evidenceLabel')}: “${evidence}”`
          : `${t('photo.evidenceLabel')}: ${t('photo.notReadable')}`}
      </AppText>
    </View>
  );
}

function formatOptionalNumber(value: number | null): string {
  return value === null || !Number.isFinite(value) ? '' : value.toFixed(2);
}
