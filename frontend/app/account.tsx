import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, Alert, ActivityIndicator, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/api/client';
import { COLORS } from '../src/constants';

const INFO_FIELDS = [
  { key: 'full_name', label: 'Full Name', placeholder: 'Your full legal name', icon: 'person-outline' },
  { key: 'phone', label: 'Phone Number', placeholder: '+1 555 0123 / +44 7700 900123', icon: 'call-outline', keyboardType: 'phone-pad' as const },
  { key: 'address_line_1', label: 'Address Line 1', placeholder: '123 Main Street', icon: 'location-outline' },
  { key: 'address_line_2', label: 'Address Line 2', placeholder: 'Apt / Suite / Floor (optional)', icon: 'location-outline' },
  { key: 'city', label: 'City / Town', placeholder: 'e.g. London / New York', icon: 'business-outline' },
  { key: 'state', label: 'State / County / Province', placeholder: 'e.g. California / Kent', icon: 'map-outline' },
  { key: 'postcode', label: 'Postcode / ZIP', placeholder: 'e.g. SW1A 1AA / 10001', icon: 'pin-outline' },
  { key: 'country', label: 'Country', placeholder: 'e.g. United Kingdom / United States', icon: 'globe-outline' },
];

export default function AccountScreen() {
  const { user, refreshUser } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const [formData, setFormData] = useState<Record<string, string>>({});
  const [hasChanges, setHasChanges] = useState(false);

  const { data: profile, isLoading: profileLoading } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
    staleTime: 5 * 60 * 1000,
  });

  // Populate form from profile
  useEffect(() => {
    if (profile) {
      const info = profile.personal_info || {};
      setFormData({
        full_name: profile.full_name || '',
        ...info,
      });
    }
  }, [profile]);

  const updateMutation = useMutation({
    mutationFn: (data: Record<string, string>) => api.updateProfile(data),
    onSuccess: async () => {
      await refreshUser();
      qc.invalidateQueries({ queryKey: ['profile'] });
      setHasChanges(false);
      Alert.alert('Saved ✓', 'Your profile has been updated. Letters will now include your sender details automatically.');
    },
    onError: (e: any) => Alert.alert('Error', e.message || 'Failed to save'),
  });

  function updateField(key: string, value: string) {
    setFormData((prev) => ({ ...prev, [key]: value }));
    setHasChanges(true);
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity testID="account-back-button" onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <View style={styles.logoIcon}>
            <Ionicons name="person" size={16} color={COLORS.primary} />
          </View>
          <Text style={styles.headerTitle}>Personal Details</Text>
        </View>
        <View style={{ width: 36 }} />
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

          {/* Profile Card */}
          <View style={styles.profileCard}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {formData.full_name?.[0]?.toUpperCase() || user?.email?.[0]?.toUpperCase() || 'U'}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.profileName} numberOfLines={1}>{formData.full_name || user?.email?.split('@')[0] || 'MyKaren User'}</Text>
              <Text style={styles.profileEmail} numberOfLines={1}>{user?.email}</Text>
            </View>
          </View>

          {/* Personal Info hint */}
          <View style={styles.infoBanner}>
            <Ionicons name="information-circle-outline" size={15} color={COLORS.primary} />
            <Text style={styles.infoBannerText}>
              Your details below are automatically used as the sender address in every letter MyKaren generates.
            </Text>
          </View>

          {/* Personal Info Form */}
          <Text style={styles.sectionHeader}>PERSONAL INFORMATION</Text>
          <View style={styles.formCard}>
            {profileLoading ? (
              <View style={styles.loadingRow}><ActivityIndicator color={COLORS.primary} /></View>
            ) : (
              INFO_FIELDS.map((field) => (
                <View key={field.key} style={styles.fieldRow}>
                  <View style={styles.fieldIcon}>
                    <Ionicons name={field.icon as any} size={16} color={COLORS.textSecondary} />
                  </View>
                  <View style={styles.fieldContent}>
                    <Text style={styles.fieldLabel}>{field.label}</Text>
                    <TextInput
                      testID={`account-field-${field.key}`}
                      style={styles.fieldInput}
                      placeholder={field.placeholder}
                      placeholderTextColor={COLORS.textTertiary}
                      value={formData[field.key] || ''}
                      onChangeText={(v) => updateField(field.key, v)}
                      keyboardType={field.keyboardType}
                      autoCapitalize={field.key === 'full_name' ? 'words' : 'none'}
                    />
                  </View>
                </View>
              ))
            )}
          </View>

          {hasChanges && (
            <TouchableOpacity
              testID="save-profile-button"
              style={[styles.saveBtn, updateMutation.isPending && styles.btnDisabled]}
              onPress={() => updateMutation.mutate(formData)}
              disabled={updateMutation.isPending}
              activeOpacity={0.85}
            >
              {updateMutation.isPending
                ? <ActivityIndicator color="#fff" />
                : <>
                  <Ionicons name="checkmark-circle" size={18} color="#fff" />
                  <Text style={styles.saveBtnText}>Save Changes</Text>
                </>
              }
            </TouchableOpacity>
          )}

          <Text style={styles.disclaimer}>
            Your data is encrypted and only used to populate the sender block of your letters.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: 'rgba(123,47,247,0.15)', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  scroll: { padding: 20, paddingBottom: 40 },
  profileCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    backgroundColor: COLORS.bgSecondary, borderRadius: 16, padding: 18, marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
  },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: COLORS.primary + '33', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  avatarText: { fontSize: 20, fontWeight: '700', color: COLORS.primary },
  profileName: { fontSize: 16, fontWeight: '700', color: '#FFFFFF', marginBottom: 2 },
  profileEmail: { fontSize: 12, color: COLORS.textSecondary },
  infoBanner: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: 'rgba(123,47,247,0.08)', borderRadius: 10, padding: 12, marginBottom: 20,
    borderWidth: 1, borderColor: 'rgba(123,47,247,0.2)',
  },
  infoBannerText: { flex: 1, fontSize: 12, color: COLORS.textSecondary, lineHeight: 18 },
  sectionHeader: { fontSize: 11, fontWeight: '700', color: COLORS.textTertiary, letterSpacing: 1, marginBottom: 8, marginTop: 4 },
  formCard: { backgroundColor: COLORS.bgSecondary, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, marginBottom: 12, overflow: 'hidden' },
  loadingRow: { padding: 24, alignItems: 'center' },
  fieldRow: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  fieldIcon: { paddingTop: 14, marginRight: 10 },
  fieldContent: { flex: 1 },
  fieldLabel: { fontSize: 11, color: COLORS.textTertiary, fontWeight: '600', marginBottom: 3 },
  fieldInput: { color: '#FFFFFF', fontSize: 14, paddingVertical: 6 },
  saveBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 14, marginBottom: 16,
  },
  btnDisabled: { opacity: 0.6 },
  saveBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  disclaimer: { textAlign: 'center', color: COLORS.textTertiary, fontSize: 11, lineHeight: 16, marginTop: 12 },
});
