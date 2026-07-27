/**
 * Design tokens.
 *
 * Consumer-finance aesthetic: high contrast, generous spacing, no decoration
 * that competes with the number the user came for.
 *
 * Accessibility constraints baked into the tokens rather than left to
 * components:
 *  - Body text meets WCAG AA (4.5:1) on its surface in both themes.
 *  - `touchTarget` is 48dp, above the 44dp minimum, and is the floor for every
 *    interactive element.
 *  - Verdict colours are ALWAYS paired with an icon and a text label. Colour is
 *    never the only carrier of meaning.
 */

import { BRAND } from '@borderworth/config';

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  pill: 999,
} as const;

/**
 * Base font sizes. Components multiply these by the OS font scale via
 * `useFontScale`, so Dynamic Type / font-size accessibility settings work.
 */
export const fontSize = {
  caption: 12,
  footnote: 13,
  body: 16,
  callout: 18,
  title3: 20,
  title2: 24,
  title1: 30,
  hero: 44,
} as const;

export const fontWeight = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  heavy: '800',
} as const;

/** Minimum interactive size in dp. */
export const touchTarget = 48;

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  textInverse: string;
  primary: string;
  primaryText: string;
  accent: string;
  buy: string;
  buySurface: string;
  buyText: string;
  maybe: string;
  maybeSurface: string;
  maybeText: string;
  skip: string;
  skipSurface: string;
  skipText: string;
  warning: string;
  warningSurface: string;
  danger: string;
  dangerSurface: string;
  info: string;
  infoSurface: string;
  demoBadge: string;
  demoBadgeText: string;
  overlay: string;
  focusRing: string;
}

export const lightColors: ThemeColors = {
  background: '#F5F7FA',
  surface: '#FFFFFF',
  surfaceRaised: '#FFFFFF',
  surfaceSunken: '#ECF0F5',
  border: '#D8E0E9',
  borderStrong: '#A9B7C6',
  text: '#101A24',
  textSecondary: '#48586A',
  textTertiary: '#6B7C90',
  textInverse: '#FFFFFF',
  primary: BRAND.colors.primary,
  primaryText: '#FFFFFF',
  accent: BRAND.colors.maple,
  buy: BRAND.colors.buy,
  buySurface: '#E4F5EC',
  buyText: '#0A5436',
  maybe: BRAND.colors.maybe,
  maybeSurface: '#FCF1DF',
  maybeText: '#7A4800',
  skip: BRAND.colors.skip,
  skipSurface: '#FBE9E9',
  skipText: '#7A1818',
  warning: '#B26A00',
  warningSurface: '#FCF1DF',
  danger: '#A62121',
  dangerSurface: '#FBE9E9',
  info: '#0E5A8A',
  infoSurface: '#E3F0F8',
  demoBadge: '#4B3B8F',
  demoBadgeText: '#FFFFFF',
  overlay: 'rgba(16, 26, 36, 0.45)',
  focusRing: '#1E6FD9',
};

export const darkColors: ThemeColors = {
  background: '#0B1219',
  surface: '#141E29',
  surfaceRaised: '#1C2833',
  surfaceSunken: '#080E14',
  border: '#2A3947',
  borderStrong: '#42566A',
  text: '#F2F6FA',
  textSecondary: '#B3C1D0',
  textTertiary: '#8797A8',
  textInverse: '#0B1219',
  primary: '#5EA9E0',
  primaryText: '#08131C',
  accent: '#FF6B7F',
  // Lightened so they clear 4.5:1 against the dark surfaces.
  buy: '#4ADE9B',
  buySurface: '#0D2C20',
  buyText: '#7FEFBB',
  maybe: '#F0B45C',
  maybeSurface: '#33240C',
  maybeText: '#FFD08A',
  skip: '#F58686',
  skipSurface: '#331515',
  skipText: '#FFAAAA',
  warning: '#F0B45C',
  warningSurface: '#33240C',
  danger: '#F58686',
  dangerSurface: '#331515',
  info: '#6CB8E8',
  infoSurface: '#0E2735',
  demoBadge: '#A99BE8',
  demoBadgeText: '#150F2E',
  overlay: 'rgba(0, 0, 0, 0.62)',
  focusRing: '#7FB8F5',
};

export interface Theme {
  readonly mode: 'light' | 'dark';
  readonly colors: ThemeColors;
  readonly spacing: typeof spacing;
  readonly radius: typeof radius;
  readonly fontSize: typeof fontSize;
  readonly fontWeight: typeof fontWeight;
  readonly touchTarget: number;
}

export const lightTheme: Theme = {
  mode: 'light',
  colors: lightColors,
  spacing,
  radius,
  fontSize,
  fontWeight,
  touchTarget,
};

export const darkTheme: Theme = {
  mode: 'dark',
  colors: darkColors,
  spacing,
  radius,
  fontSize,
  fontWeight,
  touchTarget,
};

/** Maps a verdict onto its colour trio. Always used alongside an icon + label. */
export function verdictColors(
  theme: Theme,
  verdict: 'BUY' | 'MAYBE' | 'SKIP' | 'BLOCKED',
): { main: string; surface: string; text: string } {
  switch (verdict) {
    case 'BUY':
      return {
        main: theme.colors.buy,
        surface: theme.colors.buySurface,
        text: theme.colors.buyText,
      };
    case 'MAYBE':
      return {
        main: theme.colors.maybe,
        surface: theme.colors.maybeSurface,
        text: theme.colors.maybeText,
      };
    case 'SKIP':
      return {
        main: theme.colors.skip,
        surface: theme.colors.skipSurface,
        text: theme.colors.skipText,
      };
    case 'BLOCKED':
    default:
      return {
        main: theme.colors.textSecondary,
        surface: theme.colors.surfaceSunken,
        text: theme.colors.text,
      };
  }
}
