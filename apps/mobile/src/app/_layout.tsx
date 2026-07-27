/**
 * Root layout.
 *
 * Order matters: i18n initialises before first render, stores hydrate in
 * parallel, and the splash screen is held until both are ready so the user never
 * sees defaults flash into their real settings.
 */

import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import 'intl-pluralrules';

import { useTranslation } from 'react-i18next';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { initI18n } from '@/i18n';
import { useSettingsStore } from '@/state/settings-store';
import { useTripStore } from '@/state/trip-store';

// Initialise i18next before any component renders a translated string.
initI18n();

void SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // In-store connectivity is unreliable: retry twice, then surface the
      // failure so the user can fall back to manual entry rather than watching
      // a spinner.
      retry: 2,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
    },
  },
});

export default function RootLayout(): React.JSX.Element {
  const [ready, setReady] = useState(false);
  const hydrateSettings = useSettingsStore((state) => state.hydrate);
  const hydrateTrips = useTripStore((state) => state.hydrate);

  useEffect(() => {
    async function bootstrap(): Promise<void> {
      await Promise.all([hydrateSettings(), hydrateTrips()]);
      setReady(true);
      await SplashScreen.hideAsync();
    }
    void bootstrap();
  }, [hydrateSettings, hydrateTrips]);

  if (!ready) return <></>;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemedNavigator />
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function ThemedNavigator(): React.JSX.Element {
  const { theme } = useTheme();
  const { t } = useTranslation();

  return (
    <>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.surface },
          headerTintColor: theme.colors.text,
          headerTitleStyle: { fontWeight: theme.fontWeight.semibold },
          contentStyle: { backgroundColor: theme.colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="scan/barcode"
          options={{ presentation: 'modal', title: t('barcode.title') }}
        />
        <Stack.Screen
          name="scan/photo"
          options={{ presentation: 'modal', title: t('photo.title') }}
        />
        <Stack.Screen
          name="scan/manual"
          options={{ presentation: 'modal', title: t('manualEntry.title') }}
        />
        <Stack.Screen
          name="scan/confirm"
          options={{ presentation: 'modal', title: t('photo.confirmTitle') }}
        />
        <Stack.Screen name="result/[itemId]" options={{ title: t('result.title') }} />
        <Stack.Screen
          name="offers/[itemId]"
          options={{ presentation: 'modal', title: t('offers.title') }}
        />
        <Stack.Screen
          name="trip/edit"
          options={{ presentation: 'modal', title: t('trip.title') }}
        />
        <Stack.Screen name="demo" options={{ presentation: 'modal', title: t('demo.title') }} />
        <Stack.Screen name="+not-found" options={{ title: t('errors.notFound') }} />
      </Stack>
    </>
  );
}
