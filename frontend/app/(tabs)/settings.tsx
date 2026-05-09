import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { api } from '../../src/api/client';
import { COLORS } from '../../src/constants';
import H from '../../src/utils/haptics';

export default function SettingsScreen() {
  const { user, logout, refreshUser } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  const tierLabel = user?.subscription_tier === 'family'
    ? 'Family Plan ($9.99/mo)'
    : user?.subscription_tier === 'consumer'
    ? 'Consumer Plan ($4.99/mo)'
    : 'Free Plan';

  async function handleLogout() {
    H.warning();
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out', style: 'destructive', onPress: async () => {
          await logout();
        }
      },
    ]);
  }

  async function handleDeleteAccount() {
    H.warning();
    Alert.alert(
      '⚠️ Delete Your Account?',
      'This permanently deletes your profile, letters, vault documents, folders, and chat history. This action CANNOT be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Final Confirmation',
              'Tap "DELETE FOREVER" below to permanently erase your account and all data.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'DELETE FOREVER',
                  style: 'destructive',
                  onPress: async () => {
                    setLoading(true);
                    try {
                      const result = await api.deleteAccount();
                      H.success();
                      const total = Object.values(result.deleted || {}).reduce((a, b) => a + b, 0);
                      Alert.alert(
                        'Account Deleted',
                        `${total} record${total !== 1 ? 's' : ''} permanently removed. We're sorry to see you go.`,
                        [{ text: 'OK', onPress: async () => { await logout(); } }]
                      );
                    } catch (e: any) {
                      H.error();
                      Alert.alert('Error', e.message || 'Could not delete account.');
                    } finally {
                      setLoading(false);
                    }
                  }
                }
              ]
            );
          }
        },
      ]
    );
  }

  async function handleAddCredits() {
    setLoading(true);
    try {
      const res = await api.addCredits();
      await refreshUser();
      Alert.alert('Credits Added!', `You now have ${res.letter_credits} letter credits.`);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to add credits');
    } finally {
      setLoading(false);
    }
  }

  function SettingsRow({
    icon, label, subtitle, onPress, color, testId
  }: {
    icon: string; label: string; subtitle?: string;
    onPress: () => void; color?: string; testId: string;
  }) {
    return (
      <TouchableOpacity testID={testId} style={styles.row} onPress={onPress} activeOpacity={0.75}>
        <View style={[styles.rowIcon, { backgroundColor: (color || COLORS.primary) + '22' }]}>
          <Ionicons name={icon as any} size={20} color={color || COLORS.primary} />
        </View>
        <View style={styles.rowContent}>
          <Text style={styles.rowLabel}>{label}</Text>
          {subtitle && <Text style={styles.rowSubtitle}>{subtitle}</Text>}
        </View>
        <Ionicons name="chevron-forward" size={16} color={COLORS.textTertiary} />
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <View style={styles.logoIcon}>
          <Ionicons name="settings" size={18} color={COLORS.primary} />
        </View>
        <Text style={styles.headerTitle}>Settings</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {user?.full_name ? user.full_name[0].toUpperCase() : user?.email?.[0]?.toUpperCase() || 'U'}
            </Text>
          </View>
          <View>
            <Text style={styles.profileName}>{user?.full_name || 'MyKaren User'}</Text>
            <Text style={styles.profileEmail}>{user?.email}</Text>
            <View style={styles.tierBadge}>
              <Ionicons name="star" size={11} color={COLORS.primary} />
              <Text testID="settings-tier-label" style={styles.tierText}>{tierLabel}</Text>
            </View>
          </View>
        </View>

        <View style={styles.creditsCard}>
          <Ionicons name="ticket-outline" size={20} color="#FFD60A" />
          <Text style={styles.creditsText}>
            {user?.letter_credits ?? 0} letter credit{user?.letter_credits !== 1 ? 's' : ''} remaining
          </Text>
          <TouchableOpacity
            testID="add-credits-button"
            style={styles.addCreditsBtn}
            onPress={handleAddCredits}
            disabled={loading}
          >
            {loading ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.addCreditsText}>+ Add Credits</Text>}
          </TouchableOpacity>
        </View>

        <Text style={styles.sectionHeader}>ACCOUNT & PROFILE</Text>
        <View style={styles.section}>
          <SettingsRow
            testId="account-personal-details-button"
            icon="person-circle-outline"
            label="Personal Details"
            subtitle="Auto-fills the sender block of every letter"
            onPress={() => router.push('/account')}
          />
          <SettingsRow
            testId="my-vault-shortcut-button"
            icon="folder-outline"
            label="My Vault"
            subtitle="Saved documents you can reuse in any letter"
            onPress={() => router.push('/(tabs)/vault')}
          />
        </View>

        <Text style={styles.sectionHeader}>SUBSCRIPTION</Text>
        <View style={styles.section}>
          <SettingsRow
            testId="upgrade-plan-button"
            icon="rocket-outline"
            label="Upgrade / Manage Plan"
            subtitle="Unlock unlimited letters & features"
            onPress={() => router.push('/paywall')}
          />
        </View>

        <Text style={styles.sectionHeader}>SUPPORT</Text>
        <View style={styles.section}>
          <SettingsRow
            testId="privacy-policy-button"
            icon="shield-outline"
            label="Privacy Policy"
            onPress={() => Alert.alert('Privacy Policy', 'MyKaren collects only the minimum data required to generate letters. We never share your personal data with third parties. All AI-generated content is processed via OpenAI. Data is encrypted in transit and at rest.')}
          />
          <SettingsRow
            testId="terms-button"
            icon="document-text-outline"
            label="Terms of Service"
            onPress={() => Alert.alert('Terms of Service', 'MyKaren is a self-help tool for generating complaint letters. It is not a law firm and does not provide legal advice. By using this app you agree to these terms.')}
          />
          <SettingsRow
            testId="about-button"
            icon="information-circle-outline"
            label="About MyKaren"
            subtitle="Version 1.0.0"
            onPress={() => Alert.alert('About', 'MyKaren helps consumers fight back using AI-generated complaint letters. Built with care for everyday people dealing with airlines, landlords, employers, and more.')}
          />
        </View>

        <Text style={styles.sectionHeader}>ACCOUNT</Text>
        <View style={styles.section}>
          <SettingsRow
            testId="logout-button"
            icon="log-out-outline"
            label="Sign Out"
            onPress={handleLogout}
            color={COLORS.error}
          />
        </View>

        <Text style={[styles.sectionHeader, { color: COLORS.error }]}>DANGER ZONE</Text>
        <View style={[styles.section, { borderColor: 'rgba(255,69,58,0.3)', borderWidth: 1 }]}>
          <SettingsRow
            testId="delete-account-button"
            icon="trash-outline"
            label="Delete My Account"
            subtitle="Permanently delete your account and all data"
            onPress={handleDeleteAccount}
            color={COLORS.error}
          />
        </View>

        <Text style={styles.disclaimer}>
          MyKaren is a self-help tool, not a law firm. Nothing in this app constitutes legal advice. Always consult a qualified lawyer for your specific situation.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  logoIcon: {
    width: 34, height: 34, borderRadius: 9,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center', marginRight: 10,
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  scroll: { padding: 20, paddingBottom: 40 },
  profileCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: COLORS.bgSecondary, borderRadius: 16,
    padding: 20, marginBottom: 16,
    borderWidth: 1, borderColor: COLORS.border, gap: 14,
  },
  avatar: {
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: COLORS.primary + '33',
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { fontSize: 22, fontWeight: '700', color: COLORS.primary },
  profileName: { fontSize: 17, fontWeight: '700', color: '#FFFFFF', marginBottom: 2 },
  profileEmail: { fontSize: 13, color: COLORS.textSecondary, marginBottom: 6 },
  tierBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tierText: { fontSize: 12, color: COLORS.primary, fontWeight: '600' },
  creditsCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(255,214,10,0.08)', borderRadius: 14,
    padding: 16, marginBottom: 24, gap: 10,
    borderWidth: 1, borderColor: 'rgba(255,214,10,0.2)',
  },
  creditsText: { flex: 1, fontSize: 14, color: '#FFFFFF', fontWeight: '500' },
  addCreditsBtn: {
    backgroundColor: COLORS.primary, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 8,
  },
  addCreditsText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  sectionHeader: {
    fontSize: 11, fontWeight: '700', color: COLORS.textTertiary,
    letterSpacing: 1, marginBottom: 8, marginTop: 4,
  },
  section: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 14,
    borderWidth: 1, borderColor: COLORS.border, marginBottom: 20, overflow: 'hidden',
  },
  row: {
    flexDirection: 'row', alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  rowIcon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  rowContent: { flex: 1 },
  rowLabel: { fontSize: 15, fontWeight: '600', color: '#FFFFFF' },
  rowSubtitle: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  disclaimer: { textAlign: 'center', color: COLORS.textTertiary, fontSize: 11, lineHeight: 16 },
});
