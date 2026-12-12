import { ClerkProvider, useAuth } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, router, Stack, ThemeProvider } from 'expo-router';
import { X } from 'lucide-react-native';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';

import { AnalyticsRoot } from '@/analytics/AnalyticsRoot';
import { ApiProvider } from '@/api/provider';
import { startBilling } from '@/billing';
import { UpdateBanner } from '@/updates/UpdateBanner';
import { clerkPublishableKey } from '@/config';
import { colors, fonts } from '@/theme';
import { IconButton } from '@/ui';
import { useAppFonts } from '@/theme/useAppFonts';

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.background,
    card: colors.background,
    text: colors.text,
    border: colors.line,
  },
};

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient());
  // tokenCache keeps the Clerk session in the device's secure storage (Keychain / Keystore).
  return (
    <ClerkProvider publishableKey={clerkPublishableKey()} tokenCache={tokenCache}>
      <QueryClientProvider client={queryClient}>
        <ApiProvider>
          <ThemeProvider value={navigationTheme}>
            <Screens />
            <UpdateBanner />
          </ThemeProvider>
        </ApiProvider>
      </QueryClientProvider>
      <StatusBar style="light" />
    </ClerkProvider>
  );
}

// Signed out, the sign-in screen is the only route; signed in, it's unreachable.
function Screens() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const fontsReady = useAppFonts();
  // Purchases belong to the account: RevenueCat's user is the Clerk user (ADR-0016). Sign-out
  // disconnects it (Account screen).
  useEffect(() => {
    if (userId) {
      startBilling(userId).catch((error: unknown) => console.warn("couldn't start billing", error));
    }
  }, [userId]);
  if (!isLoaded || !fontsReady) {
    return null; // the splash screen stays up until the session and fonts are ready
  }
  return (
    <>
      <AnalyticsRoot userId={isSignedIn ? (userId ?? null) : null} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          headerTitleStyle: { fontFamily: fonts.display, fontSize: 18 },
          headerTitleAlign: 'center',
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Protected guard={!!isSignedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="new"
            options={{
              headerTitle: 'New take',
              presentation: 'fullScreenModal',
              // A full-screen modal has no back button of its own.
              headerLeft: () => (
                <IconButton label="Close" onPress={() => router.back()}>
                  <X color={colors.text} size={22} />
                </IconButton>
              ),
            }}
          />
          <Stack.Screen name="jobs/[id]" options={{ headerTitle: '' }} />
          <Stack.Screen name="acknowledgements" options={{ headerTitle: 'Acknowledgements' }} />
          <Stack.Screen name="sample" options={{ headerTitle: 'Sample' }} />
          <Stack.Screen
            name="pro"
            options={{
              headerTitle: '',
              presentation: 'modal',
              headerLeft: () => (
                <IconButton label="Close" onPress={() => router.back()}>
                  <X color={colors.text} size={22} />
                </IconButton>
              ),
            }}
          />
          <Stack.Screen
            name="welcome"
            options={{ headerShown: false, presentation: 'fullScreenModal' }}
          />
        </Stack.Protected>
        <Stack.Protected guard={!isSignedIn}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
