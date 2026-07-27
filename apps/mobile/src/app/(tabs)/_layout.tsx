/**
 * Tab navigator: Scan, Trip, History, Settings.
 *
 * Tab icons are text glyphs with explicit accessibility labels rather than an
 * icon font, keeping the bundle small and guaranteeing every icon has a text
 * alternative.
 */

import { Tabs } from 'expo-router';
import { Text, type ColorValue } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeProvider';

const GLYPHS = {
  scan: '⊡',
  trip: '⊞',
  history: '≡',
  settings: '⚙',
} as const;

export default function TabsLayout(): React.JSX.Element {
  const { theme, scaleFont } = useTheme();
  const { t } = useTranslation();

  function icon(key: keyof typeof GLYPHS) {
    return ({ color }: { color: ColorValue }) => (
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={{ color, fontSize: scaleFont(22) }}
      >
        {GLYPHS[key]}
      </Text>
    );
  }

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textTertiary,
        tabBarStyle: {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          // Comfortable one-handed reach and a 48dp-plus target per tab.
          height: 64 + (scaleFont(11) - 11) * 2,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: scaleFont(11),
          fontWeight: theme.fontWeight.medium,
        },
        headerStyle: { backgroundColor: theme.colors.surface },
        headerTintColor: theme.colors.text,
        headerTitleStyle: { fontWeight: theme.fontWeight.semibold },
        sceneStyle: { backgroundColor: theme.colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.scan'),
          tabBarIcon: icon('scan'),
          tabBarAccessibilityLabel: t('tabs.scan'),
          headerShown: false,
        }}
      />
      <Tabs.Screen
        name="trip"
        options={{
          title: t('tabs.trip'),
          tabBarIcon: icon('trip'),
          tabBarAccessibilityLabel: t('tabs.trip'),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: t('tabs.history'),
          tabBarIcon: icon('history'),
          tabBarAccessibilityLabel: t('tabs.history'),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t('tabs.settings'),
          tabBarIcon: icon('settings'),
          tabBarAccessibilityLabel: t('tabs.settings'),
        }}
      />
    </Tabs>
  );
}
