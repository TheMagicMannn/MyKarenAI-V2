import React, { useState, useEffect, useMemo } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Alert,
  Modal, FlatList,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { api } from '../../src/api/client';
import { useScannerStore } from '../../src/store/scannerStore';
import {
  COLORS, CATEGORY_COLORS, CATEGORY_LABELS, CATEGORY_ICONS,
  INTERVIEW_QUESTIONS, PREMIUM_CATEGORIES,
} from '../../src/constants';

type Attachment = {
  id: string;
  source: 'scan' | 'vault';
  name: string;
  summary?: string;
  key_clauses?: string[];
  parties?: string[];
  important_dates?: string[];
  financial_figures?: string[];
  extracted_text?: string;
  document_type?: string;
};

const DOC_TYPE_COLORS: Record<string, string> = {
  custody_order: '#BF5AF2',
  lease_agreement: '#0A84FF',
  insurance_policy: '#32D74B',
  employment_contract: '#9898A0',
  receipt: '#FF9F0A',
  legal_notice: '#FF453A',
  other: '#5AC8FA',
};

const DOC_TYPE_LABELS: Record<string, string> = {
  custody_order: 'Custody Order',
  lease_agreement: 'Lease',
  insurance_policy: 'Insurance',
  employment_contract: 'Employment',
  receipt: 'Receipt',
  legal_notice: 'Legal Notice',
  other: 'Document',
};

