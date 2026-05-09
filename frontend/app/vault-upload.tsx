import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, TextInput, ActivityIndicator, Alert, Image, Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../src/api/client';
import { useScannerStore } from '../src/store/scannerStore';
import FolderPicker, { Folder } from '../src/components/FolderPicker';
import { COLORS } from '../src/constants';
import H from '../src/utils/haptics';

type Stage = 'pick' | 'preview' | 'processing' | 'results';

const DOC_TYPE_OPTIONS = [
  { value: 'lease_agreement', label: 'Lease Agreement' },
  { value: 'custody_order', label: 'Custody Order' },
  { value: 'insurance_policy', label: 'Insurance Policy' },
  { value: 'employment_contract', label: 'Employment Contract' },
  { value: 'receipt', label: 'Receipt / Invoice' },
  { value: 'legal_notice', label: 'Legal Notice' },
  { value: 'other', label: 'Other Document' },
];

const DOC_TYPE_COLORS: Record<string, string> = {
  lease_agreement: '#0A84FF', custody_order: '#BF5AF2', insurance_policy: '#32D74B',
  employment_contract: '#9898A0', receipt: '#FF9F0A', legal_notice: '#FF453A', other: '#5AC8FA',
};

export default function VaultUploadScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const setScanResult = useScannerStore((s) => s.setScanResult);

  const [stage, setStage] = useState<Stage>('pick');
  const [fileInfo, setFileInfo] = useState<{ uri: string; base64: string; type: string; name: string } | null>(null);
  const [analysisResult, setAnalysisResult] = useState<any>(null);
  const [docName, setDocName] = useState('');
  const [selectedDocType, setSelectedDocType] = useState('other');
  const [error, setError] = useState<string | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<Folder | null>(null);
  const [folderPickerVisible, setFolderPickerVisible] = useState(false);
  const [progressStep, setProgressStep] = useState<{ phase: 'reading' | 'uploading' | 'analyzing' | 'done' | 'saving' | 'saved'; pct: number; label: string }>({ phase: 'reading', pct: 0, label: '' });
  const [fileSize, setFileSize] = useState<number>(0);

  // Suggest preset folder based on detected document_type
  const presetSuggestion = React.useMemo(() => {
    const dt = analysisResult?.document_type || selectedDocType;
    const map: Record<string, string> = {
      lease_agreement: 'lease', custody_order: 'custody',
      insurance_policy: 'insurance', employment_contract: 'employment',
      receipt: 'receipts', legal_notice: 'legal', other: 'other',
    };
    return map[dt] || null;
  }, [analysisResult?.document_type, selectedDocType]);

  const saveMutation = useMutation({
    mutationFn: (data: any) => api.vaultSave(data),
    onMutate: () => {
      setProgressStep({ phase: 'saving', pct: 75, label: 'Saving to your vault...' });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vault'] });
      qc.invalidateQueries({ queryKey: ['folders'] });
      setProgressStep({ phase: 'saved', pct: 100, label: 'Saved successfully!' });
      H.success();
    },
    onError: (e: any) => {
      H.error();
      setProgressStep({ phase: 'analyzing', pct: 0, label: '' });
      Alert.alert('Save Failed', e.message || 'Please try again');
    },
  });

  async function pickCamera() {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission Required', 'Camera access needed'); return; }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled) return;
    await processImageAsset(result.assets[0].uri);
  }

  async function pickGallery() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission Required', 'Photo library access needed'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled) return;
    await processImageAsset(result.assets[0].uri);
  }

  async function processImageAsset(uri: string) {
    const manipResult = await ImageManipulator.manipulateAsync(
      uri, [{ resize: { width: 1200 } }],
      { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true }
    );
    setFileInfo({ uri, base64: manipResult.base64!, type: 'image', name: 'Scanned Document' });
    setStage('preview');
  }

  async function pickFile() {
    H.tap();
    try {
      const result = await DocumentPicker.getDocumentAsync({
        // Use '*/*' and validate by extension. iOS uses UTIs and MIME-array matching is unreliable.
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const sizeMB = (asset.size || 0) / (1024 * 1024);
      setFileSize(asset.size || 0);

      // Validate type by extension/mime
      const name = (asset.name || '').toLowerCase();
      const mime = (asset.mimeType || '').toLowerCase();
      const isPDF = mime.includes('pdf') || name.endsWith('.pdf');
      const isDOCX = mime.includes('word') || mime.includes('officedocument.wordprocessingml') ||
                     name.endsWith('.docx') || name.endsWith('.doc');
      const isXLSX = mime.includes('excel') || mime.includes('spreadsheetml') ||
                     name.endsWith('.xlsx') || name.endsWith('.xls');
      const isImage = mime.startsWith('image/') || /\.(png|jpe?g|heic|heif|webp)$/i.test(name);
      const isText = mime.startsWith('text/') || /\.(txt|md|csv|rtf)$/i.test(name);

      if (!isPDF && !isDOCX && !isXLSX && !isImage && !isText) {
        Alert.alert(
          'Unsupported File',
          'Please pick a PDF, Word (.docx), Excel (.xlsx), text, or image file.'
        );
        return;
      }

      // Reject huge files early
      if (sizeMB > 25) {
        Alert.alert(
          'File Too Large',
          `This file is ${sizeMB.toFixed(1)} MB. Please pick a file under 25 MB or split it into smaller parts.`
        );
        return;
      }

      setStage('processing');
      setProgressStep({ phase: 'reading', pct: 10, label: `Reading "${asset.name}"...` });

      // Robust base64 read: try FileSystem first, fall back to fetch->blob->FileReader.
      const base64 = await readFileAsBase64(asset.uri);
      if (!base64) {
        throw new Error('Empty file content');
      }

      const fileType = isPDF ? 'pdf' : isDOCX ? 'docx' : isXLSX ? 'xlsx' : isImage ? 'image' : 'other';

      setFileInfo({ uri: asset.uri, base64, type: fileType, name: asset.name || 'Document' });
      setDocName(asset.name?.replace(/\.[^.]+$/, '') || '');
      setProgressStep({ phase: 'reading', pct: 30, label: 'File ready — review before analyzing' });
      setStage('preview');
    } catch (e: any) {
      console.warn('[vault-upload] pickFile error:', e?.message || e);
      H.error();
      Alert.alert(
        'Could not read file',
        e?.message ? `Reason: ${e.message}\n\nTip: try saving the file to "On My iPhone" or "Files" first.` :
        'Please try again. If this keeps happening, save the file to your Files app first and retry.'
      );
      setStage('pick');
    }
  }

  // Read any local URI as base64. Tries the fast FS API first, then falls back to
  // fetch+FileReader (works for content://, file://, ph:// and other tricky URIs).
  async function readFileAsBase64(uri: string): Promise<string> {
    // Decode URI in case the OS gave us percent-encoded spaces etc.
    const tryUris = [uri];
    try {
      const decoded = decodeURI(uri);
      if (decoded !== uri) tryUris.push(decoded);
    } catch {}

    for (const u of tryUris) {
      try {
        const b64 = await FileSystem.readAsStringAsync(u, {
          encoding: FileSystem.EncodingType.Base64,
        });
        if (b64 && b64.length > 0) return b64;
      } catch (err) {
        // continue to next strategy
      }
    }

    // Fallback: fetch the URI as a blob and convert via FileReader.
    try {
      const resp = await fetch(uri);
      const blob = await resp.blob();
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
        reader.onloadend = () => {
          const result = reader.result as string;
          // result is "data:<mime>;base64,<DATA>"
          const idx = result.indexOf('base64,');
          resolve(idx >= 0 ? result.slice(idx + 7) : result);
        };
        reader.readAsDataURL(blob);
      });
    } catch (err: any) {
      throw new Error(err?.message || 'File could not be opened');
    }
  }

  async function analyzeFile() {
    if (!fileInfo) return;
    H.press();
    setStage('processing');
    setError(null);
    setProgressStep({ phase: 'uploading', pct: 30, label: 'Uploading to AI...' });
    try {
      // Tick the progress bar while waiting on AI (no real upload progress with fetch JSON)
      const tickInterval = setInterval(() => {
        setProgressStep((prev) => {
          if (prev.phase !== 'analyzing' && prev.phase !== 'uploading') return prev;
          if (prev.phase === 'uploading' && prev.pct < 50) return { ...prev, pct: prev.pct + 5 };
          if (prev.phase === 'analyzing' && prev.pct < 70) return { ...prev, pct: prev.pct + 2 };
          return prev;
        });
      }, 600);

      // After short delay flip to 'analyzing' for visual feedback
      setTimeout(() => {
        setProgressStep((p) => p.phase === 'uploading'
          ? { phase: 'analyzing', pct: 55, label: 'GPT-4o reading document...' }
          : p);
      }, 1500);

      const result = await api.vaultAnalyze(fileInfo.base64, fileInfo.type, fileInfo.name, selectedDocType);
      clearInterval(tickInterval);

      setProgressStep({ phase: 'analyzing', pct: 90, label: 'Extracting key clauses...' });
      setAnalysisResult(result);
      if (!docName) {
        const typeLabel = DOC_TYPE_OPTIONS.find((o) => o.value === result.document_type)?.label || 'Document';
        setDocName(typeLabel);
      }
      setSelectedDocType(result.document_type || selectedDocType);
      H.success();
      setProgressStep({ phase: 'done', pct: 100, label: 'Analysis complete!' });
      // Brief pause to show success before flipping screens
      setTimeout(() => setStage('results'), 600);
    } catch (e: any) {
      H.error();
      const msg = e?.message || 'Analysis failed.';
      const isTooLarge = /too large|413|payload/i.test(msg);
      setError(isTooLarge
        ? 'This file is too large for AI analysis. Try a smaller file or split into parts.'
        : msg + ' Please try again with a clearer image or check the file format.');
      setStage('preview');
    }
  }

  function handleSaveToVault() {
    if (!docName.trim()) {
      Alert.alert('Name Required', 'Please give this document a name.');
      return;
    }
    if (!selectedFolder) {
      Alert.alert('Folder Required', 'Please pick a folder first — every document must live in one.');
      setFolderPickerVisible(true);
      return;
    }
    H.press();
    setStage('processing'); // switch to processing screen so user sees saving + saved states
    saveMutation.mutate({
      name: docName.trim(),
      document_type: analysisResult?.document_type || selectedDocType,
      original_filename: fileInfo?.name || '',
      file_type: fileInfo?.type || 'image',
      summary: analysisResult?.summary || '',
      extracted_text: analysisResult?.extracted_text || '',
      key_clauses: analysisResult?.key_clauses || [],
      parties: analysisResult?.parties || [],
      important_dates: analysisResult?.important_dates || [],
      financial_figures: analysisResult?.financial_figures || [],
      folder_id: selectedFolder.id,
    });
  }

  function handleUseInLetter() {
    if (!analysisResult) return;
    setScanResult({ ...analysisResult, image_uri: fileInfo?.uri });
    Alert.alert('Ready to Use', 'Select a complaint category on the Home screen to use this document in a letter.');
    router.push('/(tabs)');
  }

  // ─── PICK STAGE ─────────────────────────────────────────────────────────────
  if (stage === 'pick') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity testID="vault-upload-back" onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Add to Vault</Text>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView contentContainerStyle={styles.pickContainer}>
          <View style={styles.heroIcon}>
            <Ionicons name="cloud-upload" size={48} color={COLORS.primary} />
          </View>
          <Text style={styles.pickTitle}>Add a Document</Text>
          <Text style={styles.pickSubtitle}>Save legal documents to your vault for instant reuse in any complaint letter.</Text>

          <Text style={styles.pickSectionLabel}>DOCUMENT TYPE</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.docTypePicker}>
            {DOC_TYPE_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.value}
                testID={`doc-type-${opt.value}`}
                style={[styles.docTypePill, selectedDocType === opt.value && { backgroundColor: DOC_TYPE_COLORS[opt.value] + '44', borderColor: DOC_TYPE_COLORS[opt.value] }]}
                onPress={() => setSelectedDocType(opt.value)}
              >
                <Text style={[styles.docTypePillText, selectedDocType === opt.value && { color: DOC_TYPE_COLORS[opt.value] }]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={styles.pickSectionLabel}>UPLOAD FROM</Text>

          <TouchableOpacity testID="vault-camera-button" style={styles.sourceCard} onPress={pickCamera} activeOpacity={0.85}>
            <View style={[styles.sourceIcon, { backgroundColor: 'rgba(123,47,247,0.15)' }]}>
              <Ionicons name="camera" size={24} color={COLORS.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sourceTitle}>Camera Scan</Text>
              <Text style={styles.sourceSub}>Take a photo of a physical document</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
          </TouchableOpacity>

          <TouchableOpacity testID="vault-gallery-button" style={styles.sourceCard} onPress={pickGallery} activeOpacity={0.85}>
            <View style={[styles.sourceIcon, { backgroundColor: 'rgba(10,132,255,0.15)' }]}>
              <Ionicons name="images" size={24} color="#0A84FF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sourceTitle}>Photo Library</Text>
              <Text style={styles.sourceSub}>Select an existing photo or screenshot</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
          </TouchableOpacity>

          <TouchableOpacity testID="vault-file-button" style={styles.sourceCard} onPress={pickFile} activeOpacity={0.85}>
            <View style={[styles.sourceIcon, { backgroundColor: 'rgba(255,69,58,0.15)' }]}>
              <Ionicons name="document-text" size={24} color="#FF453A" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sourceTitle}>Upload File</Text>
              <Text style={styles.sourceSub}>PDF, Word (.docx), or Excel (.xlsx)</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
          </TouchableOpacity>

          <View style={styles.privacyNote}>
            <Ionicons name="shield-checkmark-outline" size={13} color={COLORS.success} />
            <Text style={styles.privacyNoteText}>Files are analysed by AI and never stored as raw files on our servers.</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ─── PREVIEW STAGE ──────────────────────────────────────────────────────────
  if (stage === 'preview') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => setStage('pick')} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Review Document</Text>
          <View style={{ width: 36 }} />
        </View>
        <ScrollView contentContainerStyle={styles.previewContainer}>
          {fileInfo?.type === 'image' ? (
            <Image source={{ uri: fileInfo.uri }} style={styles.previewImage} resizeMode="contain" />
          ) : (
            <View style={styles.filePreviewCard}>
              <Ionicons name="document-text" size={56} color={COLORS.primary} />
              <Text style={styles.filePreviewName}>{fileInfo?.name}</Text>
              <Text style={styles.filePreviewType}>{fileInfo?.type?.toUpperCase()} File</Text>
            </View>
          )}
          {error && (
            <View style={styles.errorBox}>
              <Ionicons name="warning-outline" size={16} color={COLORS.error} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}
          <TouchableOpacity testID="analyze-file-button" style={styles.primaryBtn} onPress={analyzeFile}>
            <Ionicons name="scan" size={20} color="#fff" />
            <Text style={styles.primaryBtnText}>Analyse with AI</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setStage('pick')}>
            <Text style={styles.secondaryBtnText}>Choose Different File</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ─── PROCESSING ─────────────────────────────────────────────────────────────
  if (stage === 'processing') {
    const steps: Array<{ key: string; label: string; min: number }> = [
      { key: 'reading', label: 'Reading file', min: 0 },
      { key: 'uploading', label: 'Uploading securely', min: 30 },
      { key: 'analyzing', label: 'AI extracting clauses', min: 50 },
      { key: 'done', label: 'Complete', min: 100 },
    ];
    const currentIdx = steps.findIndex((s) => s.key === progressStep.phase);
    const isDone = progressStep.phase === 'done';
    const isSaving = progressStep.phase === 'saving';
    const isSaved = progressStep.phase === 'saved';
    const sizeStr = fileSize > 0 ? ` · ${(fileSize / 1024 / 1024).toFixed(2)} MB` : '';

    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.processingContainer}>
          <View style={styles.processingIcon}>
            {isSaved
              ? <Ionicons name="checkmark-circle" size={68} color={COLORS.success} />
              : isDone
              ? <Ionicons name="sparkles" size={56} color={COLORS.primary} />
              : <ActivityIndicator size="large" color={COLORS.primary} />}
          </View>

          <Text style={styles.processingTitle}>
            {isSaved
              ? 'Saved to Vault!'
              : isSaving
              ? 'Saving to your vault...'
              : isDone
              ? 'Analysis Complete!'
              : progressStep.label || 'Working...'}
          </Text>

          {!isSaved && (
            <Text style={styles.processingSubtitle}>
              {fileInfo?.name || 'Document'}{sizeStr}
            </Text>
          )}

          {/* Progress bar */}
          {!isSaving && !isSaved && (
            <View style={styles.progressOuter}>
              <View style={[styles.progressInner, { width: `${progressStep.pct}%` }]} />
            </View>
          )}

          {/* Step indicators */}
          {!isSaving && !isSaved && (
            <View style={styles.stepsRow}>
              {steps.map((s, i) => {
                const reached = currentIdx >= i;
                const active = currentIdx === i;
                return (
                  <View key={s.key} style={styles.stepCol}>
                    <View
                      style={[
                        styles.stepDot,
                        reached && { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
                        active && { transform: [{ scale: 1.15 }] },
                      ]}
                    >
                      {reached && i < currentIdx
                        ? <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                        : active
                        ? <View style={styles.stepDotInner} />
                        : null}
                    </View>
                    <Text style={[styles.stepLabel, reached && { color: '#FFFFFF' }]} numberOfLines={1}>
                      {s.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {isSaved && (
            <TouchableOpacity
              testID="vault-saved-done-button"
              style={[styles.primaryBtn, { marginTop: 18 }]}
              onPress={() => router.back()}
              activeOpacity={0.85}
            >
              <Ionicons name="folder-outline" size={18} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>Back to Vault</Text>
            </TouchableOpacity>
          )}
        </View>
      </SafeAreaView>
    );
  }

  // ─── RESULTS ────────────────────────────────────────────────────────────────
  const typeColor = DOC_TYPE_COLORS[analysisResult?.document_type] || COLORS.primary;
  const typeLabel = DOC_TYPE_OPTIONS.find((o) => o.value === analysisResult?.document_type)?.label || 'Document';

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setStage('preview')} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Analysis Complete</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.resultsContainer} showsVerticalScrollIndicator={false}>
        <View style={[styles.resultTypeBadge, { borderColor: typeColor + '60' }]}>
          <View style={[styles.typeDot, { backgroundColor: typeColor }]} />
          <Text style={[styles.resultTypeText, { color: typeColor }]}>{typeLabel}</Text>
        </View>

        {analysisResult?.summary && (
          <Text style={styles.resultSummary}>{analysisResult.summary}</Text>
        )}

        {analysisResult?.key_clauses?.length > 0 && (
          <View style={styles.clausesCard}>
            <Text style={styles.clausesTitle}>Key Clauses Extracted</Text>
            {analysisResult.key_clauses.map((c: string, i: number) => (
              <View key={i} style={styles.clauseRow}>
                <View style={[styles.clauseNum, { backgroundColor: typeColor + '22' }]}>
                  <Text style={[styles.clauseNumText, { color: typeColor }]}>{i + 1}</Text>
                </View>
                <Text style={styles.clauseText}>{c}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={styles.nameCard}>
          <Text style={styles.nameLabel}>DOCUMENT NAME</Text>
          <TextInput
            testID="vault-doc-name-input"
            style={styles.nameInput}
            value={docName}
            onChangeText={setDocName}
            placeholder="e.g. My Tenancy Agreement 2024"
            placeholderTextColor={COLORS.textTertiary}
            autoCorrect={false}
          />
        </View>

        <View style={styles.nameCard}>
          <Text style={styles.nameLabel}>FOLDER</Text>
          <TouchableOpacity
            testID="pick-folder-button"
            style={styles.folderSelector}
            onPress={() => setFolderPickerVisible(true)}
            activeOpacity={0.85}
          >
            {selectedFolder ? (
              <>
                <View style={[styles.folderSelIcon, { backgroundColor: selectedFolder.color + '22' }]}>
                  <Ionicons name={selectedFolder.icon as any} size={18} color={selectedFolder.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.folderSelName}>{selectedFolder.name}</Text>
                  <Text style={styles.folderSelMeta}>Tap to change</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={COLORS.textTertiary} />
              </>
            ) : (
              <>
                <View style={[styles.folderSelIcon, { backgroundColor: 'rgba(123,47,247,0.15)' }]}>
                  <Ionicons name="folder-open-outline" size={18} color={COLORS.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.folderSelName, { color: COLORS.primary }]}>Choose a folder *</Text>
                  <Text style={styles.folderSelMeta}>Required — every document needs a home</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={COLORS.primary} />
              </>
            )}
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          testID="save-to-vault-button"
          style={[styles.primaryBtn, saveMutation.isPending && styles.btnDisabled]}
          onPress={handleSaveToVault}
          disabled={saveMutation.isPending}
          activeOpacity={0.85}
        >
          {saveMutation.isPending
            ? <ActivityIndicator color="#fff" />
            : <><Ionicons name="cloud-upload" size={20} color="#fff" /><Text style={styles.primaryBtnText}>Save to Vault</Text></>
          }
        </TouchableOpacity>

        <TouchableOpacity testID="use-in-letter-button" style={styles.secondaryBtnOutline} onPress={handleUseInLetter} activeOpacity={0.85}>
          <Ionicons name="create-outline" size={18} color={COLORS.primary} />
          <Text style={styles.secondaryBtnOutlineText}>Use in Letter Now</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.secondaryBtn} onPress={() => setStage('pick')}>
          <Text style={styles.secondaryBtnText}>Scan Another Document</Text>
        </TouchableOpacity>
      </ScrollView>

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
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  backBtn: { width: 36, height: 36, justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  // Pick
  pickContainer: { padding: 20, paddingBottom: 40 },
  heroIcon: { width: 88, height: 88, borderRadius: 22, backgroundColor: 'rgba(123,47,247,0.12)', alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 16 },
  pickTitle: { fontSize: 22, fontWeight: '700', color: '#FFFFFF', textAlign: 'center', marginBottom: 8 },
  pickSubtitle: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 20, marginBottom: 24 },
  pickSectionLabel: { fontSize: 11, fontWeight: '700', color: COLORS.textTertiary, letterSpacing: 1, marginBottom: 8 },
  docTypePicker: { marginBottom: 24 },
  docTypePill: {
    borderWidth: 1.5, borderColor: COLORS.border, borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 7, marginRight: 8,
  },
  docTypePillText: { fontSize: 13, color: COLORS.textSecondary, fontWeight: '600' },
  sourceCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    backgroundColor: COLORS.bgSecondary, borderRadius: 14, padding: 16, marginBottom: 10,
    borderWidth: 1, borderColor: COLORS.border,
  },
  sourceIcon: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sourceTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', marginBottom: 2 },
  sourceSub: { fontSize: 12, color: COLORS.textSecondary },
  privacyNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginTop: 16, backgroundColor: 'rgba(50,215,75,0.07)', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: 'rgba(50,215,75,0.2)' },
  privacyNoteText: { flex: 1, fontSize: 12, color: COLORS.textSecondary, lineHeight: 17 },
  // Preview
  previewContainer: { padding: 16, alignItems: 'center' },
  previewImage: { width: '100%', height: 360, borderRadius: 12, marginBottom: 16 },
  filePreviewCard: { width: '100%', alignItems: 'center', backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 32, marginBottom: 20, borderWidth: 1, borderColor: COLORS.border },
  filePreviewName: { fontSize: 16, fontWeight: '600', color: '#FFFFFF', marginTop: 12, textAlign: 'center' },
  filePreviewType: { fontSize: 12, color: COLORS.textSecondary, marginTop: 4 },
  errorBox: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: 'rgba(255,69,58,0.1)', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: 'rgba(255,69,58,0.3)', width: '100%', marginBottom: 16 },
  errorText: { flex: 1, fontSize: 13, color: COLORS.error, lineHeight: 18 },
  // Processing
  processingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  processingIcon: {
    width: 100, height: 100, borderRadius: 28,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 22,
  },
  processingTitle: { fontSize: 22, fontWeight: '700', color: '#FFFFFF', marginTop: 0, marginBottom: 8, textAlign: 'center' },
  processingSubtitle: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 22, paddingHorizontal: 12 },
  progressOuter: {
    width: '100%', height: 8, borderRadius: 4,
    backgroundColor: COLORS.bgSecondary, overflow: 'hidden', marginBottom: 22,
  },
  progressInner: { height: '100%', backgroundColor: COLORS.primary, borderRadius: 4 },
  stepsRow: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', paddingHorizontal: 4 },
  stepCol: { alignItems: 'center', flex: 1 },
  stepDot: {
    width: 24, height: 24, borderRadius: 12,
    borderWidth: 2, borderColor: COLORS.border,
    backgroundColor: COLORS.bgSecondary,
    alignItems: 'center', justifyContent: 'center', marginBottom: 6,
  },
  stepDotInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' },
  stepLabel: { fontSize: 10, color: COLORS.textTertiary, fontWeight: '600', textAlign: 'center' },
  // Results
  resultsContainer: { padding: 16, paddingBottom: 40 },
  resultTypeBadge: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, alignSelf: 'flex-start', marginBottom: 14 },
  typeDot: { width: 8, height: 8, borderRadius: 4 },
  resultTypeText: { fontSize: 13, fontWeight: '700' },
  resultSummary: { fontSize: 14, color: COLORS.textSecondary, lineHeight: 22, marginBottom: 16 },
  clausesCard: { backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: COLORS.border },
  clausesTitle: { fontSize: 12, fontWeight: '700', color: COLORS.textTertiary, letterSpacing: 0.5, marginBottom: 12, textTransform: 'uppercase' },
  clauseRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  clauseNum: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 },
  clauseNumText: { fontSize: 11, fontWeight: '700' },
  clauseText: { flex: 1, fontSize: 13, color: '#FFFFFF', lineHeight: 19 },
  nameCard: { backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 14, marginBottom: 20, borderWidth: 1, borderColor: COLORS.border },
  nameLabel: { fontSize: 11, fontWeight: '700', color: COLORS.textTertiary, letterSpacing: 0.5, marginBottom: 8 },
  nameInput: { color: '#FFFFFF', fontSize: 15, borderBottomWidth: 1, borderBottomColor: COLORS.border, paddingBottom: 6 },
  folderSelector: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6,
  },
  folderSelIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  folderSelName: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  folderSelMeta: { fontSize: 11, color: COLORS.textSecondary, marginTop: 1 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: COLORS.primary, borderRadius: 14, paddingVertical: 16, width: '100%', marginBottom: 10 },
  btnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondaryBtnOutline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: COLORS.primary, borderRadius: 14, paddingVertical: 14, width: '100%', marginBottom: 10 },
  secondaryBtnOutlineText: { color: COLORS.primary, fontSize: 15, fontWeight: '700' },
  secondaryBtn: { paddingVertical: 14, alignItems: 'center', width: '100%' },
  secondaryBtnText: { color: COLORS.textSecondary, fontSize: 14 },
});
