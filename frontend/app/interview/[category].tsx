import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Alert,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { api } from '../../src/api/client';
import { useScannerStore } from '../../src/store/scannerStore';
import {
  COLORS, CATEGORY_COLORS, CATEGORY_LABELS, CATEGORY_ICONS,
  INTERVIEW_QUESTIONS, PREMIUM_CATEGORIES,
} from '../../src/constants';

export default function InterviewScreen() {
  const { category } = useLocalSearchParams<{ category: string }>();
  const router = useRouter();
  const { user, refreshUser } = useAuth();

  const questions = INTERVIEW_QUESTIONS[category || 'other'] || INTERVIEW_QUESTIONS.other;
  const catColor = CATEGORY_COLORS[category || 'other'] || COLORS.primary;
  const catLabel = CATEGORY_LABELS[category || 'other'] || 'Complaint';
  const catIcon = CATEGORY_ICONS[category || 'other'] || 'help-circle';

  const [formData, setFormData] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [docAttached, setDocAttached] = useState(false);

  const scanResult = useScannerStore((s) => s.result);
  const clearScanResult = useScannerStore((s) => s.clearScanResult);

  // Attach scan result when user returns from scanner
  useEffect(() => {
    if (scanResult) {
      const context = [
        scanResult.summary ? `Document Summary: ${scanResult.summary}` : '',
        scanResult.key_clauses?.length
          ? `Key Clauses:\n${scanResult.key_clauses.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
          : '',
        scanResult.parties?.length ? `Parties: ${scanResult.parties.join(', ')}` : '',
        scanResult.important_dates?.length ? `Important Dates: ${scanResult.important_dates.join(', ')}` : '',
        scanResult.financial_figures?.length ? `Financial Terms: ${scanResult.financial_figures.join(', ')}` : '',
        scanResult.extracted_text ? `\nFull Document Text:\n${scanResult.extracted_text.slice(0, 4000)}` : '',
      ].filter(Boolean).join('\n\n');

      setFormData((prev) => ({ ...prev, document_context: context }));
      setDocAttached(true);
      clearScanResult();
    }
  }, [scanResult]);

  function updateField(key: string, value: string) {
    setFormData((prev) => ({ ...prev, [key]: value }));
  }

  function removeDocument() {
    setFormData((prev) => { const next = { ...prev }; delete next.document_context; return next; });
    setDocAttached(false);
  }

  async function handleSubmit() {
    const required = questions.slice(0, 2).map((q) => q.key);
    for (const key of required) {
      if (!formData[key]?.trim()) {
        Alert.alert('Missing Information', `Please fill in "${questions.find((q) => q.key === key)?.label}".`);
        return;
      }
    }

    // Check subscription for premium categories
    if (PREMIUM_CATEGORIES.has(category || '') && user?.subscription_tier === 'free' && (user?.letter_credits ?? 0) <= 0) {
      router.push('/paywall');
      return;
    }

    setLoading(true);
    try {
      const result = await api.generateLetter(category || 'other', formData);
      await refreshUser();
      router.replace(`/letter/${result.id}`);
    } catch (e: any) {
      if (e.status === 402) {
        router.push('/paywall');
        return;
      }
      Alert.alert('Generation Failed', e.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.kav}>
        <View style={styles.header}>
          <TouchableOpacity testID="interview-back-button" onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={[styles.categoryBadge, { backgroundColor: catColor + '22' }]}>
            <Ionicons name={catIcon as any} size={16} color={catColor} />
            <Text style={[styles.categoryLabel, { color: catColor }]}>{catLabel}</Text>
          </View>
          <TouchableOpacity
            testID="scan-document-button"
            style={styles.scanBtn}
            onPress={() => router.push(`/scanner?category=${category || 'other'}`)}
            activeOpacity={0.8}
          >
            <Ionicons name="scan" size={16} color={COLORS.primary} />
            <Text style={styles.scanBtnText}>Scan</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Text style={styles.title}>Tell us what happened</Text>
          <Text style={styles.subtitle}>Fill in as much detail as possible for the strongest letter.</Text>

          {docAttached && (
            <View testID="document-attached-banner" style={styles.docBanner}>
              <Ionicons name="document-attach" size={18} color={COLORS.success} />
              <View style={styles.docBannerContent}>
                <Text style={styles.docBannerTitle}>Document Attached ✓</Text>
                <Text style={styles.docBannerSub}>Your document's key clauses will strengthen the letter</Text>
              </View>
              <TouchableOpacity testID="remove-document-button" onPress={removeDocument}>
                <Ionicons name="close-circle" size={20} color={COLORS.textTertiary} />
              </TouchableOpacity>
            </View>
          )}

          {questions.map((q, idx) => (
            <View key={q.key} style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                {idx < 2 ? (
                  <Text style={styles.required}>* </Text>
                ) : null}
                {q.label}
              </Text>
              <TextInput
                testID={`interview-field-${q.key}`}
                style={[styles.input, q.multiline && styles.inputMultiline]}
                placeholder={q.placeholder}
                placeholderTextColor={COLORS.textTertiary}
                value={formData[q.key] || ''}
                onChangeText={(v) => updateField(q.key, v)}
                multiline={q.multiline}
                numberOfLines={q.multiline ? 4 : 1}
                textAlignVertical={q.multiline ? 'top' : 'center'}
              />
            </View>
          ))}

          {!docAttached && (
            <TouchableOpacity
              testID="scan-document-cta"
              style={styles.scanCta}
              onPress={() => router.push(`/scanner?category=${category || 'other'}`)}
              activeOpacity={0.8}
            >
              <Ionicons name="scan" size={18} color={COLORS.primary} />
              <View style={styles.scanCtaContent}>
                <Text style={styles.scanCtaTitle}>Have a relevant document?</Text>
                <Text style={styles.scanCtaSub}>Scan a lease, custody order, or policy to cite specific clauses</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
            </TouchableOpacity>
          )}

          <View style={styles.infoBox}>
            <Ionicons name="information-circle-outline" size={16} color={COLORS.textSecondary} />
            <Text style={styles.infoText}>
              Your letter will cite relevant laws and regulations automatically. Generation takes ~10 seconds.
            </Text>
          </View>

          <TouchableOpacity
            testID="generate-letter-button"
            style={[styles.submitBtn, { backgroundColor: catColor }, loading && styles.btnDisabled]}
            onPress={handleSubmit}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color="#fff" size="small" />
                <Text style={styles.submitText}>Generating your letter...</Text>
              </View>
            ) : (
              <View style={styles.loadingRow}>
                <Ionicons name="create-outline" size={20} color="#fff" />
                <Text style={styles.submitText}>Generate My Letter</Text>
              </View>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  kav: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  backBtn: { width: 36, height: 36, justifyContent: 'center' },
  categoryBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20,
  },
  categoryLabel: { fontSize: 13, fontWeight: '700' },
  scanBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1.5, borderColor: COLORS.primary, borderRadius: 10,
    paddingHorizontal: 10, paddingVertical: 6,
  },
  scanBtnText: { fontSize: 12, color: COLORS.primary, fontWeight: '700' },
  scroll: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '700', color: '#FFFFFF', marginBottom: 6 },
  subtitle: { fontSize: 14, color: COLORS.textSecondary, lineHeight: 20, marginBottom: 16 },
  docBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: 'rgba(50,215,75,0.08)', borderRadius: 12, padding: 14, marginBottom: 16,
    borderWidth: 1, borderColor: 'rgba(50,215,75,0.3)',
  },
  docBannerContent: { flex: 1 },
  docBannerTitle: { fontSize: 14, fontWeight: '700', color: COLORS.success },
  docBannerSub: { fontSize: 12, color: COLORS.textSecondary, marginTop: 1 },
  inputGroup: { marginBottom: 18 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary, marginBottom: 7 },
  required: { color: COLORS.error },
  input: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12,
    borderWidth: 1, borderColor: COLORS.border,
    padding: 14, color: '#FFFFFF', fontSize: 15,
  },
  inputMultiline: { height: 110, textAlignVertical: 'top', paddingTop: 14 },
  scanCta: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: 'rgba(123,47,247,0.08)', borderRadius: 12, padding: 14, marginBottom: 16,
    borderWidth: 1, borderColor: 'rgba(123,47,247,0.25)',
  },
  scanCtaContent: { flex: 1 },
  scanCtaTitle: { fontSize: 14, fontWeight: '600', color: '#FFFFFF' },
  scanCtaSub: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  infoBox: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-start',
    backgroundColor: COLORS.bgTertiary, borderRadius: 12, padding: 14, marginBottom: 24,
  },
  infoText: { flex: 1, fontSize: 13, color: COLORS.textSecondary, lineHeight: 18 },
  submitBtn: {
    borderRadius: 14, paddingVertical: 18, alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  btnDisabled: { opacity: 0.7 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  submitText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
});
