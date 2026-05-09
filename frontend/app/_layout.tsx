import { useEffect, useState } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { View, ActivityIndicator, Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { configurePurchases, identifyUser, logOutPurchases, PurchasesEnv } from '../src/services/purchases';

const queryClient = new QueryClient();

// Synchronous initial value: on web read localStorage right away (no Promise needed).
function getInitialOnboardingFlag(): boolean | null {
  if (Platform.OS === 'web') {
    try {
      const v = typeof window !== 'undefined' ? window.localStorage.getItem('onboarding_seen') : null;
      return v === '1';
    } catch {
      return true; // assume seen on any error so we don't get stuck
    }
  }
  return null; // unknown — will be checked async on native
}

function RootLayoutNav() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const initialFlag = getInitialOnboardingFlag();
  const [hasSeenOnboarding, setHasSeenOnboarding] = useState<boolean>(initialFlag ?? true);
  const [onboardingChecked, setOnboardingChecked] = useState<boolean>(initialFlag !== null);

  // Configure RevenueCat once we have a logged-in user (native dev-builds only).
  useEffect(() => {
    if (!isAuthenticated || !user || !PurchasesEnv.rcAvailable) return;
    (async () => {
      try {
        await configurePurchases(user.id);
        await identifyUser(user.id);
      } catch (e) {
        console.warn('[Layout] Purchases configure failed', e);
      }
    })();
  }, [isAuthenticated, user?.id]);

  // Reset RC identity on logout
  useEffect(() => {
    if (!isAuthenticated) {
      logOutPurchases().catch(() => {});
    }
  }, [isAuthenticated]);

  // On native, check SecureStore async (web is already resolved synchronously).
  useEffect(() => {
    if (onboardingChecked) return;
    let cancelled = false;
    (async () => {
      try {
        const v = await Promise.race([
          SecureStore.getItemAsync('onboarding_seen'),
          new Promise<string | null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (cancelled) return;
        setHasSeenOnboarding(v === '1');
      } catch {
        if (!cancelled) setHasSeenOnboarding(true);
      } finally {
        if (!cancelled) setOnboardingChecked(true);
      }
    })();
    return () => { cancelled = true; };
  }, [onboardingChecked]);

  useEffect(() => {
    if (isLoading || !onboardingChecked) return;
    const inAuthGroup = segments[0] === '(auth)';
    const inOnboarding = segments[0] === 'onboarding';

    if (!isAuthenticated && !hasSeenOnboarding && !inOnboarding) {
      router.replace('/onboarding');
      return;
    }
    if (!isAuthenticated && hasSeenOnboarding && !inAuthGroup && !inOnboarding) {
      router.replace('/(auth)/login');
    } else if (isAuthenticated && (inAuthGroup || inOnboarding)) {
      router.replace('/(tabs)');
    }
  }, [isAuthenticated, isLoading, segments, hasSeenOnboarding, onboardingChecked]);

  if (isLoading || !onboardingChecked) {
    return (
      <View style={{ flex: 1, backgroundColor: '#1A1A2E', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#7B2FF7" />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="account" options={{ presentation: 'card' }} />
      <Stack.Screen name="interview/[category]" options={{ presentation: 'card' }} />
      <Stack.Screen name="letter/[id]" options={{ presentation: 'card' }} />
      <Stack.Screen name="custody" options={{ presentation: 'card' }} />
      <Stack.Screen name="scanner" options={{ presentation: 'card' }} />
      <Stack.Screen name="vault-upload" options={{ presentation: 'card' }} />
      <Stack.Screen name="paywall" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <StatusBar style="light" />
        <RootLayoutNav />
      </AuthProvider>
    </QueryClientProvider>
  );
}
