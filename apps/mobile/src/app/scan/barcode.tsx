/**
 * Barcode scanner.
 *
 * Three things this screen gets right that are easy to get wrong:
 *
 *  1. **Duplicate suppression.** The camera fires `onBarcodeScanned` many times
 *     a second. Without the ref-based guard below, one physical scan would
 *     trigger dozens of lookups.
 *  2. **A working fallback with no camera.** Simulators and web have no camera;
 *     the manual barcode field is always present, not hidden behind a failure.
 *  3. **A miss is not an error.** An unrecognised barcode routes straight into
 *     manual entry with the barcode prefilled.
 */

import { useCallback, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import { LIMITS } from '@borderworth/config';
import { hasValue, normalizeBarcode, type BarcodeFormat } from '@borderworth/shared';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Button, Card, Field, LoadingState, Notice, Screen } from '@/components/ui';
import { useProviders } from '@/hooks/use-providers';
import { useSettingsStore } from '@/state/settings-store';

/** Symbologies expo-camera reports, mapped onto our canonical format names. */
const FORMAT_MAP: Record<string, BarcodeFormat> = {
  upc_a: 'upc_a',
  upc_e: 'upc_e',
  ean8: 'ean_8',
  ean13: 'ean_13',
  itf14: 'gtin_14',
};

export default function BarcodeScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const providers = useProviders();
  const reducedMotion = useSettingsStore((state) => state.settings.reducedMotion);

  const [permission, requestPermission] = useCameraPermissions();
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [status, setStatus] = useState<'idle' | 'looking-up'>('idle');
  const [error, setError] = useState<string | null>(null);

  /**
   * Guards against repeat fires. A ref, not state, because the camera callback
   * runs far faster than React can re-render, so a state-based flag would still
   * let several lookups through.
   */
  const lastScanRef = useRef<{ value: string; at: number } | null>(null);
  const busyRef = useRef(false);

  const lookUp = useCallback(
    async (raw: string, hintedFormat?: BarcodeFormat) => {
      if (busyRef.current) return;

      const normalized = normalizeBarcode(raw, hintedFormat);
      if (!normalized) {
        setError(t('barcode.invalidFormat'));
        return;
      }

      busyRef.current = true;
      setStatus('looking-up');
      setError(null);

      try {
        if (Platform.OS !== 'web' && !reducedMotion) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }

        const result = await providers.barcode.lookup({
          gtin13: normalized.gtin13,
          raw: normalized.raw,
        });

        // Whether found or not, the user lands on the same editable form — the
        // lookup only ever prefills, it never decides.
        const params = hasValue(result)
          ? {
              name: result.value.name ?? '',
              brand: result.value.brand ?? '',
              model: result.value.model ?? '',
              category: result.value.category,
              packageSize: result.value.packageSize
                ? `${result.value.packageSize.quantity} ${result.value.packageSize.unit}`
                : '',
              countryOfOrigin: result.value.countryOfOrigin ?? '',
              barcode: normalized.raw,
              source: 'barcode',
            }
          : { barcode: normalized.raw, source: 'barcode' };

        router.replace({ pathname: '/scan/manual', params });
      } finally {
        busyRef.current = false;
        setStatus('idle');
      }
    },
    [providers, router, t, reducedMotion],
  );

  const handleBarcodeScanned = useCallback(
    (result: BarcodeScanningResult) => {
      const now = Date.now();
      const last = lastScanRef.current;

      // Same code within the suppression window: ignore entirely.
      if (
        last &&
        last.value === result.data &&
        now - last.at < LIMITS.barcodeDuplicateSuppressionMs
      ) {
        return;
      }
      lastScanRef.current = { value: result.data, at: now };
      void lookUp(result.data, FORMAT_MAP[result.type]);
    },
    [lookUp],
  );

  const cameraUsable = Platform.OS !== 'web' && permission?.granted === true;

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {t('barcode.title')}
      </AppText>

      {status === 'looking-up' ? <LoadingState label={t('barcode.scanning')} /> : null}
      {error ? <Notice body={error} tone="warning" /> : null}

      {/* Camera, or an explanation of why there isn't one. */}
      {Platform.OS === 'web' ? (
        <Notice
          title={t('barcode.cameraUnavailable')}
          body={t('barcode.cameraUnavailableBody')}
          tone="info"
        />
      ) : permission === null ? (
        <LoadingState />
      ) : !permission.granted ? (
        <Card style={{ gap: theme.spacing.md }}>
          <AppText variant="callout" weight="semibold">
            {t('barcode.permissionTitle')}
          </AppText>
          <AppText variant="footnote" color={theme.colors.textSecondary}>
            {t('barcode.permissionBody')}
          </AppText>
          <Button
            label={t('barcode.grantPermission')}
            onPress={() => void requestPermission()}
          />
        </Card>
      ) : (
        <View
          style={{
            height: 300,
            borderRadius: theme.radius.lg,
            overflow: 'hidden',
            backgroundColor: '#000',
          }}
        >
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            enableTorch={torchOn}
            barcodeScannerSettings={{
              barcodeTypes: ['upc_a', 'upc_e', 'ean8', 'ean13', 'code128', 'code39', 'itf14'],
            }}
            onBarcodeScanned={status === 'looking-up' ? undefined : handleBarcodeScanned}
          />
          {/* Framing guide. Decorative, so hidden from screen readers. */}
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              position: 'absolute',
              top: '25%',
              left: '10%',
              right: '10%',
              height: '50%',
              borderWidth: 3,
              borderColor: '#FFFFFF',
              borderRadius: theme.radius.md,
              opacity: 0.85,
            }}
          />
        </View>
      )}

      {cameraUsable ? (
        <View style={{ gap: theme.spacing.sm }}>
          <AppText variant="footnote" color={theme.colors.textSecondary} align="center">
            {t('barcode.instruction')}
          </AppText>
          <Button
            label={torchOn ? t('barcode.flashOff') : t('barcode.flashOn')}
            accessibilityHint={t('a11y.flashToggle')}
            onPress={() => setTorchOn((on) => !on)}
            variant="secondary"
          />
        </View>
      ) : null}

      {/* Manual barcode entry is always available. */}
      <Card style={{ gap: theme.spacing.md }}>
        <Field
          testID="field-manual-barcode"
          label={t('barcode.manualBarcodeLabel')}
          value={manualCode}
          onChangeText={setManualCode}
          placeholder={t('barcode.manualBarcodePlaceholder')}
          keyboardType="number-pad"
        />
        <Button
          testID="button-lookup"
          label={t('barcode.lookUp')}
          onPress={() => void lookUp(manualCode)}
          disabled={manualCode.trim().length < 8}
        />
      </Card>

      <Button
        label={t('scan.enterManually')}
        onPress={() => router.replace('/scan/manual')}
        variant="ghost"
      />
    </Screen>
  );
}