function buildContextFromAttachments(atts: Attachment[]): string {
  if (!atts.length) return '';
  const blocks: string[] = [];
  atts.forEach((a, idx) => {
    const lines = [`--- DOCUMENT ${idx + 1}: ${a.name} ---`];
    if (a.summary) lines.push(`Summary: ${a.summary}`);
    if (a.key_clauses?.length) {
      lines.push(`Key Clauses:\n${a.key_clauses.map((c, i) => `  ${i + 1}. ${c}`).join('\n')}`);
    }
    if (a.parties?.length) lines.push(`Parties: ${a.parties.join(', ')}`);
    if (a.important_dates?.length) lines.push(`Important Dates: ${a.important_dates.join(', ')}`);
    if (a.financial_figures?.length) lines.push(`Financial Terms: ${a.financial_figures.join(', ')}`);
    if (a.extracted_text) {
      // Cap each doc's extracted text so total payload stays reasonable
      const cap = Math.max(800, Math.floor(4000 / atts.length));
      lines.push(`Excerpt:\n${a.extracted_text.slice(0, cap)}`);
    }
    blocks.push(lines.join('\n'));
  });
  return blocks.join('\n\n');
}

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
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [vaultPickerVisible, setVaultPickerVisible] = useState(false);
  const [selectedVaultIds, setSelectedVaultIds] = useState<Set<string>>(new Set());

  const scanResult = useScannerStore((s) => s.result);
  const clearScanResult = useScannerStore((s) => s.clearScanResult);

  // Vault docs query — only fetch when picker opened (or on mount for badge counts)
  const { data: vaultDocs, isLoading: vaultLoading } = useQuery({
    queryKey: ['vault'],
    queryFn: () => api.getVaultDocuments(),
    staleTime: 60_000,
  });

  // Attach scan result when user returns from scanner
  useEffect(() => {
    if (scanResult) {
      const scanAtt: Attachment = {
        id: `scan-${Date.now()}`,
        source: 'scan',
        name: DOC_TYPE_LABELS[scanResult.document_type] || 'Scanned Document',
        summary: scanResult.summary,
        key_clauses: scanResult.key_clauses,
        parties: scanResult.parties,
        important_dates: scanResult.important_dates,
        financial_figures: scanResult.financial_figures,
        extracted_text: scanResult.extracted_text,
        document_type: scanResult.document_type,
      };
      // Replace any existing scan attachment (only one at a time)
      setAttachments((prev) => [...prev.filter((a) => a.source !== 'scan'), scanAtt]);
      clearScanResult();
    }
  }, [scanResult]);

  // Sync formData.document_context whenever attachments change
  useEffect(() => {
    const ctx = buildContextFromAttachments(attachments);
    setFormData((prev) => {
      const next = { ...prev };
      if (ctx) next.document_context = ctx;
      else delete next.document_context;
      return next;
    });
  }, [attachments]);

  function updateField(key: string, value: string) {
    setFormData((prev) => ({ ...prev, [key]: value }));
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    // Sync vault selection set if we removed a vault one
    setSelectedVaultIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function openVaultPicker() {
    // Pre-select currently attached vault docs
    const ids = new Set(attachments.filter((a) => a.source === 'vault').map((a) => a.id));
    setSelectedVaultIds(ids);
    setVaultPickerVisible(true);
  }

  function toggleVaultDoc(docId: string) {
    setSelectedVaultIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  }

  function confirmVaultSelection() {
    if (!vaultDocs) {
      setVaultPickerVisible(false);
      return;
    }
    const selectedDocs: Attachment[] = vaultDocs
      .filter((d: any) => selectedVaultIds.has(d.id))
      .map((d: any) => ({
        id: d.id,
        source: 'vault',
        name: d.name,
        summary: d.summary,
        key_clauses: d.key_clauses,
        parties: d.parties,
        important_dates: d.important_dates,
        financial_figures: d.financial_figures,
        extracted_text: d.extracted_text,
        document_type: d.document_type,
      }));
    // Keep any scan attachment, replace all vault attachments
    setAttachments((prev) => [...prev.filter((a) => a.source !== 'vault'), ...selectedDocs]);
    setVaultPickerVisible(false);
  }

  async function handleSubmit() {
    const required = questions.slice(0, 2).map((q) => q.key);
    for (const key of required) {
      if (!formData[key]?.trim()) {
        Alert.alert('Missing Information', `Please fill in "${questions.find((q) => q.key === key)?.label}".`);
        return;
      }
    }

    if (PREMIUM_CATEGORIES.has(category || '') && user?.subscription_tier === 'free' && (user?.letter_credits ?? 0) <= 0) {
      router.push('/paywall');
      return;
    }

    setLoading(true);
    try {
      // Send only vault doc ids — backend uses them to auto-save the letter into the matching folder.
      const vaultIds = attachments
        .filter((a) => a.source === 'vault')
        .map((a) => a.id);
      const result = await api.generateLetter(category || 'other', formData, vaultIds);
      await refreshUser();
      if (result.saved_to_folder_name) {
        // Brief toast-like alert so user knows
        Alert.alert(
          'Saved ✓',
          `Letter saved to your "${result.saved_to_folder_name}" folder for future reference.`,
          [{ text: 'View Letter', onPress: () => router.replace(`/letter/${result.id}`) }]
        );
        return;
      }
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

  const vaultAttachedCount = useMemo(() => attachments.filter((a) => a.source === 'vault').length, [attachments]);
  const scanAttached = useMemo(() => attachments.some((a) => a.source === 'scan'), [attachments]);

  // State-aware warning: only show for US users without state, on jurisdiction-sensitive categories
  const stateAwareCategories = ['landlord', 'custody', 'insurance', 'work', 'banned'];
  const personalInfo = (user as any)?.personal_info || {};
  const userCountry = (personalInfo.country || '').toLowerCase().trim();
  const isUS = ['united states', 'usa', 'us', 'u.s.', 'u.s.a.', 'america'].includes(userCountry);
  const userState = (personalInfo.state || '').trim();
  const showStateWarning = isUS && !userState && stateAwareCategories.includes(category || '');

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
          <View style={{ width: 36 }} />
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Text style={styles.title}>Tell us what happened</Text>
          <Text style={styles.subtitle}>Fill in as much detail as possible for the strongest letter.</Text>

          {showStateWarning && (
            <TouchableOpacity
              testID="state-warning-banner"
              style={styles.warningBanner}
              onPress={() => router.push('/account')}
              activeOpacity={0.85}
            >
              <View style={styles.warningIcon}>
                <Ionicons name="warning" size={18} color="#FF9F0A" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.warningTitle}>Add your state for stronger letters</Text>
                <Text style={styles.warningText}>
                  Without your state, MyKaren cannot validate or reference specific state statutes,
                  laws, or active case law. Tap to add it now.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#FF9F0A" />
            </TouchableOpacity>
          )}

          {/* Attach Documents Section */}
          <View style={styles.attachSection}>
            <Text style={styles.attachLabel}>EVIDENCE & DOCUMENTS</Text>
            <View style={styles.attachActions}>
              <TouchableOpacity
                testID="scan-document-button"
                style={[styles.attachBtn, scanAttached && styles.attachBtnActive]}
                onPress={() => router.push(`/scanner?category=${category || 'other'}`)}
                activeOpacity={0.8}
              >
                <Ionicons name="scan" size={16} color={scanAttached ? '#FFFFFF' : COLORS.primary} />
                <Text style={[styles.attachBtnText, scanAttached && { color: '#FFFFFF' }]}>
                  {scanAttached ? 'Scanned ✓' : 'Scan New'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                testID="choose-from-vault-button"
                style={[styles.attachBtn, vaultAttachedCount > 0 && styles.attachBtnActive]}
                onPress={openVaultPicker}
                activeOpacity={0.8}
              >
                <Ionicons name="folder" size={16} color={vaultAttachedCount > 0 ? '#FFFFFF' : COLORS.primary} />
                <Text style={[styles.attachBtnText, vaultAttachedCount > 0 && { color: '#FFFFFF' }]}>
                  {vaultAttachedCount > 0 ? `Vault (${vaultAttachedCount})` : 'From Vault'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Attached Documents List */}
          {attachments.length > 0 && (
            <View testID="attachments-list" style={styles.attachmentsList}>
              {attachments.map((a) => {
                const color = DOC_TYPE_COLORS[a.document_type || 'other'] || COLORS.primary;
                return (
                  <View key={a.id} style={[styles.attachmentChip, { borderColor: color + '50' }]}>
                    <View style={[styles.attachmentIcon, { backgroundColor: color + '22' }]}>
                      <Ionicons
                        name={a.source === 'scan' ? 'scan' : 'folder'}
                        size={14}
                        color={color}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.attachmentName} numberOfLines={1}>{a.name}</Text>
                      <Text style={styles.attachmentMeta}>
                        {a.source === 'scan' ? 'Just scanned' : 'From Vault'}
                        {a.key_clauses?.length ? ` · ${a.key_clauses.length} clauses` : ''}
                      </Text>
                    </View>
                    <TouchableOpacity
                      testID={`remove-attachment-${a.id}`}
                      onPress={() => removeAttachment(a.id)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                      <Ionicons name="close-circle" size={20} color={COLORS.textTertiary} />
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          )}

          {questions.map((q, idx) => (
            <View key={q.key} style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                {idx < 2 ? <Text style={styles.required}>* </Text> : null}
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

          <View style={styles.infoBox}>
            <Ionicons name="information-circle-outline" size={16} color={COLORS.textSecondary} />
            <Text style={styles.infoText}>
              Your letter will cite relevant laws and your attached documents automatically. Generation takes ~10 seconds.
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

      {/* Vault Picker Modal */}
      <Modal
        visible={vaultPickerVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setVaultPickerVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Attach from Vault</Text>
                <Text style={styles.modalSub}>Select one or more documents to cite in this letter</Text>
              </View>
              <TouchableOpacity
                testID="vault-picker-close"
                onPress={() => setVaultPickerVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={26} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>

            {vaultLoading ? (
              <View style={styles.modalCenter}>
                <ActivityIndicator size="large" color={COLORS.primary} />
              </View>
            ) : !vaultDocs?.length ? (
              <View style={styles.modalCenter}>
                <Ionicons name="folder-open-outline" size={56} color={COLORS.textTertiary} />
                <Text style={styles.emptyTitle}>Vault is Empty</Text>
                <Text style={styles.emptyText}>
                  Save documents to your vault first — then attach them to any letter.
                </Text>
                <TouchableOpacity
                  testID="vault-picker-add-first"
                  style={styles.emptyAddBtn}
                  onPress={() => {
                    setVaultPickerVisible(false);
                    router.push('/vault-upload');
                  }}
                  activeOpacity={0.85}
                >
                  <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.emptyAddText}>Add Document</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <FlatList
                testID="vault-picker-list"
                data={vaultDocs}
                keyExtractor={(item: any) => item.id}
                contentContainerStyle={styles.modalList}
                renderItem={({ item }: any) => {
                  const checked = selectedVaultIds.has(item.id);
                  const color = DOC_TYPE_COLORS[item.document_type] || COLORS.primary;
                  return (
                    <TouchableOpacity
                      testID={`vault-pick-${item.id}`}
                      style={[styles.vaultRow, checked && { borderColor: color, backgroundColor: color + '15' }]}
                      onPress={() => toggleVaultDoc(item.id)}
                      activeOpacity={0.85}
                    >
                      <View style={[styles.vaultDocIcon, { backgroundColor: color + '22' }]}>
                        <Ionicons name="document-text" size={18} color={color} />
                      </View>
                      <View style={styles.vaultRowInfo}>
                        <Text style={styles.vaultRowName} numberOfLines={1}>{item.name}</Text>
                        <Text style={styles.vaultRowMeta} numberOfLines={1}>
                          {DOC_TYPE_LABELS[item.document_type] || 'Document'}
                          {item.key_clauses?.length ? ` · ${item.key_clauses.length} clauses` : ''}
                        </Text>
                      </View>
                      <View style={[styles.checkbox, checked && { backgroundColor: color, borderColor: color }]}>
                        {checked && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            )}

            {!!vaultDocs?.length && (
              <View style={styles.modalFooter}>
                <Text style={styles.modalFooterCount}>
                  {selectedVaultIds.size} selected
                </Text>
                <TouchableOpacity
                  testID="vault-picker-confirm"
                  style={styles.modalConfirmBtn}
                  onPress={confirmVaultSelection}
                  activeOpacity={0.85}
                >
                  <Text style={styles.modalConfirmText}>
                    {selectedVaultIds.size > 0 ? `Attach ${selectedVaultIds.size}` : 'Done'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>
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
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  categoryBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20,
  },
  categoryLabel: { fontSize: 13, fontWeight: '700' },
  scroll: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '700', color: '#FFFFFF', marginBottom: 6 },
  subtitle: { fontSize: 14, color: COLORS.textSecondary, lineHeight: 20, marginBottom: 16 },

  warningBanner: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    backgroundColor: 'rgba(255,159,10,0.10)',
    borderWidth: 1, borderColor: 'rgba(255,159,10,0.4)',
    borderRadius: 12, padding: 12, marginBottom: 14,
  },
  warningIcon: {
    width: 32, height: 32, borderRadius: 9,
    backgroundColor: 'rgba(255,159,10,0.18)',
    alignItems: 'center', justifyContent: 'center',
  },
  warningTitle: { fontSize: 13, fontWeight: '700', color: '#FF9F0A', marginBottom: 2 },
  warningText: { fontSize: 12, color: COLORS.textSecondary, lineHeight: 17 },

  attachSection: { marginBottom: 14 },
  attachLabel: { fontSize: 11, fontWeight: '700', color: COLORS.textTertiary, letterSpacing: 1, marginBottom: 8 },
  attachActions: { flexDirection: 'row', gap: 10 },
  attachBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    borderWidth: 1.5, borderColor: COLORS.primary, borderRadius: 12,
    paddingVertical: 12,
    backgroundColor: 'rgba(123,47,247,0.06)',
  },
  attachBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  attachBtnText: { fontSize: 13, color: COLORS.primary, fontWeight: '700' },

  attachmentsList: { marginBottom: 16, gap: 8 },
  attachmentChip: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: COLORS.bgSecondary, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10,
    borderWidth: 1.5,
  },
  attachmentIcon: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  attachmentName: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  attachmentMeta: { fontSize: 11, color: COLORS.textSecondary, marginTop: 1 },

  inputGroup: { marginBottom: 18 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary, marginBottom: 7 },
  required: { color: COLORS.error },
  input: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12,
    borderWidth: 1, borderColor: COLORS.border,
    padding: 14, color: '#FFFFFF', fontSize: 15,
  },
  inputMultiline: { height: 110, textAlignVertical: 'top', paddingTop: 14 },
  infoBox: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-start',
    backgroundColor: COLORS.bgTertiary, borderRadius: 12, padding: 14, marginBottom: 24,
  },
  infoText: { flex: 1, fontSize: 13, color: COLORS.textSecondary, lineHeight: 18 },
  submitBtn: {
    borderRadius: 14, paddingVertical: 18, alignItems: 'center',
  },
  btnDisabled: { opacity: 0.7 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  submitText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: COLORS.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingTop: 8, maxHeight: '85%',
  },
  modalHandle: {
    alignSelf: 'center', width: 40, height: 4, backgroundColor: COLORS.border,
    borderRadius: 2, marginBottom: 8,
  },
  modalHeader: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  modalSub: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  modalCenter: { padding: 40, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF', marginTop: 14, marginBottom: 6 },
  emptyText: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 18 },
  emptyAddBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: COLORS.primary, borderRadius: 10,
    paddingHorizontal: 18, paddingVertical: 11,
  },
  emptyAddText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  modalList: { padding: 16, gap: 8 },
  vaultRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 12,
    borderWidth: 1.5, borderColor: COLORS.border, marginBottom: 8,
  },
  vaultDocIcon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  vaultRowInfo: { flex: 1 },
  vaultRowName: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  vaultRowMeta: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },
  checkbox: {
    width: 24, height: 24, borderRadius: 6,
    borderWidth: 1.5, borderColor: COLORS.border,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  modalFooter: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14,
    borderTopWidth: 1, borderTopColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  modalFooterCount: { fontSize: 13, color: COLORS.textSecondary, fontWeight: '600' },
  modalConfirmBtn: {
    backgroundColor: COLORS.primary, borderRadius: 12,
    paddingHorizontal: 22, paddingVertical: 12,
  },
  modalConfirmText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
