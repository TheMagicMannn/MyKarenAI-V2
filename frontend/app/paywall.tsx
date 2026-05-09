import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, ActivityIndicator, Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/api/client';
import { COLORS } from '../src/constants';
import { getOfferings, purchasePlan, restorePurchases, PurchasesEnv, Offering } from '../src/services/purchases';
import H from '../src/utils/haptics';

type Plan = {
  id: string;
  name: string;
  price: string;
  period: string;
  features: string[];
  color: string;
  icon: string;
  tag?: string;
};

const PLANS: Plan[] = [
  {
    id: 'consumer',
    name: 'Consumer Unlimited',
    price: '$4.99',
    period: '/month',
    color: '#0A84FF',
    icon: 'rocket',
    features: [
      'Unlimited letters (all standard categories)',
      'Flight, Landlord, Product, Work, Other',
      'Download & share letters',
      'Full letter history',
    ],
  },
  {
    id: 'family',
    name: 'Family Plan',
    price: '$9.99',
    period: '/month',
    color: '#BF5AF2',
    icon: 'people',
    tag: 'MOST POPULAR',
    features: [
      'Everything in Consumer',
      'Custody Copilot AI chat',
      'Insurance Denial letters',
      'Banned from Service letters',
      'Document analysis',
      'Priority support',
    ],
  },
];

