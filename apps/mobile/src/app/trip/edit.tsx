/**
 * Trip creation and editing.
 *
 * Departure and return capture an exact date AND time. That is not fussiness:
 * the whole exemption tier turns on elapsed hours, and a date-only picker would
 * make 23h59m indistinguishable from 24h01m — the single most consequential
 * boundary in the product.
 */

import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  PROVINCE_CODES,
  US_STATE_CODES,
  computeTripDuration,
  type ProvinceCode,
  type UsStateCode,
} from '@borderworth/shared';
import { selectExemptionTier, CURRENT_RULESET } from '@borderworth/calculation-engine';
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
import { formatDuration, type SupportedLanguage } from '@/i18n';

/** Splits an ISO instant into the date and time strings the form edits. */
function splitInstant(iso: string): { date: string; time: string } {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

/** Recombines a local date and time into an ISO instant, or null if invalid. */
function joinInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const parsed = new Date(`${date}T${time}:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export default function TripEditScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const existing = useActiveTrip();
  const createTrip = useTripStore((state) => state.createTrip);
  const updateTrip = useTripStore((state) => state.updateTrip);
  const addTraveller = useTripStore((state) => state.addTraveller);
  const removeTraveller = useTripStore((state) => state.removeTraveller);
  const settings = useSettingsStore((state) => state.settings);
  const language = useSettingsStore((state) => state.language) as SupportedLanguage;

  const now = new Date();
  const defaultDeparture = splitInstant(
    existing?.departureAt ?? new Date(now.getTime() - 3_600_000).toISOString(),
  );
  const defaultReturn = splitInstant(
    existing?.returnAt ?? new Date(now.getTime() + 30 * 3_600_000).toISOString(),
  );

  const [name, setName] = useState(existing?.name ?? '');
  const [departureDate, setDepartureDate] = useState(defaultDeparture.date);
  const [departureTime, setDepartureTime] = useState(defaultDeparture.time);
  const [returnDate, setReturnDate] = useState(defaultReturn.date);
  const [returnTime, setReturnTime] = useState(defaultReturn.time);
  const [province, setProvince] = useState<ProvinceCode>(
    existing?.provinceCode ?? settings.provinceCode,
  );
  const [usState, setUsState] = useState<UsStateCode>(
    (existing?.usStateCodes[0] as UsStateCode | undefined) ?? settings.defaultUsStateCode,
  );
  const [markup, setMarkup] = useState(
    String(existing?.cardMarkupPercent ?? settings.cardMarkupPercent),
  );
  const [newTravellerName, setNewTravellerName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const departureAt = joinInstant(departureDate, departureTime);
  const returnAt = joinInstant(returnDate, returnTime);

  /* Live preview of which exemption tier the entered times qualify for. */
  let durationPreview: string | null = null;
  let tierPreview: string | null = null;
  if (departureAt && returnAt) {
    try {
      const duration = computeTripDuration(departureAt, returnAt);
      durationPreview = formatDuration(
        duration.wholeDays,
        duration.remainderHours,
        duration.remainderMinutes,
        language,
      );
      const tier = selectExemptionTier(duration.totalHours, CURRENT_RULESET);
      tierPreview = tier
        ? t(`exemption.tier.${tier.labelKey.replace('exemption.tier.', '')}`)
        : t('exemption.tier.none');
    } catch {
      durationPreview = null;
      tierPreview = null;
    }
  }

  function handleSave(): void {
    setError(null);

    if (name.trim() === '') {
      setError(t('manualEntry.errors.nameRequired'));
      return;
    }
    if (!departureAt || !returnAt) {
      setError(t('trip.departureHelp'));
      return;
    }
    if (new Date(returnAt) < new Date(departureAt)) {
      setError(t('trip.departureHelp'));
      return;
    }

    const markupPercent = Number(markup.replace(',', '.'));
    const safeMarkup =
      Number.isFinite(markupPercent) && markupPercent >= 0 && markupPercent <= 20
        ? markupPercent
        : settings.cardMarkupPercent;

    if (existing) {
      updateTrip(existing.id, {
        name: name.trim(),
        departureAt,
        returnAt,
        provinceCode: province,
        usStateCodes: [usState],
        cardMarkupPercent: safeMarkup,
      });
    } else {
      createTrip({
        name: name.trim(),
        departureAt,
        returnAt,
        provinceCode: province,
        usStateCodes: [usState],
        travellerNames: [t('trip.adult')],
        cardMarkupPercent: safeMarkup,
      });
    }
    router.replace('/trip');
  }

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {existing ? t('trip.edit') : t('trip.create')}
      </AppText>

      {error ? <Notice body={error} tone="warning" /> : null}

      <Card style={{ gap: theme.spacing.lg }}>
        <Field
          testID="field-trip-name"
          label={t('trip.name')}
          value={name}
          onChangeText={setName}
          placeholder={t('trip.namePlaceholder')}
          required
        />

        <View style={{ gap: theme.spacing.sm }}>
          <AppText variant="footnote" weight="semibold" color={theme.colors.textSecondary}>
            {t('trip.departure')}
          </AppText>
          <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
            <View style={{ flex: 2 }}>
              <Field
                testID="field-departure-date"
                label="YYYY-MM-DD"
                value={departureDate}
                onChangeText={setDepartureDate}
                required
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                testID="field-departure-time"
                label="HH:MM"
                value={departureTime}
                onChangeText={setDepartureTime}
                required
              />
            </View>
          </View>
        </View>

        <View style={{ gap: theme.spacing.sm }}>
          <AppText variant="footnote" weight="semibold" color={theme.colors.textSecondary}>
            {t('trip.return')}
          </AppText>
          <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
            <View style={{ flex: 2 }}>
              <Field
                testID="field-return-date"
                label="YYYY-MM-DD"
                value={returnDate}
                onChangeText={setReturnDate}
                required
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                testID="field-return-time"
                label="HH:MM"
                value={returnTime}
                onChangeText={setReturnTime}
                required
              />
            </View>
          </View>
          <AppText variant="caption" color={theme.colors.textTertiary}>
            {t('trip.departureHelp')}
          </AppText>
        </View>

        {/* Live tier preview — makes the 24h/48h boundary visible while editing. */}
        {durationPreview && tierPreview ? (
          <Notice body={`${durationPreview} · ${tierPreview}`} tone="info" />
        ) : null}
      </Card>

      <Card style={{ gap: theme.spacing.lg }}>
        <OptionPicker
          label={t('trip.province')}
          value={province}
          options={PROVINCE_CODES.map((code) => ({
            value: code,
            label: t(`province.${code}`),
          }))}
          onChange={setProvince}
        />
        <OptionPicker
          label={t('trip.statesVisited')}
          value={usState}
          options={US_STATE_CODES.map((code) => ({ value: code, label: code }))}
          onChange={setUsState}
        />
        <Field
          label={t('trip.cardMarkup')}
          value={markup}
          onChangeText={setMarkup}
          keyboardType="decimal-pad"
          suffix="%"
          helpText={t('fx.markupHelp')}
        />
      </Card>

      {/* Travellers can only be managed once the trip exists. */}
      {existing ? (
        <Card style={{ gap: theme.spacing.md }}>
          <AppText variant="footnote" weight="bold" color={theme.colors.textSecondary}>
            {t('trip.travellers').toUpperCase()}
          </AppText>
          {existing.travellers.map((traveller) => (
            <View
              key={traveller.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                minHeight: theme.touchTarget,
              }}
            >
              <AppText variant="body">{traveller.displayName}</AppText>
              {existing.travellers.length > 1 ? (
                <Button
                  label={t('common.remove')}
                  onPress={() => removeTraveller(existing.id, traveller.id)}
                  variant="ghost"
                  size="small"
                  fullWidth={false}
                />
              ) : null}
            </View>
          ))}
          <Field
            label={t('trip.travellerName')}
            value={newTravellerName}
            onChangeText={setNewTravellerName}
          />
          <Button
            label={t('trip.addTraveller')}
            onPress={() => {
              if (newTravellerName.trim() === '') return;
              addTraveller(existing.id, newTravellerName.trim(), 'adult');
              setNewTravellerName('');
            }}
            variant="secondary"
          />
          <AppText variant="caption" color={theme.colors.textTertiary}>
            {t('trip.dependentNote')}
          </AppText>
        </Card>
      ) : null}

      <Button
        testID="button-save-trip"
        label={t('common.save')}
        onPress={handleSave}
        size="large"
      />
      <Button label={t('common.cancel')} onPress={() => router.back()} variant="ghost" />
      <Spacer size="xxl" />
    </Screen>
  );
}
