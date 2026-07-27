/**
 * Theme context.
 *
 * Resolves the active theme from the user's stored preference and the OS colour
 * scheme, and exposes the OS font scale so components can honour Dynamic Type
 * without each of them calling into the accessibility API.
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme, useWindowDimensions, PixelRatio } from 'react-native';
import { type Theme, darkTheme, lightTheme } from './tokens';
import { useSettingsStore } from '@/state/settings-store';

interface ThemeContextValue {
  readonly theme: Theme;
  /**
   * OS font scale, clamped to [1, 1.6]. Clamped at the top because the verdict
   * hero and the exemption meter stop being readable past that point; the user
   * can still zoom the OS beyond it for the rest of the system.
   */
  readonly fontScale: number;
  /** Scales a token font size by the OS setting. */
  readonly scaleFont: (size: number) => number;
  readonly isCompact: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const systemScheme = useColorScheme();
  const preference = useSettingsStore((state) => state.settings.themePreference);
  const { width } = useWindowDimensions();

  const value = useMemo<ThemeContextValue>(() => {
    const resolved = preference === 'system' ? (systemScheme ?? 'light') : preference;
    const theme = resolved === 'dark' ? darkTheme : lightTheme;
    const rawScale = PixelRatio.getFontScale();
    const fontScale = Math.min(1.6, Math.max(1, rawScale));

    return {
      theme,
      fontScale,
      scaleFont: (size: number) => Math.round(size * fontScale),
      // Small phones need tighter layout; 360dp is roughly an iPhone SE.
      isCompact: width < 360,
    };
  }, [preference, systemScheme, width]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used inside a ThemeProvider');
  }
  return context;
}

/** Convenience accessor for the colour palette alone. */
export function useColors() {
  return useTheme().theme.colors;
}
