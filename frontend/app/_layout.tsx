import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { View, ActivityIndicator } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configurePurchases, identifyUser, logOutPurchases, PurchasesEnv } from '../src/services/purchases';

const queryClient = new QueryClient();

function RootLayoutNav() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  // Configure RevenueCat once we have a logged-in user (native dev-builds only — no-op in Expo Go).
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

  useEffect(() => {
    if (!isAuthenticated) logOutPurchases().catch(() => {});
  }, [isAuthenticated]);

  // Auth-aware routing (no onboarding redirect — straight to login or app).
  useEffect(() => {
    if (isLoading) return;
    const inAuthGroup = segments[0] === '(auth)';
    if (!isAuthenticated && !inAuthGroup) {
      router.replace('/(auth)/login');
    } else if (isAuthenticated && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [isAuthenticated, isLoading, segments]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: '#1A1A2E', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#7B2FF7" />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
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
