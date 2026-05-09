import React, { useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, ActivityIndicator, Alert, Image, Platform,
  Modal, TextInput, KeyboardAvoidingView,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useQueryClient } from '@tanstack/react-query';
import { useScannerStore } from '../src/store/scannerStore';
import { api } from '../src/api/client';
import FolderPicker, { Folder } from '../src/components/FolderPicker';
import { COLORS, CATEGORY_LABELS } from '../src/constants';
import H from '../src/utils/haptics';

type Stage = 'pick' | 'preview' | 'processing' | 'results';

const DOC_TYPE_LABELS: Record<string, string> = {
  custody_order: 'Custody Order',
  lease_agreement: 'Lease Agreement',
  insurance_policy: 'Insurance Policy',
  employment_contract: 'Employment Contract',
  receipt: 'Receipt / Invoice',
  legal_notice: 'Legal Notice',
  other: 'Document',
};

const DOC_TYPE_ICONS: Record<string, string> = {
  custody_order: 'people',
  lease_agreement: 'home',
  insurance_policy: 'shield',
  employment_contract: 'briefcase',
  receipt: 'receipt',
  legal_notice: 'document-text',
  other: 'document',
};

export default function ScannerScreen() {
  const router = useRouter();
  const { category } = useLocalSearchParams<{ category?: string }>();
  const setScanResult = useScannerStore((s) => s.setScanResult);
  const qc = useQueryClient();

  const [stage, setStage] = useState<Stage>('pick');
  const [imageUris, setImageUris] = useState<string[]>([]);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [processingProgress, setProcessingProgress] = useState<{ current: number; total: number } | null>(null);
  const [saveModalVisible, setSaveModalVisible] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [savingToVault, setSavingToVault] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<Folder | null>(null);
  const [folderPickerVisible, setFolderPickerVisible] = useState(false);

  const presetSuggestion = React.useMemo(() => {
    if (!result?.document_type) return null;
    const map: Record<string, string> = {
      lease_agreement: 'lease', custody_order: 'custody',
      insurance_policy: 'insurance', employment_contract: 'employment',
      receipt: 'receipts', legal_notice: 'legal', other: 'other',
    };
    return map[result.document_type] || null;
  }, [result?.document_type]);

  async function requestPermissions(source: 'camera' | 'gallery') {
    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Camera access is needed to scan documents.');
        return false;
      }
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Photo library access is needed to select documents.');
        return false;
      }
    }
    return true;
  }

  async function pickImage(source: 'camera' | 'gallery') {
    const ok = await requestPermissions(source);
    if (!ok) return;
    H.tap();

    try {
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            quality: 0.9,
            allowsEditing: true,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.9,
            allowsEditing: false,
            allowsMultipleSelection: true,
            selectionLimit: 10,
          });

      if (result.canceled || !result.assets?.length) return;

      const newUris = result.assets.map((a: any) => a.uri);
      // If we already have images (user adding more pages), append; else set
      setImageUris((prev) => [...prev, ...newUris].slice(0, 10));
      setStage('preview');
    } catch (e: any) {
      Alert.alert('Error', 'Could not access image. Please try again.');
    }
  }

  function removePage(idx: number) {
    H.tap();
    setImageUris((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (!next.length) setStage('pick');
      return next;
    });
  }

  async function processImage() {
    if (!imageUris.length) return;
    H.press();
    setStage('processing');
    setError(null);
    setProcessingProgress({ current: 0, total: imageUris.length });

    try {
      // Process each page sequentially, then merge results
      const allResults: any[] = [];
      for (let i = 0; i < imageUris.length; i++) {
        setProcessingProgress({ current: i + 1, total: imageUris.length });
        const uri = imageUris[i];
        const manipResult = await ImageManipulator.manipulateAsync(
          uri,
          [{ resize: { width: 1200 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );
        if (!manipResult.base64) throw new Error('Failed to encode image');
        const data = await api.extractDocument(
          manipResult.base64, 'image/jpeg', category || 'other'
        );
        allResults.push(data);
      }

      // Merge results — concat extracted_text with page markers, dedupe lists
      const merged: any = {
        document_type: allResults[0]?.document_type || 'other',
        summary: allResults[0]?.summary || '',
        extracted_text: '',
        key_clauses: [],
        parties: [],
        important_dates: [],
        financial_figures: [],
      };
      const seen = { kc: new Set<string>(), pa: new Set<string>(), id: new Set<string>(), ff: new Set<string>() };
      allResults.forEach((r, idx) => {
        merged.extracted_text +=
          (idx > 0 ? `\n\n--- PAGE ${idx + 1} ---\n` : `--- PAGE 1 ---\n`) +
          (r.extracted_text || '');
        (r.key_clauses || []).forEach((c: string) => {
          if (!seen.kc.has(c.toLowerCase())) { seen.kc.add(c.toLowerCase()); merged.key_clauses.push(c); }
        });
        (r.parties || []).forEach((p: string) => {
          if (!seen.pa.has(p.toLowerCase())) { seen.pa.add(p.toLowerCase()); merged.parties.push(p); }
        });
        (r.important_dates || []).forEach((d: string) => {
          if (!seen.id.has(d.toLowerCase())) { seen.id.add(d.toLowerCase()); merged.important_dates.push(d); }
        });
        (r.financial_figures || []).forEach((f: string) => {
          if (!seen.ff.has(f.toLowerCase())) { seen.ff.add(f.toLowerCase()); merged.financial_figures.push(f); }
        });
      });
      // Improve combined summary if multi-page
      if (allResults.length > 1) {
        merged.summary = `${allResults.length}-page document. ${merged.summary}`;
      }

      H.success();
      setResult(merged);
      setStage('results');
    } catch (e: any) {
      H.error();
      setError(e.message || 'OCR failed. Please try again with a clearer image.');
      setStage('preview');
    } finally {
      setProcessingProgress(null);
    }
  }

  function useDocument() {
    if (!result) return;
    H.tap();
    setScanResult({
      ...result,
      image_uri: imageUris[0] || undefined,
    });
    router.back();
  }

  function openSaveToVault() {
    if (!result) return;
    // Pre-fill name from doc type label
    const defaultName = DOC_TYPE_LABELS[result.document_type] || 'Scanned Document';
    setSaveName(defaultName);
    setSaveModalVisible(true);
  }

  async function confirmSaveToVault() {
    if (!result) return;
    if (!saveName.trim()) {
      Alert.alert('Name Required', 'Please give this document a name.');
      return;
    }
    if (!selectedFolder) {
      Alert.alert('Folder Required', 'Please choose a folder for this document.');
      setFolderPickerVisible(true);
      return;
    }
    setSavingToVault(true);
    try {
      await api.vaultSave({
        name: saveName.trim(),
        document_type: result.document_type || 'other',
        original_filename: 'Scanned Document',
        file_type: 'image',
        summary: result.summary || '',
        extracted_text: result.extracted_text || '',
        key_clauses: result.key_clauses || [],
        parties: result.parties || [],
        important_dates: result.important_dates || [],
        financial_figures: result.financial_figures || [],
        folder_id: selectedFolder.id,
      });
      qc.invalidateQueries({ queryKey: ['vault'] });
      qc.invalidateQueries({ queryKey: ['folders'] });
      setSaveModalVisible(false);
      Alert.alert(
        'Saved to Vault ✓',
        `"${saveName.trim()}" has been added to your "${selectedFolder.name}" folder. You can reuse it in any future letter.`,
        [
          { text: 'Use in Letter Now', onPress: useDocument },
          { text: 'Done', style: 'cancel', onPress: () => router.back() },
        ]
      );
    } catch (e: any) {
      Alert.alert('Save Failed', e.message || 'Could not save to vault. Please try again.');
    } finally {
      setSavingToVault(false);
    }
  }

  function retake() {
    setImageUris([]);
    setResult(null);
    setError(null);
    setStage('pick');
  }

  // ─── PICK STAGE ─────────────────────────────────────────────────────────────
  if (stage === 'pick') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity testID="scanner-back-button" onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Scan Document</Text>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView contentContainerStyle={styles.pickContainer}>
          <View style={styles.iconHero}>
            <Ionicons name="scan" size={56} color={COLORS.primary} />
          </View>
          <Text style={styles.pickTitle}>Document Scanner</Text>
          <Text style={styles.pickSubtitle}>
            Scan a{category ? ` ${CATEGORY_LABELS[category] || ''}` : ''} document to extract key clauses and
            automatically strengthen your complaint letter.
          </Text>

          <View style={styles.privacyBanner}>
            <Ionicons name="shield-checkmark-outline" size={14} color={COLORS.success} />
            <Text style={styles.privacyText}>
              Images are processed by AI and immediately discarded — never stored on our servers.
            </Text>
          </View>

          <View style={styles.supportedDocs}>
            <Text style={styles.supportedTitle}>Works great with:</Text>
            {['Lease / Tenancy Agreements', 'Custody Orders', 'Insurance Policies',
              'Employment Contracts', 'Receipts & Invoices', 'Legal Notices'].map((doc) => (
              <View key={doc} style={styles.supportedRow}>
                <Ionicons name="checkmark-circle" size={14} color={COLORS.primary} />
                <Text style={styles.supportedText}>{doc}</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            testID="take-photo-button"
            style={[styles.sourceBtn, { backgroundColor: COLORS.primary }]}
            onPress={() => pickImage('camera')}
            activeOpacity={0.85}
          >
            <Ionicons name="camera" size={22} color="#FFFFFF" />
            <Text style={styles.sourceBtnText}>Take Photo</Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="choose-gallery-button"
            style={[styles.sourceBtn, styles.sourceBtnSecondary]}
            onPress={() => pickImage('gallery')}
            activeOpacity={0.85}
          >
            <Ionicons name="images" size={22} color="#FFFFFF" />
            <Text style={styles.sourceBtnText}>Choose from Gallery</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ─── PREVIEW STAGE ──────────────────────────────────────────────────────────
  if (stage === 'preview') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity onPress={retake} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            Review {imageUris.length} Page{imageUris.length !== 1 ? 's' : ''}
          </Text>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView contentContainerStyle={styles.previewContainer}>
          <View style={styles.pagesGrid}>
            {imageUris.map((uri, idx) => (
              <View key={`${uri}-${idx}`} style={styles.pageTile}>
                <Image
                  testID={`document-preview-image-${idx}`}
                  source={{ uri }}
                  style={styles.pageTileImage}
                  resizeMode="cover"
                />
                <View style={styles.pageBadge}>
                  <Text style={styles.pageBadgeText}>{idx + 1}</Text>
                </View>
                <TouchableOpacity
                  testID={`remove-page-${idx}`}
                  style={styles.removePageBtn}
                  onPress={() => removePage(idx)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close-circle" size={22} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            ))}
            {imageUris.length < 10 && (
              <View style={styles.addPageRow}>
                <TouchableOpacity
                  testID="add-page-camera"
                  style={styles.addPageTile}
                  onPress={() => pickImage('camera')}
                  activeOpacity={0.85}
                >
                  <Ionicons name="camera-outline" size={26} color={COLORS.primary} />
                  <Text style={styles.addPageText}>Camera</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID="add-page-gallery"
                  style={styles.addPageTile}
                  onPress={() => pickImage('gallery')}
                  activeOpacity={0.85}
                >
                  <Ionicons name="images-outline" size={26} color={COLORS.primary} />
                  <Text style={styles.addPageText}>Gallery</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {error && (
            <View style={styles.errorBanner}>
              <Ionicons name="warning-outline" size={16} color={COLORS.error} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <Text style={styles.previewHint}>
            {imageUris.length > 1
              ? `Pages will be processed in order and merged into one document.`
              : `Add more pages above, or extract this single page.`}
          </Text>

          <TouchableOpacity
            testID="extract-text-button"
            style={styles.primaryBtn}
            onPress={processImage}
            activeOpacity={0.85}
          >
            <Ionicons name="scan" size={20} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>
              Extract Text with AI ({imageUris.length} page{imageUris.length !== 1 ? 's' : ''})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity testID="retake-button" style={styles.secondaryBtn} onPress={retake}>
            <Text style={styles.secondaryBtnText}>Start Over</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ─── PROCESSING STAGE ───────────────────────────────────────────────────────
  if (stage === 'processing') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.processingContainer}>
          <View style={styles.processingIcon}>
            <ActivityIndicator size="large" color={COLORS.primary} />
          </View>
          <Text style={styles.processingTitle}>
            {processingProgress
              ? `Analysing page ${processingProgress.current} of ${processingProgress.total}...`
              : 'Analysing Document...'}
          </Text>
          <Text style={styles.processingSubtitle}>
            GPT-4o is reading your document and extracting key provisions. This takes 5-15 seconds per page.
          </Text>
          {imageUris[0] && (
            <Image source={{ uri: imageUris[0] }} style={styles.processingThumb} resizeMode="cover" />
          )}
        </View>
      </SafeAreaView>
    );
  }

  // ─── RESULTS STAGE ──────────────────────────────────────────────────────────
  const docTypeLabel = DOC_TYPE_LABELS[result?.document_type] || 'Document';
  const docTypeIcon = DOC_TYPE_ICONS[result?.document_type] || 'document';

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={retake} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Extracted Content</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.resultsContainer} showsVerticalScrollIndicator={false}>
        <View style={styles.docTypeBadge}>
          <View style={styles.docTypeIcon}>
            <Ionicons name={docTypeIcon as any} size={18} color={COLORS.primary} />
          </View>
          <View>
            <Text style={styles.docTypeLabel}>{docTypeLabel}</Text>
            <Text style={styles.docTypeSub}>Detected document type</Text>
          </View>
          <View style={styles.successDot} />
        </View>

        {result?.summary && (
          <View style={styles.summaryCard}>
            <Text style={styles.sectionTitle}>Summary</Text>
            <Text style={styles.summaryText}>{result.summary}</Text>
          </View>
        )}

        {result?.key_clauses?.length > 0 && (
          <View style={styles.clausesCard}>
            <Text style={styles.sectionTitle}>Key Clauses</Text>
            {result.key_clauses.map((clause: string, i: number) => (
              <View key={i} style={styles.clauseRow}>
                <View style={styles.clauseNum}><Text style={styles.clauseNumText}>{i + 1}</Text></View>
                <Text style={styles.clauseText}>{clause}</Text>
              </View>
            ))}
          </View>
        )}

        {(result?.parties?.length > 0 || result?.important_dates?.length > 0 || result?.financial_figures?.length > 0) && (
          <View style={styles.metaCard}>
            <Text style={styles.sectionTitle}>Key Details</Text>
            {result?.parties?.length > 0 && (
              <View style={styles.metaRow}>
                <Ionicons name="person-outline" size={14} color={COLORS.textSecondary} />
                <Text style={styles.metaLabel}>Parties: </Text>
                <Text style={styles.metaValue}>{result.parties.join(', ')}</Text>
              </View>
            )}
            {result?.important_dates?.length > 0 && (
              <View style={styles.metaRow}>
                <Ionicons name="calendar-outline" size={14} color={COLORS.textSecondary} />
                <Text style={styles.metaLabel}>Dates: </Text>
                <Text style={styles.metaValue}>{result.important_dates.join(' · ')}</Text>
              </View>
            )}
            {result?.financial_figures?.length > 0 && (
              <View style={styles.metaRow}>
                <Ionicons name="cash-outline" size={14} color={COLORS.textSecondary} />
                <Text style={styles.metaLabel}>Figures: </Text>
                <Text style={styles.metaValue}>{result.financial_figures.join(' · ')}</Text>
              </View>
            )}
          </View>
        )}

        {result?.extracted_text && (
          <View style={styles.textCard}>
            <Text style={styles.sectionTitle}>Extracted Text</Text>
            <Text style={styles.extractedText} selectable numberOfLines={12}>{result.extracted_text}</Text>
          </View>
        )}

        <View style={styles.infoBox}>
          <Ionicons name="bulb-outline" size={14} color="#FFD60A" />
          <Text style={styles.infoText}>
            This document context will be attached to your complaint letter, helping the AI cite specific clauses from your actual agreement.
          </Text>
        </View>

        <View style={styles.ctaRow}>
          <TouchableOpacity
            testID="use-document-button"
            style={[styles.primaryBtn, styles.ctaHalf]}
            onPress={useDocument}
            activeOpacity={0.85}
          >
            <Ionicons name="create-outline" size={18} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>Use in Letter</Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="save-to-vault-from-scan-button"
            style={[styles.outlineBtn, styles.ctaHalf]}
            onPress={openSaveToVault}
            activeOpacity={0.85}
          >
            <Ionicons name="cloud-upload-outline" size={18} color={COLORS.primary} />
            <Text style={styles.outlineBtnText}>Save to Vault</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity testID="scanner-retake-button" style={styles.secondaryBtn} onPress={retake}>
          <Text style={styles.secondaryBtnText}>Scan Another Document</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Save to Vault Modal */}
      <Modal visible={saveModalVisible} transparent animationType="fade" onRequestClose={() => setSaveModalVisible(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}>
              <Ionicons name="folder" size={28} color={COLORS.primary} />
            </View>
            <Text style={styles.modalTitle}>Save to Vault</Text>
            <Text style={styles.modalSub}>
              Give this document a name so you can easily find it later.
            </Text>
            <TextInput
              testID="vault-save-name-input"
              style={styles.modalInput}
              value={saveName}
              onChangeText={setSaveName}
              autoFocus
              placeholder="e.g. My Tenancy Agreement 2024"
              placeholderTextColor={COLORS.textTertiary}
              autoCorrect={false}
            />

            <TouchableOpacity
              testID="scanner-pick-folder-button"
              style={styles.folderRow}
              onPress={() => setFolderPickerVisible(true)}
              activeOpacity={0.85}
            >
              <View style={[
                styles.folderRowIcon,
                { backgroundColor: (selectedFolder?.color || COLORS.primary) + '22' }
              ]}>
                <Ionicons
                  name={(selectedFolder?.icon as any) || 'folder-open-outline'}
                  size={18}
                  color={selectedFolder?.color || COLORS.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.folderRowName}>
                  {selectedFolder ? selectedFolder.name : 'Choose folder *'}
                </Text>
                <Text style={styles.folderRowSub}>
                  {selectedFolder ? 'Tap to change' : 'Required — every doc lives in a folder'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
            </TouchableOpacity>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => setSaveModalVisible(false)}
                disabled={savingToVault}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="confirm-save-vault-button"
                style={[styles.modalConfirm, savingToVault && { opacity: 0.6 }]}
                onPress={confirmSaveToVault}
                disabled={savingToVault}
              >
                {savingToVault
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={styles.modalConfirmText}>Save</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <FolderPicker
        visible={folderPickerVisible}
        onClose={() => setFolderPickerVisible(false)}
        onPick={(folder) => { setSelectedFolder(folder); setFolderPickerVisible(false); }}
        initialFolderId={selectedFolder?.id}
        suggestPresetKey={presetSuggestion}
      />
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
  backBtn: { width: 36, height: 36, justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },

  // Pick
  pickContainer: { padding: 24, alignItems: 'center' },
  iconHero: {
    width: 100, height: 100, borderRadius: 24,
    backgroundColor: 'rgba(123,47,247,0.12)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 20,
  },
  pickTitle: { fontSize: 24, fontWeight: '700', color: '#FFFFFF', marginBottom: 10 },
  pickSubtitle: { fontSize: 14, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 22, marginBottom: 16 },
  privacyBanner: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: 'rgba(50,215,75,0.08)', borderRadius: 10, padding: 12,
    borderWidth: 1, borderColor: 'rgba(50,215,75,0.2)',
    width: '100%', marginBottom: 20,
  },
  privacyText: { flex: 1, fontSize: 12, color: COLORS.textSecondary, lineHeight: 18 },
  supportedDocs: { width: '100%', marginBottom: 28 },
  supportedTitle: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary, marginBottom: 8 },
  supportedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  supportedText: { fontSize: 13, color: '#FFFFFF' },
  sourceBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    width: '100%', borderRadius: 14, paddingVertical: 16, marginBottom: 12,
  },
  sourceBtnSecondary: { backgroundColor: COLORS.bgSecondary, borderWidth: 1.5, borderColor: COLORS.border },
  sourceBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },

  // Preview
  previewContainer: { padding: 16, alignItems: 'stretch' },
  previewImage: { width: '100%', height: 380, borderRadius: 12, marginBottom: 16 },
  pagesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  pageTile: {
    width: '48%', aspectRatio: 0.75,
    borderRadius: 12, overflow: 'hidden',
    borderWidth: 1, borderColor: COLORS.border,
    backgroundColor: COLORS.bgSecondary,
    position: 'relative',
  },
  pageTileImage: { width: '100%', height: '100%' },
  pageBadge: {
    position: 'absolute', top: 6, left: 6,
    backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 12,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  pageBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  removePageBtn: {
    position: 'absolute', top: 4, right: 4,
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center',
  },
  addPageRow: { flexDirection: 'row', gap: 10, width: '100%' },
  addPageTile: {
    flex: 1,
    aspectRatio: 1.4,
    borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: COLORS.primary,
    backgroundColor: 'rgba(123,47,247,0.06)',
    alignItems: 'center', justifyContent: 'center', gap: 4,
  },
  addPageText: { color: COLORS.primary, fontSize: 12, fontWeight: '700' },
  previewHint: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center', marginBottom: 20 },
  errorBanner: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: 'rgba(255,69,58,0.1)', borderRadius: 10, padding: 12,
    borderWidth: 1, borderColor: 'rgba(255,69,58,0.3)',
    width: '100%', marginBottom: 16,
  },
  errorText: { flex: 1, fontSize: 13, color: COLORS.error, lineHeight: 18 },

  // Processing
  processingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  processingIcon: {
    width: 80, height: 80, borderRadius: 20,
    backgroundColor: 'rgba(123,47,247,0.12)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 20,
  },
  processingTitle: { fontSize: 22, fontWeight: '700', color: '#FFFFFF', marginBottom: 12 },
  processingSubtitle: { fontSize: 14, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 22, marginBottom: 24 },
  processingThumb: { width: 120, height: 160, borderRadius: 8, opacity: 0.5 },

  // Results
  resultsContainer: { padding: 16, paddingBottom: 40 },
  docTypeBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: COLORS.bgSecondary, borderRadius: 14, padding: 16, marginBottom: 16,
    borderWidth: 1, borderColor: COLORS.border,
  },
  docTypeIcon: {
    width: 42, height: 42, borderRadius: 10,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center',
  },
  docTypeLabel: { fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
  docTypeSub: { fontSize: 12, color: COLORS.textSecondary },
  successDot: {
    width: 10, height: 10, borderRadius: 5,
    backgroundColor: COLORS.success, marginLeft: 'auto',
  },
  summaryCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 16, marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
  },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  summaryText: { fontSize: 14, color: '#FFFFFF', lineHeight: 22 },
  clausesCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 16, marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
  },
  clauseRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  clauseNum: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(123,47,247,0.2)',
    alignItems: 'center', justifyContent: 'center', marginTop: 1, flexShrink: 0,
  },
  clauseNumText: { fontSize: 11, fontWeight: '700', color: COLORS.primary },
  clauseText: { flex: 1, fontSize: 13, color: '#FFFFFF', lineHeight: 20 },
  metaCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 16, marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
  },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 8 },
  metaLabel: { fontSize: 13, color: COLORS.textSecondary, fontWeight: '600' },
  metaValue: { flex: 1, fontSize: 13, color: '#FFFFFF', lineHeight: 19 },
  textCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 16, marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
  },
  extractedText: {
    fontSize: 12, color: COLORS.textSecondary, lineHeight: 18,
    fontFamily: Platform.OS === 'ios' ? 'Courier New' : 'monospace',
  },
  infoBox: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-start',
    backgroundColor: 'rgba(255,214,10,0.08)', borderRadius: 10, padding: 12, marginBottom: 20,
    borderWidth: 1, borderColor: 'rgba(255,214,10,0.2)',
  },
  infoText: { flex: 1, fontSize: 12, color: COLORS.textSecondary, lineHeight: 18 },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: COLORS.primary, borderRadius: 14, paddingVertical: 16,
    width: '100%', marginBottom: 12,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  outlineBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1.5, borderColor: COLORS.primary, borderRadius: 14, paddingVertical: 14,
    width: '100%',
  },
  outlineBtnText: { color: COLORS.primary, fontSize: 15, fontWeight: '700' },
  ctaRow: { flexDirection: 'row', gap: 10, marginBottom: 4 },
  ctaHalf: { flex: 1, paddingVertical: 14, gap: 6, marginBottom: 0 },
  secondaryBtn: { paddingVertical: 14, alignItems: 'center', width: '100%' },
  secondaryBtnText: { color: COLORS.textSecondary, fontSize: 14 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: COLORS.bgSecondary, borderRadius: 18, padding: 24, alignItems: 'center' },
  modalIcon: {
    width: 60, height: 60, borderRadius: 16,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
  },
  modalTitle: { fontSize: 20, fontWeight: '700', color: '#FFFFFF', marginBottom: 6 },
  modalSub: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 18 },
  modalInput: {
    width: '100%',
    backgroundColor: COLORS.bg, borderRadius: 12,
    borderWidth: 1, borderColor: COLORS.border,
    paddingHorizontal: 14, paddingVertical: 13, color: '#FFFFFF', fontSize: 15, marginBottom: 12,
  },
  folderRow: {
    width: '100%', flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: COLORS.bg, borderRadius: 12,
    borderWidth: 1, borderColor: COLORS.border,
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 16,
  },
  folderRowIcon: { width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  folderRowName: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  folderRowSub: { color: COLORS.textSecondary, fontSize: 11, marginTop: 1 },
  modalActions: { flexDirection: 'row', gap: 10, width: '100%' },
  modalCancel: { flex: 1, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalCancelText: { color: COLORS.textSecondary, fontWeight: '600', fontSize: 14 },
  modalConfirm: { flex: 1, backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalConfirmText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});