export default function PaywallScreen() {
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  const [loading, setLoading] = useState<string | null>(null);
  const [offerings, setOfferings] = useState<Offering[]>([]);

  // Load RC offerings (or fallback defaults) on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const o = await getOfferings();
        if (!cancelled) setOfferings(o);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, []);

  async function handleSubscribe(planId: string) {
    if (user?.subscription_tier === planId) {
      Alert.alert('Already Subscribed', `You are already on the ${planId === 'family' ? 'Family' : 'Consumer'} plan!`);
      return;
    }
    H.press();
    setLoading(planId);
    try {
      // Find matching offering (RC has rcPackage, fallback offerings don't)
      const offering = offerings.find((o) => o.plan === planId);
      if (offering) {
        const result = await purchasePlan(offering);
        await refreshUser();
        if (result.success) {
          H.success();
          if (result.via === 'revenuecat') {
            Alert.alert('🎉 Purchase Successful!', 'Welcome aboard! Your subscription is now active.', [
              { text: "Let's Go!", onPress: () => router.back() },
            ]);
          } else {
            // Stripe stub already shows its own alert
            router.back();
          }
        }
      } else {
        // Hard fallback to mock endpoint
        await api.updateSubscription(planId);
        await refreshUser();
        H.success();
        router.back();
      }
    } catch (e: any) {
      H.error();
      Alert.alert('Error', e.message || 'Failed to activate subscription');
    } finally {
      setLoading(null);
    }
  }

  async function handleRestore() {
    H.tap();
    setLoading('restore');
    try {
      const restored = await restorePurchases();
      await refreshUser();
      if (restored) {
        Alert.alert('Restored ✓', 'Your previous purchases have been restored.');
      } else if (PurchasesEnv.rcAvailable) {
        Alert.alert('No Purchases Found', "We couldn't find any prior subscriptions on this Apple ID / Google account.");
      }
    } catch (e: any) {
      Alert.alert('Restore Failed', e.message || 'Could not restore purchases.');
    } finally {
      setLoading(null);
    }
  }

  async function handleAddCredits() {
    setLoading('credits');
    try {
      const res = await api.addCredits();
      await refreshUser();
      Alert.alert('Credits Added!', `You now have ${res.letter_credits} letter credits. Each credit generates 1 letter.`);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to add credits');
    } finally {
      setLoading(null);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity testID="paywall-close-button" onPress={() => router.back()} style={styles.closeBtn}>
          <Ionicons name="close" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Upgrade MyKaren</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.heroSection}>
          <View style={styles.heroIcon}>
            <Ionicons name="shield-checkmark" size={40} color="#7B2FF7" />
          </View>
          <Text style={styles.heroTitle}>Fight Back, Harder</Text>
          <Text style={styles.heroSubtitle}>
            Get unlimited AI-powered complaint letters that cite real laws and get results.
          </Text>
        </View>

        {PLANS.map((plan) => {
          const isCurrentPlan = user?.subscription_tier === plan.id;
          const isLoading = loading === plan.id;
          return (
            <View key={plan.id} style={[styles.planCard, { borderColor: plan.color + '60' }]}>
              {plan.tag && (
                <View style={[styles.planTag, { backgroundColor: plan.color }]}>
                  <Text style={styles.planTagText}>{plan.tag}</Text>
                </View>
              )}
              <View style={styles.planHeader}>
                <View style={[styles.planIcon, { backgroundColor: plan.color + '22' }]}>
                  <Ionicons name={plan.icon as any} size={22} color={plan.color} />
                </View>
                <View style={styles.planHeaderInfo}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  <View style={styles.planPriceRow}>
                    <Text style={[styles.planPrice, { color: plan.color }]}>{plan.price}</Text>
                    <Text style={styles.planPeriod}>{plan.period}</Text>
                  </View>
                </View>
              </View>

              {plan.features.map((f, i) => (
                <View key={i} style={styles.featureRow}>
                  <Ionicons name="checkmark-circle" size={16} color={plan.color} />
                  <Text style={styles.featureText}>{f}</Text>
                </View>
              ))}

              <TouchableOpacity
                testID={`subscribe-${plan.id}-button`}
                style={[
                  styles.subscribeBtn,
                  { backgroundColor: isCurrentPlan ? COLORS.bgTertiary : plan.color },
                ]}
                onPress={() => handleSubscribe(plan.id)}
                disabled={isCurrentPlan || isLoading}
                activeOpacity={0.85}
              >
                {isLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.subscribeBtnText}>
                    {isCurrentPlan ? '✓ Current Plan' : `Get ${plan.name.split(' ')[0]} Plan`}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          );
        })}

        <View style={styles.creditsSection}>
          <Text style={styles.creditsTitle}>Or Buy Letter Credits</Text>
          <Text style={styles.creditsSubtitle}>Pay-as-you-go: 5 credits for $9.99</Text>
          <TouchableOpacity
            testID="buy-credits-button"
            style={styles.creditsBtn}
            onPress={handleAddCredits}
            disabled={loading === 'credits'}
            activeOpacity={0.85}
          >
            {loading === 'credits' ? (
              <ActivityIndicator color={COLORS.primary} size="small" />
            ) : (
              <>
                <Ionicons name="ticket-outline" size={18} color={COLORS.primary} />
                <Text style={styles.creditsBtnText}>Add 5 Letter Credits — $9.99</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          testID="restore-purchases-button"
          style={styles.restoreBtn}
          onPress={handleRestore}
          disabled={loading === 'restore'}
          activeOpacity={0.7}
        >
          {loading === 'restore'
            ? <ActivityIndicator color={COLORS.textSecondary} size="small" />
            : <Text style={styles.restoreText}>Restore Purchases</Text>}
        </TouchableOpacity>

        <Text style={styles.legal}>
          {PurchasesEnv.rcAvailable
            ? 'Subscriptions auto-renew monthly via Apple/Google. Cancel anytime in your device subscription settings.'
            : 'Test mode — payments via App Store / Google Play activate on your iOS / Android dev build.'}
          {'\n'}MyKaren is a self-help tool, not a law firm. Not legal advice.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  closeBtn: { width: 36, height: 36, justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  scroll: { padding: 20, paddingBottom: 40 },
  heroSection: { alignItems: 'center', marginBottom: 28 },
  heroIcon: {
    width: 80, height: 80, borderRadius: 20,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 16,
  },
  heroTitle: { fontSize: 28, fontWeight: '800', color: '#FFFFFF', marginBottom: 8 },
  heroSubtitle: { fontSize: 15, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 22 },
  planCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 16,
    padding: 20, marginBottom: 16, borderWidth: 1.5,
    position: 'relative',
  },
  planTag: {
    position: 'absolute', top: -12, left: 20,
    borderRadius: 8, paddingHorizontal: 12, paddingVertical: 4,
  },
  planTagText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.5 },
  planHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 12, marginTop: 4 },
  planIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  planHeaderInfo: {},
  planName: { fontSize: 17, fontWeight: '700', color: '#FFFFFF', marginBottom: 2 },
  planPriceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  planPrice: { fontSize: 22, fontWeight: '800' },
  planPeriod: { fontSize: 13, color: COLORS.textSecondary },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  featureText: { fontSize: 14, color: '#FFFFFF', flex: 1, lineHeight: 20 },
  subscribeBtn: {
    borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 8,
  },
  subscribeBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  creditsSection: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 16, padding: 20,
    borderWidth: 1, borderColor: COLORS.border, marginBottom: 20,
    alignItems: 'center',
  },
  creditsTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF', marginBottom: 4 },
  creditsSubtitle: { fontSize: 13, color: COLORS.textSecondary, marginBottom: 16 },
  creditsBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 2, borderColor: COLORS.primary, borderRadius: 12,
    paddingHorizontal: 20, paddingVertical: 14, width: '100%', justifyContent: 'center',
  },
  creditsBtnText: { color: COLORS.primary, fontSize: 15, fontWeight: '700' },
  legal: { textAlign: 'center', color: COLORS.textTertiary, fontSize: 11, lineHeight: 17 },
  restoreBtn: { paddingVertical: 12, alignItems: 'center', marginBottom: 6 },
  restoreText: { color: COLORS.textSecondary, fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
});
