/**
 * Scan screen — the main screen and the launch screen.
 *
 * Three big actions, sized for one-handed use in a shop aisle. Everything else
 * on the screen is secondary: the trip context strip, the exemption headroom,
 * and recent scans.
 *
 * The design target is a decision in under ten seconds, so the primary actions
 * are reachable with a thumb and nothing blocks first paint.
 */

import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BRAND } from '@borderworth/config';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Badge,
  Button,
  Card,
  DemoBadge,
  EmptyState,
  Notice,
  OfflineBadge,
  Screen,
} from '@/components/ui';
import { BorderWorthMark } from '@/components/BorderWorthMark';
import { useActiveTrip, useTripStore } from '@/state/trip-store';
import { useSettingsStore } from '@/state/settings-store';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useTripCalculation } from '@/hooks/use-trip-calculation';
import { formatMoney, type SupportedLanguage } from '@/i18n';

export default function ScanScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const trip = useActiveTrip();
  const calculation = useTripCalculation();
  const history = useTripStore((state) => state.history);
  const demoMode = useSettingsStore((state) => state.settings.demoMode);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;
  const { isOnline } = useConnectivity();

  const remaining = calculation?.perTraveller[0]?.remaining ?? null;
  const forfeited = calculation?.perTraveller.some((p) => p.exemptionForfeited) ?? false;

  return (
    <Screen style={{ paddingTop: insets.top + theme.spacing.md }}>
      {/* Header */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md }}>
        <BorderWorthMark size={44} />
        <View style={{ flex: 1 }}>
          <AppText variant="title2" weight="heavy" accessibilityRole="header">
            {t('scan.title')}
          </AppText>
          <AppText variant="footnote" color={theme.colors.textSecondary}>
            {t('scan.subtitle')}
          </AppText>
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
        {demoMode ? <DemoBadge /> : null}
        {!isOnline ? <OfflineBadge /> : null}
      </View>

      {!isOnline ? (
        <Notice title={t('errors.offlineTitle')} body={t('errors.offlineBody')} tone="info" />
      ) : null}

      {/* Trip context */}
      {trip ? (
        <Card
          tone="sunken"
          style={{ gap: theme.spacing.xs, paddingVertical: theme.spacing.md }}
        >
          <AppText variant="caption" color={theme.colors.textSecondary}>
            {t('scan.activeTrip', { name: trip.name })}
          </AppText>
          {remaining ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
              <AppText
                variant="callout"
                weight="bold"
                color={forfeited ? theme.colors.danger : theme.colors.text}
              >
                {forfeited
                  ? t('exemption.forfeited')
                  : `${formatMoney(remaining.minor, 'CAD', language)} ${t('exemption.remaining').toLowerCase()}`}
              </AppText>
              {forfeited ? (
                <Badge label="⚠" tone="danger" accessibilityLabel={t('a11y.warningIcon')} />
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : (
        <Notice
          title={t('scan.noTripTitle')}
          body={t('scan.noTripBody')}
          tone="info"
          action={{ label: t('scan.createTrip'), onPress: () => router.push('/trip/edit') }}
        />
      )}

      {/* The three primary actions */}
      <View style={{ gap: theme.spacing.md }}>
        <PrimaryAction
          glyph="⊡"
          title={t('scan.scanBarcode')}
          hint={t('scan.scanBarcodeHint')}
          onPress={() => router.push('/scan/barcode')}
          testID="action-scan-barcode"
        />
        <PrimaryAction
          glyph="◎"
          title={t('scan.takePhoto')}
          hint={t('scan.takePhotoHint')}
          onPress={() => router.push('/scan/photo')}
          testID="action-take-photo"
        />
        <PrimaryAction
          glyph="✎"
          title={t('scan.enterManually')}
          hint={t('scan.enterManuallyHint')}
          onPress={() => router.push('/scan/manual')}
          testID="action-enter-manually"
        />
      </View>

      <Button
        label={t('scan.tryDemo')}
        onPress={() => router.push('/demo')}
        variant="ghost"
        testID="action-demo"
      />

      {/* Recent */}
      <View style={{ gap: theme.spacing.sm }}>
        <AppText
          variant="footnote"
          weight="bold"
          color={theme.colors.textSecondary}
          accessibilityRole="header"
        >
          {t('scan.recentScans').toUpperCase()}
        </AppText>
        {history.length === 0 ? (
          <EmptyState title={t('history.empty')} body={t('history.emptyBody')} />
        ) : (
          history.slice(0, 3).map((entry) => (
            <Card key={entry.id} tone="sunken" style={{ paddingVertical: theme.spacing.md }}>
              <AppText variant="footnote" weight="semibold" numberOfLines={1}>
                {entry.product?.name ?? t(`history.scanKind.${entry.kind}`)}
              </AppText>
              {entry.resultSummary ? (
                <AppText variant="caption" color={theme.colors.textSecondary}>
                  {t(`result.verdict.${entry.resultSummary.verdict}`)} ·{' '}
                  {formatMoney(entry.resultSummary.savingsCadMinor, 'CAD', language)}
                </AppText>
              ) : null}
            </Card>
          ))
        )}
      </View>

      <AppText variant="caption" color={theme.colors.textTertiary} align="center">
        {BRAND.name} · {t('settings.disclaimer')}
      </AppText>
    </Screen>
  );
}

/**
 * A large primary action. 88dp tall so it is comfortably thumb-reachable and
 * well above the 48dp minimum even at the largest font scale.
 */
function PrimaryAction({
  glyph,
  title,
  hint,
  onPress,
  testID,
}: {
  glyph: string;
  title: string;
  hint: string;
  onPress: () => void;
  testID: string;
}): React.JSX.Element {
  const { theme } = useTheme();

  return (
    <Button
      testID={testID}
      label={title}
      accessibilityHint={hint}
      onPress={onPress}
      size="large"
      variant="primary"
      style={{ minHeight: 88, paddingHorizontal: theme.spacing.xl }}
      icon={
        <AppText variant="title2" color={theme.colors.primaryText} accessibilityLabel="">
          {glyph}
        </AppText>
      }
    />
  );
}
