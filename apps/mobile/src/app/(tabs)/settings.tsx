/**
 * Settings.
 *
 * Also the app's privacy surface: it explains in plain language what is stored
 * and where, keeps analytics opt-in, and provides the one-tap local-data
 * deletion that makes those statements verifiable.
 */

import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';
import { BRAND } from '@borderworth/config';
import {
  PROVINCE_CODES,
  US_STATE_CODES,
  parseUserAmount,
  rateFromDecimal,
  rateToDecimal,
  type ProvinceCode,
  type UsStateCode,
} from '@borderworth/shared';
import { CURRENT_RULESET } from '@borderworth/calculation-engine';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  Divider,
  Field,
  Notice,
  OptionPicker,
  Screen,
  Spacer,
} from '@/components/ui';
import { useSettingsStore } from '@/state/settings-store';
import { useTripStore } from '@/state/trip-store';
import { formatRate, type SupportedLanguage } from '@/i18n';

export default function SettingsScreen(): React.JSX.Element {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const setManualExchangeRate = useSettingsStore((state) => state.setManualExchangeRate);
  const resetAll = useSettingsStore((state) => state.resetAll);
  const resetTrips = useTripStore((state) => state.reset);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const [markup, setMarkup] = useState(String(settings.cardMarkupPercent));
  const [minSavings, setMinSavings] = useState((settings.minSavingsCadMinor / 100).toFixed(2));
  const [minPercent, setMinPercent] = useState(String(settings.minSavingsPercent));
  const [manualRate, setManualRate] = useState(
    settings.manualExchangeRateNano === null
      ? ''
      : rateToDecimal(settings.manualExchangeRateNano as never).toFixed(4),
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleted, setDeleted] = useState(false);

  const appVersion = Constants.expoConfig?.version ?? '0.1.0';

  return (
    <Screen>
      {/* Preferences */}
      <Card style={{ gap: theme.spacing.lg }}>
        <SectionHeader title={t('settings.sections.preferences')} />

        <OptionPicker
          label={t('settings.language')}
          value={settings.language}
          options={[
            { value: 'system' as const, label: t('settings.languageSystem') },
            { value: 'en' as const, label: 'English' },
            { value: 'fr' as const, label: 'Français' },
          ]}
          onChange={(value) => update({ language: value })}
        />

        <OptionPicker
          label={t('settings.theme')}
          value={settings.themePreference}
          options={[
            { value: 'system' as const, label: t('settings.themeSystem') },
            { value: 'light' as const, label: t('settings.themeLight') },
            { value: 'dark' as const, label: t('settings.themeDark') },
          ]}
          onChange={(value) => update({ themePreference: value })}
        />

        <OptionPicker
          label={t('settings.timeFormat')}
          value={settings.timeFormat}
          options={[
            { value: 'system' as const, label: t('settings.themeSystem') },
            { value: '12h' as const, label: t('settings.timeFormat12h') },
            { value: '24h' as const, label: t('settings.timeFormat24h') },
          ]}
          onChange={(value) => update({ timeFormat: value })}
        />

        <OptionPicker
          label={t('settings.province')}
          value={settings.provinceCode}
          options={PROVINCE_CODES.map((code) => ({
            value: code as ProvinceCode,
            label: t(`province.${code}`),
          }))}
          onChange={(value) => update({ provinceCode: value })}
        />

        <OptionPicker
          label={t('settings.defaultState')}
          value={settings.defaultUsStateCode}
          options={US_STATE_CODES.map((code) => ({ value: code as UsStateCode, label: code }))}
          onChange={(value) => update({ defaultUsStateCode: value })}
        />

        <ToggleRow
          label={t('settings.reducedMotion')}
          value={settings.reducedMotion}
          onChange={(value) => update({ reducedMotion: value })}
        />
      </Card>

      {/* Calculation */}
      <Card style={{ gap: theme.spacing.lg }}>
        <SectionHeader title={t('settings.sections.calculation')} />

        <Field
          testID="field-card-markup"
          label={t('settings.cardMarkup')}
          value={markup}
          onChangeText={(value) => {
            setMarkup(value);
            const parsed = Number(value.replace(',', '.'));
            if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 20) {
              update({ cardMarkupPercent: parsed });
            }
          }}
          keyboardType="decimal-pad"
          suffix="%"
          helpText={t('fx.markupHelp')}
        />

        <Field
          label={t('settings.minSavings')}
          value={minSavings}
          onChangeText={(value) => {
            setMinSavings(value);
            const parsed = parseUserAmount(value, 'CAD');
            if (parsed && parsed.minor >= 0) update({ minSavingsCadMinor: parsed.minor });
          }}
          keyboardType="decimal-pad"
          prefix="C$"
          helpText={t('settings.minSavingsHelp')}
        />

        <Field
          label={t('settings.minSavingsPercent')}
          value={minPercent}
          onChangeText={(value) => {
            setMinPercent(value);
            const parsed = Number(value.replace(',', '.'));
            if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
              update({ minSavingsPercent: parsed });
            }
          }}
          keyboardType="decimal-pad"
          suffix="%"
        />

        <Divider />

        <Field
          label={t('fx.manualRateLabel')}
          value={manualRate}
          onChangeText={(value) => {
            setManualRate(value);
            const parsed = Number(value.replace(',', '.'));
            if (value.trim() === '') {
              void setManualExchangeRate(null);
            } else if (Number.isFinite(parsed) && parsed > 0) {
              void setManualExchangeRate(rateFromDecimal(parsed));
            }
          }}
          keyboardType="decimal-pad"
          helpText={t('fx.enterManualRate')}
        />
        {settings.manualExchangeRateNano !== null ? (
          <Notice
            body={`${t('fx.userEnteredRate')}: ${formatRate(
              rateToDecimal(settings.manualExchangeRateNano as never),
              language,
            )}`}
            tone="info"
            action={{
              label: t('common.clear'),
              onPress: () => {
                setManualRate('');
                void setManualExchangeRate(null);
              },
            }}
          />
        ) : null}

        <ToggleRow
          label={t('settings.demoMode')}
          helpText={t('settings.demoModeHelp')}
          value={settings.demoMode}
          onChange={(value) => update({ demoMode: value })}
        />
      </Card>

      {/* Data and privacy */}
      <Card style={{ gap: theme.spacing.lg }}>
        <SectionHeader title={t('settings.sections.data')} />

        <ToggleRow
          label={t('settings.analytics')}
          helpText={t('settings.analyticsHelp')}
          value={settings.analyticsEnabled}
          onChange={(value) => update({ analyticsEnabled: value })}
        />

        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="footnote" weight="semibold">
            {t('settings.privacy')}
          </AppText>
          <AppText variant="caption" color={theme.colors.textSecondary}>
            {t('settings.privacyBody')}
          </AppText>
        </View>

        <Divider />

        {deleted ? <Notice body={t('settings.deleteDataDone')} tone="success" /> : null}

        {confirmingDelete ? (
          <Notice
            title={t('settings.deleteData')}
            body={t('settings.deleteDataConfirm')}
            tone="critical"
            action={{
              label: t('common.confirm'),
              onPress: () => {
                void (async () => {
                  resetTrips();
                  await resetAll();
                  setConfirmingDelete(false);
                  setDeleted(true);
                })();
              },
            }}
          />
        ) : (
          <View style={{ gap: theme.spacing.xs }}>
            <Button
              testID="button-delete-data"
              label={t('settings.deleteData')}
              onPress={() => setConfirmingDelete(true)}
              variant="danger"
            />
            <AppText variant="caption" color={theme.colors.textTertiary}>
              {t('settings.deleteDataHelp')}
            </AppText>
          </View>
        )}
      </Card>

      {/* About and rule provenance */}
      <Card style={{ gap: theme.spacing.md }}>
        <SectionHeader title={t('settings.sections.about')} />

        <AppText variant="footnote" weight="semibold">
          {BRAND.name} · {t('settings.version', { version: appVersion })}
        </AppText>

        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="footnote" weight="semibold">
            {t('settings.rulesVersion')}: {CURRENT_RULESET.id}
          </AppText>
          <AppText variant="caption" color={theme.colors.textSecondary}>
            {t('settings.rulesSource')}:
          </AppText>
          {[
            CURRENT_RULESET.exemption.source,
            CURRENT_RULESET.canadianTax.source,
            CURRENT_RULESET.duty.source,
          ].map((source) => (
            <AppText key={source.name} variant="caption" color={theme.colors.textTertiary}>
              • {source.name} — {t('settings.rulesVerified', { date: source.lastVerifiedAt })}
            </AppText>
          ))}
        </View>

        {/* Honesty about how the rules were verified. */}
        {[
          CURRENT_RULESET.exemption.source,
          CURRENT_RULESET.canadianTax.source,
          CURRENT_RULESET.duty.source,
        ].some((source) => source.verificationMethod !== 'direct') ? (
          <Notice body={t('settings.rulesUnverifiedWarning')} tone="warning" />
        ) : null}

        {CURRENT_RULESET.disclaimerKeys.map((key) => (
          <AppText key={key} variant="caption" color={theme.colors.textTertiary}>
            • {t(key)}
          </AppText>
        ))}

        <Divider />
        <AppText variant="caption" color={theme.colors.textSecondary}>
          {t('settings.disclaimer')}
        </AppText>
      </Card>

      <Spacer size="xxl" />
    </Screen>
  );
}

function SectionHeader({ title }: { title: string }): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <AppText
      variant="footnote"
      weight="bold"
      color={theme.colors.textSecondary}
      accessibilityRole="header"
    >
      {title.toUpperCase()}
    </AppText>
  );
}

function ToggleRow({
  label,
  helpText,
  value,
  onChange,
}: {
  label: string;
  helpText?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: theme.spacing.md,
        minHeight: theme.touchTarget,
      }}
    >
      <View style={{ flex: 1 }}>
        <AppText variant="footnote" weight="semibold">
          {label}
        </AppText>
        {helpText ? (
          <AppText variant="caption" color={theme.colors.textTertiary}>
            {helpText}
          </AppText>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        accessibilityHint={helpText}
        trackColor={{ false: theme.colors.border, true: theme.colors.primary }}
      />
    </View>
  );
}
