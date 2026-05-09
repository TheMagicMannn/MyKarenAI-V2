import { useEffect, useState } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { View, ActivityIndicator } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

const queryClient = new QueryClient();

function RootLayoutNav() {
  const { isAuthenticated, isLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [hasSeenOnboarding, setHasSeenOnboarding] = useState(true);

  // Check onboarding flag on mount
  useEffect(() => {
    (async () => {
      try {
        const v = await SecureStore.getItemAsync('onboarding_seen');
        setHasSeenOnboarding(v === '1');
      } catch {
        setHasSeenOnboarding(true);
      } finally {
        setOnboardingChecked(true);
      }
    })();
  }, []);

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
