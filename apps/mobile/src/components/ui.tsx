/**
 * Shared UI primitives.
 *
 * Accessibility is built into these rather than bolted on at each call site:
 * every pressable meets the 48dp touch target, every icon carries a text
 * alternative, and every badge that conveys meaning through colour also carries
 * a glyph and a label.
 */

import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeProvider';

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

type TextVariant =
  'hero' | 'title1' | 'title2' | 'title3' | 'body' | 'callout' | 'footnote' | 'caption';

interface AppTextProps {
  readonly children: ReactNode;
  readonly variant?: TextVariant;
  readonly weight?: keyof ReturnType<typeof useTheme>['theme']['fontWeight'];
  readonly color?: string;
  readonly style?: StyleProp<TextStyle>;
  readonly numberOfLines?: number;
  readonly align?: 'left' | 'center' | 'right';
  readonly accessibilityRole?: 'header' | 'text';
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

export function AppText({
  children,
  variant = 'body',
  weight = 'regular',
  color,
  style,
  numberOfLines,
  align,
  accessibilityRole,
  accessibilityLabel,
  testID,
}: AppTextProps): React.JSX.Element {
  const { theme, scaleFont } = useTheme();
  return (
    <Text
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      numberOfLines={numberOfLines}
      style={[
        {
          fontSize: scaleFont(theme.fontSize[variant]),
          fontWeight: theme.fontWeight[weight],
          color: color ?? theme.colors.text,
          textAlign: align,
          // Line height tracks font size so large accessibility text does not
          // overlap.
          lineHeight: scaleFont(theme.fontSize[variant]) * 1.35,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/* ------------------------------------------------------------------ */
/* Surfaces                                                            */
/* ------------------------------------------------------------------ */

export function Card({
  children,
  style,
  tone = 'surface',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: 'surface' | 'raised' | 'sunken';
}): React.JSX.Element {
  const { theme } = useTheme();
  const background =
    tone === 'raised'
      ? theme.colors.surfaceRaised
      : tone === 'sunken'
        ? theme.colors.surfaceSunken
        : theme.colors.surface;

  return (
    <View
      style={[
        {
          backgroundColor: background,
          borderRadius: theme.radius.lg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          padding: theme.spacing.lg,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Divider(): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.border,
        marginVertical: theme.spacing.md,
      }}
    />
  );
}

export function Spacer({
  size = 'md',
}: {
  size?: keyof ReturnType<typeof useTheme>['theme']['spacing'];
}) {
  const { theme } = useTheme();
  return <View style={{ height: theme.spacing[size] }} />;
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  readonly size?: 'large' | 'medium' | 'small';
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly accessibilityHint?: string;
  readonly icon?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly fullWidth?: boolean;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'medium',
  disabled = false,
  loading = false,
  accessibilityHint,
  icon,
  style,
  testID,
  fullWidth = true,
}: ButtonProps): React.JSX.Element {
  const { theme, scaleFont } = useTheme();

  const palette = {
    primary: { bg: theme.colors.primary, fg: theme.colors.primaryText, border: 'transparent' },
    secondary: {
      bg: theme.colors.surface,
      fg: theme.colors.text,
      border: theme.colors.borderStrong,
    },
    ghost: { bg: 'transparent', fg: theme.colors.primary, border: 'transparent' },
    danger: { bg: theme.colors.danger, fg: '#FFFFFF', border: 'transparent' },
  }[variant];

  const height =
    size === 'large'
      ? Math.max(60, theme.touchTarget)
      : size === 'small'
        ? theme.touchTarget
        : 52;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      style={({ pressed }) => [
        {
          minHeight: height,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: theme.spacing.sm,
          paddingHorizontal: theme.spacing.lg,
          paddingVertical: theme.spacing.md,
          borderRadius: theme.radius.md,
          backgroundColor: palette.bg,
          borderWidth: variant === 'secondary' ? 1.5 : 0,
          borderColor: palette.border,
          opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={palette.fg} /> : icon}
      <Text
        style={{
          color: palette.fg,
          fontSize: scaleFont(size === 'large' ? theme.fontSize.callout : theme.fontSize.body),
          fontWeight: theme.fontWeight.semibold,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Badges                                                              */
/* ------------------------------------------------------------------ */

/**
 * A labelled badge. Colour is always accompanied by a glyph and text, so it
 * remains legible to colour-blind users and in screen readers.
 */
export function Badge({
  label,
  tone = 'neutral',
  glyph,
  accessibilityLabel,
}: {
  label: string;
  tone?: 'neutral' | 'info' | 'warning' | 'danger' | 'success' | 'demo';
  glyph?: string;
  accessibilityLabel?: string;
}): React.JSX.Element {
  const { theme, scaleFont } = useTheme();

  const palette = {
    neutral: { bg: theme.colors.surfaceSunken, fg: theme.colors.textSecondary },
    info: { bg: theme.colors.infoSurface, fg: theme.colors.info },
    warning: { bg: theme.colors.warningSurface, fg: theme.colors.warning },
    danger: { bg: theme.colors.dangerSurface, fg: theme.colors.danger },
    success: { bg: theme.colors.buySurface, fg: theme.colors.buyText },
    demo: { bg: theme.colors.demoBadge, fg: theme.colors.demoBadgeText },
  }[tone];

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel ?? label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        paddingHorizontal: theme.spacing.sm,
        paddingVertical: 4,
        borderRadius: theme.radius.sm,
        backgroundColor: palette.bg,
      }}
    >
      {glyph ? (
        <Text style={{ fontSize: scaleFont(theme.fontSize.caption), color: palette.fg }}>
          {glyph}
        </Text>
      ) : null}
      <Text
        style={{
          fontSize: scaleFont(theme.fontSize.caption),
          fontWeight: theme.fontWeight.semibold,
          color: palette.fg,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

/** Standard "this is sample data" badge, used wherever demo data is displayed. */
export function DemoBadge(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Badge
      label={t('common.demoData')}
      tone="demo"
      glyph="◆"
      accessibilityLabel={t('a11y.demoBadge')}
    />
  );
}

export function ApproximateBadge(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Badge
      label={t('common.approximate')}
      tone="warning"
      glyph="≈"
      accessibilityLabel={t('a11y.approximateBadge')}
    />
  );
}

export function OfflineBadge(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Badge
      label={t('common.offline')}
      tone="neutral"
      glyph="⊘"
      accessibilityLabel={t('a11y.offlineBadge')}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Notices                                                             */
/* ------------------------------------------------------------------ */

/**
 * An inline message. `critical` uses `accessibilityLiveRegion="assertive"` so a
 * screen reader interrupts to announce something like losing the C$200
 * exemption, which the user needs to hear before they reach the till.
 */
export function Notice({
  title,
  body,
  tone = 'info',
  action,
}: {
  title?: string;
  body: string;
  tone?: 'info' | 'warning' | 'critical' | 'success';
  action?: { label: string; onPress: () => void };
}): React.JSX.Element {
  const { theme } = useTheme();

  const palette = {
    info: { bg: theme.colors.infoSurface, fg: theme.colors.info, glyph: 'ⓘ' },
    warning: { bg: theme.colors.warningSurface, fg: theme.colors.warning, glyph: '⚠' },
    critical: { bg: theme.colors.dangerSurface, fg: theme.colors.danger, glyph: '⚠' },
    success: { bg: theme.colors.buySurface, fg: theme.colors.buyText, glyph: '✓' },
  }[tone];

  return (
    <View
      accessible
      accessibilityLiveRegion={tone === 'critical' ? 'assertive' : 'polite'}
      style={{
        flexDirection: 'row',
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        borderRadius: theme.radius.md,
        backgroundColor: palette.bg,
        borderLeftWidth: 4,
        borderLeftColor: palette.fg,
      }}
    >
      <AppText variant="callout" color={palette.fg} accessibilityLabel="">
        {palette.glyph}
      </AppText>
      <View style={{ flex: 1, gap: 4 }}>
        {title ? (
          <AppText variant="footnote" weight="bold" color={palette.fg}>
            {title}
          </AppText>
        ) : null}
        <AppText variant="footnote" color={theme.colors.text}>
          {body}
        </AppText>
        {action ? (
          <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            style={{ minHeight: theme.touchTarget, justifyContent: 'center' }}
          >
            <AppText variant="footnote" weight="bold" color={palette.fg}>
              {action.label} →
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Forms                                                               */
/* ------------------------------------------------------------------ */

interface FieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly placeholder?: string;
  readonly helpText?: string;
  readonly error?: string;
  readonly keyboardType?: 'default' | 'numeric' | 'decimal-pad' | 'number-pad';
  readonly autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  readonly multiline?: boolean;
  readonly required?: boolean;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly testID?: string;
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  helpText,
  error,
  keyboardType = 'default',
  autoCapitalize = 'sentences',
  multiline = false,
  required = false,
  prefix,
  suffix,
  testID,
}: FieldProps): React.JSX.Element {
  const { theme, scaleFont } = useTheme();
  const { t } = useTranslation();

  return (
    <View style={{ gap: theme.spacing.xs }}>
      <AppText variant="footnote" weight="semibold" color={theme.colors.textSecondary}>
        {label}
        {required ? '' : ` (${t('common.optional')})`}
      </AppText>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: 1.5,
          // The error border is reinforced by the error text below; colour alone
          // never signals the problem.
          borderColor: error ? theme.colors.danger : theme.colors.border,
          borderRadius: theme.radius.md,
          backgroundColor: theme.colors.surface,
          paddingHorizontal: theme.spacing.md,
          minHeight: theme.touchTarget,
        }}
      >
        {prefix ? (
          <AppText variant="body" color={theme.colors.textSecondary}>
            {prefix}
          </AppText>
        ) : null}
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.textTertiary}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          multiline={multiline}
          accessibilityLabel={label}
          accessibilityHint={helpText}
          aria-invalid={Boolean(error)}
          style={{
            flex: 1,
            paddingVertical: theme.spacing.md,
            paddingHorizontal: prefix || suffix ? theme.spacing.sm : 0,
            fontSize: scaleFont(theme.fontSize.body),
            color: theme.colors.text,
            minHeight: multiline ? 88 : undefined,
            textAlignVertical: multiline ? 'top' : 'center',
          }}
        />
        {suffix ? (
          <AppText variant="body" color={theme.colors.textSecondary}>
            {suffix}
          </AppText>
        ) : null}
      </View>

      {error ? (
        <AppText
          variant="caption"
          color={theme.colors.danger}
          accessibilityRole="text"
          accessibilityLabel={`${label}: ${error}`}
        >
          ⚠ {error}
        </AppText>
      ) : helpText ? (
        <AppText variant="caption" color={theme.colors.textTertiary}>
          {helpText}
        </AppText>
      ) : null}
    </View>
  );
}

/** Horizontal option picker. Selection is conveyed by border, weight and state. */
export function OptionPicker<T extends string>({
  label,
  value,
  options,
  onChange,
  helpText,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  helpText?: string;
}): React.JSX.Element {
  const { theme } = useTheme();

  return (
    <View style={{ gap: theme.spacing.xs }}>
      <AppText variant="footnote" weight="semibold" color={theme.colors.textSecondary}>
        {label}
      </AppText>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: theme.spacing.sm, paddingVertical: 2 }}
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              onPress={() => onChange(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.label}
              style={{
                minHeight: theme.touchTarget,
                justifyContent: 'center',
                paddingHorizontal: theme.spacing.lg,
                borderRadius: theme.radius.pill,
                borderWidth: 1.5,
                borderColor: selected ? theme.colors.primary : theme.colors.border,
                backgroundColor: selected ? theme.colors.primary : theme.colors.surface,
              }}
            >
              <AppText
                variant="footnote"
                weight={selected ? 'bold' : 'medium'}
                color={selected ? theme.colors.primaryText : theme.colors.text}
              >
                {selected ? '✓ ' : ''}
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>
      {helpText ? (
        <AppText variant="caption" color={theme.colors.textTertiary}>
          {helpText}
        </AppText>
      ) : null}
    </View>
  );
}

/** A labelled row with a right-hand value. Used throughout the breakdown. */
export function DataRow({
  label,
  value,
  emphasis = false,
  tone,
  sublabel,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
  tone?: 'default' | 'positive' | 'negative' | 'muted';
  sublabel?: string;
}): React.JSX.Element {
  const { theme } = useTheme();
  const valueColor =
    tone === 'positive'
      ? theme.colors.buyText
      : tone === 'negative'
        ? theme.colors.skipText
        : tone === 'muted'
          ? theme.colors.textTertiary
          : theme.colors.text;

  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: theme.spacing.md,
        paddingVertical: theme.spacing.xs,
      }}
    >
      <View style={{ flex: 1 }}>
        <AppText
          variant="footnote"
          weight={emphasis ? 'semibold' : 'regular'}
          color={emphasis ? theme.colors.text : theme.colors.textSecondary}
        >
          {label}
        </AppText>
        {sublabel ? (
          <AppText variant="caption" color={theme.colors.textTertiary}>
            {sublabel}
          </AppText>
        ) : null}
      </View>
      <AppText
        variant={emphasis ? 'callout' : 'footnote'}
        weight={emphasis ? 'bold' : 'medium'}
        color={valueColor}
      >
        {value}
      </AppText>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* States                                                              */
/* ------------------------------------------------------------------ */

export function LoadingState({ label }: { label?: string }): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();
  return (
    <View
      accessible
      accessibilityLabel={label ?? t('a11y.loading')}
      accessibilityLiveRegion="polite"
      style={{ alignItems: 'center', gap: theme.spacing.md, padding: theme.spacing.xl }}
    >
      <ActivityIndicator size="large" color={theme.colors.primary} />
      <AppText variant="footnote" color={theme.colors.textSecondary} align="center">
        {label ?? t('common.loading')}
      </AppText>
    </View>
  );
}

export function EmptyState({
  title,
  body,
  action,
  glyph = '○',
}: {
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
  glyph?: string;
}): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: theme.spacing.md, padding: theme.spacing.xl }}>
      <AppText variant="title1" color={theme.colors.textTertiary}>
        {glyph}
      </AppText>
      <AppText variant="callout" weight="semibold" align="center">
        {title}
      </AppText>
      {body ? (
        <AppText variant="footnote" color={theme.colors.textSecondary} align="center">
          {body}
        </AppText>
      ) : null}
      {action ? (
        <Button label={action.label} onPress={action.onPress} fullWidth={false} />
      ) : null}
    </View>
  );
}

export function ErrorState({
  title,
  body,
  onRetry,
}: {
  title: string;
  body: string;
  onRetry?: () => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={{ gap: theme.spacing.md, padding: theme.spacing.lg }}>
      <Notice title={title} body={body} tone="warning" />
      {onRetry ? (
        <Button label={t('common.retry')} onPress={onRetry} variant="secondary" />
      ) : null}
    </View>
  );
}

/** A collapsible section. Used for the expandable calculation breakdown. */
export function Collapsible({
  title,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();

  return (
    <View>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={title}
        accessibilityHint={
          expanded
            ? t('a11y.collapseSection', { section: title })
            : t('a11y.expandSection', { section: title })
        }
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: theme.touchTarget,
        }}
      >
        <AppText variant="body" weight="semibold">
          {title}
        </AppText>
        <AppText variant="body" color={theme.colors.textSecondary}>
          {expanded ? '▾' : '▸'}
        </AppText>
      </Pressable>
      {expanded ? <View style={{ paddingTop: theme.spacing.sm }}>{children}</View> : null}
    </View>
  );
}

/** Screen-level scroll container with consistent padding and background. */
export function Screen({
  children,
  scroll = true,
  style,
}: {
  children: ReactNode;
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const { theme } = useTheme();
  const content = (
    <View style={[{ padding: theme.spacing.lg, gap: theme.spacing.lg }, style]}>
      {children}
    </View>
  );

  if (!scroll) {
    return <View style={{ flex: 1, backgroundColor: theme.colors.background }}>{content}</View>;
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentContainerStyle={{ paddingBottom: theme.spacing.xxxl }}
      keyboardShouldPersistTaps="handled"
    >
      {content}
    </ScrollView>
  );
}
