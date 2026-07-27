/**
 * Scan history.
 *
 * Local only, capped at 100 entries, and clearable in one tap. History is a
 * convenience, not a record — nothing here is ever sent anywhere.
 */

import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeProvider';
import { AppText, Button, Card, EmptyState, Notice, Screen } from '@/components/ui';
import { useTripStore } from '@/state/trip-store';
import { useSettingsStore } from '@/state/settings-store';
import { formatDateTime, formatMoney, type SupportedLanguage } from '@/i18n';

export default function HistoryScreen(): React.JSX.Element {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const history = useTripStore((state) => state.history);
  const clearHistory = useTripStore((state) => state.clearHistory);
  const settings = useSettingsStore((state) => state.settings);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const [confirming, setConfirming] = useState(false);

  if (history.length === 0) {
    return (
      <Screen>
        <EmptyState title={t('history.empty')} body={t('history.emptyBody')} glyph="≡" />
      </Screen>
    );
  }

  return (
    <Screen>
      {confirming ? (
        <Notice
          title={t('history.clearAll')}
          body={t('history.clearConfirm')}
          tone="warning"
          action={{
            label: t('common.confirm'),
            onPress: () => {
              clearHistory();
              setConfirming(false);
            },
          }}
        />
      ) : null}

      {history.map((entry) => (
        <Card key={entry.id} style={{ gap: theme.spacing.xs }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              gap: theme.spacing.md,
            }}
          >
            <AppText variant="body" weight="semibold" style={{ flex: 1 }} numberOfLines={2}>
              {entry.product?.name ?? t(`history.scanKind.${entry.kind}`)}
            </AppText>
            {entry.resultSummary ? (
              <AppText
                variant="footnote"
                weight="bold"
                color={
                  entry.resultSummary.verdict === 'BUY'
                    ? theme.colors.buyText
                    : entry.resultSummary.verdict === 'SKIP'
                      ? theme.colors.skipText
                      : theme.colors.maybeText
                }
              >
                {t(`result.verdict.${entry.resultSummary.verdict}`)}
              </AppText>
            ) : null}
          </View>

          <AppText variant="caption" color={theme.colors.textSecondary}>
            {t(`history.scanKind.${entry.kind}`)} ·{' '}
            {formatDateTime(entry.createdAt, language, settings.timeFormat)}
            {entry.barcode ? ` · ${entry.barcode}` : ''}
          </AppText>

          {entry.resultSummary ? (
            <AppText variant="caption" color={theme.colors.textTertiary}>
              {t('result.estimatedSaving')}:{' '}
              {formatMoney(entry.resultSummary.savingsCadMinor, 'CAD', language)}
            </AppText>
          ) : null}
        </Card>
      ))}

      <Button
        label={t('history.clearAll')}
        onPress={() => setConfirming(true)}
        variant="danger"
      />
    </Screen>
  );
}
