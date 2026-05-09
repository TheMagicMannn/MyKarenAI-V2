import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, Share, Platform, ActivityIndicator, Modal,
  TextInput, KeyboardAvoidingView, Alert,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { api } from '../../src/api/client';
import { COLORS, CATEGORY_COLORS, CATEGORY_LABELS } from '../../src/constants';
import H from '../../src/utils/haptics';

export default function LetterPreviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [editVisible, setEditVisible] = useState(false);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [regenVisible, setRegenVisible] = useState(false);
  const [regenInstructions, setRegenInstructions] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  const [sourcesExpanded, setSourcesExpanded] = useState(false);

  const { data: letter, isLoading, error } = useQuery({
    queryKey: ['letter', id],
    queryFn: () => api.getLetter(id!),
    enabled: !!id,
  });

  async function handleCopy() {
    if (!letter) return;
    H.tap();
    await Clipboard.setStringAsync(letter.letter_text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleShare() {
    if (!letter) return;
    H.tap();
    await Share.share({
      message: letter.letter_text,
      title: letter.title,
    });
  }

  async function handleExportPdf() {
    if (!letter) return;
    H.tap();
    setExporting(true);
    try {
      const safeText = letter.letter_text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br/>');
      const html = `
        <!DOCTYPE html>
        <html>
        <head><meta charset="UTF-8"/>
          <style>
            @page { margin: 1in; }
            body { font-family: -apple-system, Helvetica, Arial, sans-serif; font-size: 12pt; line-height: 1.5; color: #000; }
            h1 { font-size: 16pt; margin-bottom: 0.6in; }
            .body { white-space: pre-wrap; }
            .footer { margin-top: 0.6in; font-size: 9pt; color: #888; border-top: 1px solid #ddd; padding-top: 8pt; }
          </style>
        </head>
        <body>
          <h1>${letter.title}</h1>
          <div class="body">${safeText}</div>
          <div class="footer">Generated with MyKaren — Self-help tool, not a law firm. Not legal advice.</div>
        </body>
        </html>`;
      const { uri } = await Print.printToFileAsync({ html });
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(uri, {
          UTI: 'com.adobe.pdf',
          mimeType: 'application/pdf',
          dialogTitle: `Share ${letter.title}`,
        });
      } else if (Platform.OS === 'web') {
        await Share.share({ url: uri, title: letter.title });
      } else {
        await Share.share({ message: letter.letter_text, title: letter.title });
      }
      H.success();
    } catch (e: any) {
      H.error();
      Alert.alert('Export Failed', e.message || 'Could not export PDF.');
    } finally {
      setExporting(false);
    }
  }

  function openEdit() {
    if (!letter) return;
    H.tap();
    setEditText(letter.letter_text);
    setEditVisible(true);
  }

  async function saveEdit() {
    if (!letter) return;
    if (!editText.trim()) {
      Alert.alert('Empty letter', 'Letter text cannot be empty.');
      return;
    }
    setSavingEdit(true);
    try {
      await api.updateLetter(letter.id, editText);
      qc.setQueryData(['letter', id], { ...letter, letter_text: editText });
      qc.invalidateQueries({ queryKey: ['letterHistory'] });
      H.success();
      setEditVisible(false);
      Alert.alert('Saved ✓', 'Your edits have been saved.');
    } catch (e: any) {
      H.error();
      Alert.alert('Save Failed', e.message || 'Could not save edits.');
    } finally {
      setSavingEdit(false);
    }
  }

  function openRegenerate() {
    if (!letter) return;
    H.tap();
    setRegenInstructions('');
    setRegenVisible(true);
  }

  async function confirmRegenerate() {
    if (!letter) return;
    setRegenerating(true);
    try {
      const result = await api.regenerateLetter(
        letter.id,
        {}, // keep original form_data; instructions tweak the AI directly
        regenInstructions.trim()
      );
      qc.setQueryData(['letter', result.id], result);
      qc.invalidateQueries({ queryKey: ['letterHistory'] });
      H.success();
      setRegenVisible(false);
      // Replace current letter view with new one
      router.replace(`/letter/${result.id}`);
    } catch (e: any) {
      H.error();
      if (e.status === 402) {
        Alert.alert('Out of Credits', 'You have no letter credits left.', [
          { text: 'Upgrade', onPress: () => router.push('/paywall') },
          { text: 'Cancel', style: 'cancel' },
        ]);
        return;
      }
      Alert.alert('Regenerate Failed', e.message || 'Please try again.');
    } finally {
      setRegenerating(false);
    }
  }

  if (isLoading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loadingText}>Loading your letter...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !letter) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={48} color={COLORS.error} />
          <Text style={styles.errorText}>Letter not found</Text>
          <TouchableOpacity testID="letter-back-fallback" style={styles.backFallback} onPress={() => router.back()}>
            <Text style={styles.backFallbackText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const catColor = CATEGORY_COLORS[letter.category] || COLORS.primary;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity testID="letter-back-button" onPress={() => router.push('/(tabs)')} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{letter.title}</Text>
        <View style={{ width: 36 }} />
      </View>

      <View style={styles.actionBar}>
        <TouchableOpacity testID="copy-letter-button" style={styles.actionBtn} onPress={handleCopy} activeOpacity={0.8}>
          <Ionicons name={copied ? 'checkmark-circle' : 'copy-outline'} size={18} color={copied ? COLORS.success : '#FFFFFF'} />
          <Text style={[styles.actionText, copied && { color: COLORS.success }]}>{copied ? 'Copied!' : 'Copy'}</Text>
        </TouchableOpacity>
        <View style={styles.actionDivider} />
        <TouchableOpacity testID="share-letter-button" style={styles.actionBtn} onPress={handleShare} activeOpacity={0.8}>
          <Ionicons name="share-outline" size={18} color="#FFFFFF" />
          <Text style={styles.actionText}>Share</Text>
        </TouchableOpacity>
        <View style={styles.actionDivider} />
        <TouchableOpacity
          testID="export-pdf-button"
          style={styles.actionBtn}
          onPress={handleExportPdf}
          disabled={exporting}
          activeOpacity={0.8}
        >
          {exporting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="document-attach-outline" size={18} color="#FFFFFF" />
          )}
          <Text style={styles.actionText}>{exporting ? '...' : 'PDF'}</Text>
        </TouchableOpacity>
        <View style={styles.actionDivider} />
        <TouchableOpacity
          testID="edit-letter-button"
          style={styles.actionBtn}
          onPress={openEdit}
          activeOpacity={0.8}
        >
          <Ionicons name="create-outline" size={18} color="#FFFFFF" />
          <Text style={styles.actionText}>Edit</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.tagRow}>
          <View style={[styles.categoryTag, { backgroundColor: catColor + '22' }]}>
            <View style={[styles.categoryDot, { backgroundColor: catColor }]} />
            <Text style={[styles.categoryText, { color: catColor }]}>
              {CATEGORY_LABELS[letter.category] || letter.category}
            </Text>
          </View>
          {letter.saved_to_folder_name && (
            <View style={styles.folderTag}>
              <Ionicons name="folder" size={11} color={COLORS.primary} />
              <Text style={styles.folderTagText} numberOfLines={1}>
                Saved to {letter.saved_to_folder_name}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.letterCard} testID="letter-content">
          <Text style={styles.letterText} selectable>{letter.letter_text}</Text>
        </View>

        {/* ── Sources Used (RAG transparency panel) ───────────────────────── */}
        {letter.legal_citations && letter.legal_citations.length > 0 && (
          <View style={styles.sourcesCard} testID="sources-panel">
            <TouchableOpacity
              testID="sources-toggle"
              activeOpacity={0.7}
              onPress={() => { H.tap(); setSourcesExpanded((v) => !v); }}
              style={styles.sourcesHeader}
            >
              <View style={styles.sourcesHeaderLeft}>
                <Ionicons name="library-outline" size={18} color={COLORS.primary} />
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={styles.sourcesTitle}>
                    Sources used ({letter.legal_citations.length})
                  </Text>
                  <Text style={styles.sourcesSubtitle} numberOfLines={1}>
                    {letter.jurisdiction_label || 'Curated legal corpus'}
                    {letter.document_grounded ? '  •  Grounded ✓' : ''}
                  </Text>
                </View>
              </View>
              <Ionicons
                name={sourcesExpanded ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={COLORS.textTertiary}
              />
            </TouchableOpacity>

            {sourcesExpanded && (
              <View style={styles.sourcesBody}>
                {letter.legal_citations.map((c, idx) => (
                  <View key={idx} style={styles.citationRow}>
                    <View style={styles.citationBadge}>
                      <Text style={styles.citationBadgeText}>{idx + 1}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.citationName} numberOfLines={2}>{c.citation}</Text>
                      <Text style={styles.citationText} numberOfLines={4}>{c.text}</Text>
                    </View>
                  </View>
                ))}
                <Text style={styles.citationFooter}>
                  These statutes were retrieved from MyKaren&apos;s curated legal corpus and provided to the
                  AI as the only allowed legal references for this letter.
                </Text>
              </View>
            )}
          </View>
        )}

        <TouchableOpacity
          testID="regenerate-letter-button"
          style={styles.regenBtn}
          onPress={openRegenerate}
          activeOpacity={0.85}
        >
          <Ionicons name="refresh-circle-outline" size={20} color={COLORS.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.regenTitle}>Regenerate with changes</Text>
            <Text style={styles.regenSub}>Tell AI what to change — costs 1 credit</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
        </TouchableOpacity>

        <View style={styles.disclaimerBox}>
          <Ionicons name="shield-outline" size={14} color={COLORS.textTertiary} />
          <Text style={styles.disclaimerText}>
            MyKaren is a self-help tool, not a law firm. This letter is not legal advice. Consult a qualified lawyer for your specific situation.
          </Text>
        </View>
      </ScrollView>

      {/* Edit Letter Modal */}
      <Modal visible={editVisible} animationType="slide" onRequestClose={() => setEditVisible(false)}>
        <SafeAreaView style={styles.modalSafe}>
          <View style={styles.modalHeader}>
            <TouchableOpacity testID="cancel-edit-letter" onPress={() => setEditVisible(false)} hitSlop={{top:10,bottom:10,left:10,right:10}}>
              <Text style={styles.modalCancel}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Edit Letter</Text>
            <TouchableOpacity
              testID="save-edit-letter"
              onPress={saveEdit}
              disabled={savingEdit}
              hitSlop={{top:10,bottom:10,left:10,right:10}}
            >
              {savingEdit
                ? <ActivityIndicator size="small" color={COLORS.primary} />
                : <Text style={[styles.modalSave]}>Save</Text>
              }
            </TouchableOpacity>
          </View>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1 }}
          >
            <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
              <TextInput
                testID="edit-letter-textarea"
                value={editText}
                onChangeText={setEditText}
                multiline
                style={styles.editTextarea}
                textAlignVertical="top"
                placeholder="Letter body..."
                placeholderTextColor={COLORS.textTertiary}
              />
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Regenerate Modal */}
      <Modal visible={regenVisible} transparent animationType="fade" onRequestClose={() => setRegenVisible(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.regenOverlay}>
          <View style={styles.regenCard}>
            <View style={styles.regenIconCircle}>
              <Ionicons name="refresh" size={28} color={COLORS.primary} />
            </View>
            <Text style={styles.regenCardTitle}>Regenerate Letter</Text>
            <Text style={styles.regenCardSub}>
              Optional: tell the AI what to change (e.g. "make it more formal", "add a paragraph about deadlines"). Leave blank to regenerate as-is.
            </Text>
            <TextInput
              testID="regenerate-instructions-input"
              value={regenInstructions}
              onChangeText={setRegenInstructions}
              multiline
              placeholder="Make the tone firmer / shorten to 1 page / focus on refund..."
              placeholderTextColor={COLORS.textTertiary}
              style={styles.regenInput}
              textAlignVertical="top"
            />
            <View style={styles.regenActions}>
              <TouchableOpacity
                style={styles.regenCancel}
                onPress={() => setRegenVisible(false)}
                disabled={regenerating}
              >
                <Text style={styles.regenCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="confirm-regenerate-button"
                style={[styles.regenConfirm, regenerating && { opacity: 0.6 }]}
                onPress={confirmRegenerate}
                disabled={regenerating}
              >
                {regenerating
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={styles.regenConfirmText}>Regenerate</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
  actionBar: {
    flexDirection: 'row', alignItems: 'stretch',
    paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bgSecondary,
  },
  actionBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 10, gap: 3 },
  actionText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  actionDivider: { width: 1, backgroundColor: COLORS.border, marginVertical: 8 },

  scroll: { padding: 16, paddingBottom: 60 },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  categoryTag: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, alignSelf: 'flex-start',
  },
  categoryDot: { width: 7, height: 7, borderRadius: 3.5 },
  categoryText: { fontSize: 12, fontWeight: '700' },
  folderTag: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: 'rgba(123,47,247,0.15)',
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12,
    maxWidth: 220,
  },
  folderTagText: { fontSize: 11, color: COLORS.primary, fontWeight: '600' },

  letterCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 14, padding: 18,
    borderWidth: 1, borderColor: COLORS.border, marginBottom: 14,
  },
  letterText: { color: '#FFFFFF', fontSize: 14, lineHeight: 22 },

  regenBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: 'rgba(123,47,247,0.1)',
    borderWidth: 1, borderColor: 'rgba(123,47,247,0.4)',
    borderRadius: 12, padding: 14, marginBottom: 14,
  },
  regenTitle: { fontSize: 14, fontWeight: '700', color: COLORS.primary },
  regenSub: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },

  // Sources panel (RAG transparency)
  sourcesCard: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12, marginBottom: 14, overflow: 'hidden',
  },
  sourcesHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 12,
  },
  sourcesHeaderLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  sourcesTitle: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  sourcesSubtitle: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },
  sourcesBody: {
    paddingHorizontal: 14, paddingBottom: 14, paddingTop: 4,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)',
  },
  citationRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.04)',
  },
  citationBadge: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: COLORS.primary + '33',
    alignItems: 'center', justifyContent: 'center',
    marginTop: 2,
  },
  citationBadgeText: { fontSize: 11, fontWeight: '700', color: COLORS.primary },
  citationName: { fontSize: 13, fontWeight: '600', color: '#FFFFFF', marginBottom: 4 },
  citationText: { fontSize: 12, color: COLORS.textSecondary, lineHeight: 17 },
  citationFooter: {
    fontSize: 10, color: COLORS.textTertiary, lineHeight: 14,
    marginTop: 10, fontStyle: 'italic',
  },

  disclaimerBox: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingHorizontal: 4 },
  disclaimerText: { flex: 1, fontSize: 11, color: COLORS.textTertiary, lineHeight: 16 },

  // Edit modal
  modalSafe: { flex: 1, backgroundColor: COLORS.bg },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  modalCancel: { color: COLORS.textSecondary, fontSize: 15 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  modalSave: { color: COLORS.primary, fontSize: 15, fontWeight: '700' },
  editTextarea: {
    minHeight: 400,
    backgroundColor: COLORS.bgSecondary, borderRadius: 12,
    borderWidth: 1, borderColor: COLORS.border,
    color: '#FFFFFF', fontSize: 14, lineHeight: 20, padding: 14,
  },

  // Regenerate modal
  regenOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 24 },
  regenCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 18, padding: 22,
  },
  regenIconCircle: {
    alignSelf: 'center',
    width: 64, height: 64, borderRadius: 18,
    backgroundColor: 'rgba(123,47,247,0.18)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
  },
  regenCardTitle: { fontSize: 19, fontWeight: '700', color: '#FFFFFF', textAlign: 'center', marginBottom: 8 },
  regenCardSub: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 14 },
  regenInput: {
    minHeight: 90, maxHeight: 160,
    backgroundColor: COLORS.bg, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border,
    paddingHorizontal: 12, paddingVertical: 12, color: '#FFFFFF', fontSize: 14, marginBottom: 16,
  },
  regenActions: { flexDirection: 'row', gap: 10 },
  regenCancel: { flex: 1, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  regenCancelText: { color: COLORS.textSecondary, fontWeight: '600', fontSize: 14 },
  regenConfirm: { flex: 1, backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  regenConfirmText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, gap: 14 },
  loadingText: { color: COLORS.textSecondary, fontSize: 14 },
  errorText: { color: COLORS.error, fontSize: 16, fontWeight: '600' },
  backFallback: { paddingHorizontal: 22, paddingVertical: 11, backgroundColor: COLORS.primary, borderRadius: 11, marginTop: 6 },
  backFallbackText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
