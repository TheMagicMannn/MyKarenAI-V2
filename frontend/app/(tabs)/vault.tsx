import React, { useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, SafeAreaView,
  ActivityIndicator, RefreshControl, Alert, Modal, TextInput, ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../src/api/client';
import { useScannerStore } from '../../src/store/scannerStore';
import { COLORS } from '../../src/constants';

const DOC_TYPE_LABELS: Record<string, string> = {
  custody_order: 'Custody Order',
  lease_agreement: 'Lease Agreement',
  insurance_policy: 'Insurance Policy',
  employment_contract: 'Employment Contract',
  receipt: 'Receipt / Invoice',
  legal_notice: 'Legal Notice',
  other: 'Document',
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
const FILE_TYPE_ICONS: Record<string, string> = {
  pdf: 'document-text',
  docx: 'document',
  xlsx: 'grid',
  image: 'camera',
};

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return ''; }
}

type VaultDoc = {
  id: string; name: string; document_type: string; original_filename: string;
  file_type: string; summary: string; extracted_text: string; key_clauses: string[];
  parties: string[]; important_dates: string[]; financial_figures: string[]; created_at: string;
};

export default function VaultScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const setScanResult = useScannerStore((s) => s.setScanResult);
  const [renameDoc, setRenameDoc] = useState<VaultDoc | null>(null);
  const [renameText, setRenameText] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null); // null = All
  const [searchQuery, setSearchQuery] = useState('');

  const { data: folders } = useQuery({
    queryKey: ['folders'],
    queryFn: api.getFolders,
    retry: 1,
  });

  const { data: docs, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ['vault', activeFolderId || 'all'],
    queryFn: () => api.getVaultDocuments(activeFolderId || undefined),
    retry: 1,
  });

  // Apply client-side search filter
  const filteredDocs = React.useMemo(() => {
    if (!docs) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter((d: any) => {
      const haystack = [
        d.name,
        d.summary,
        d.original_filename,
        d.document_type,
        ...(d.parties || []),
        ...(d.key_clauses || []),
        ...(d.important_dates || []),
        ...(d.financial_figures || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [docs, searchQuery]);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteVaultDocument(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vault'] }),
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.renameVaultDocument(id, name),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vault'] }); setRenameDoc(null); },
  });

  function handleDelete(doc: VaultDoc) {
    Alert.alert('Delete Document', `Remove "${doc.name}" from your vault?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteMutation.mutate(doc.id) },
    ]);
  }

  function handleRename(doc: VaultDoc) {
    setRenameText(doc.name);
    setRenameDoc(doc);
  }

  const renderItem = useCallback(({ item }: { item: VaultDoc }) => {
    const color = DOC_TYPE_COLORS[item.document_type] || COLORS.primary;
    const fileIcon = FILE_TYPE_ICONS[item.file_type] || 'document';
    const isExpanded = expandedId === item.id;

    return (
      <View style={styles.card}>
        <TouchableOpacity
          testID={`vault-doc-${item.id}`}
          onPress={() => setExpandedId(isExpanded ? null : item.id)}
          activeOpacity={0.85}
        >
          <View style={styles.cardHeader}>
            <View style={[styles.docIcon, { backgroundColor: color + '22' }]}>
              <Ionicons name={fileIcon as any} size={20} color={color} />
            </View>
            <View style={styles.cardInfo}>
              <Text style={styles.docName} numberOfLines={1}>{item.name}</Text>
              <View style={styles.metaRow}>
                <View style={[styles.typePill, { backgroundColor: color + '22' }]}>
                  <Text style={[styles.typePillText, { color }]}>{DOC_TYPE_LABELS[item.document_type] || 'Document'}</Text>
                </View>
                <Text style={styles.dateText}>{formatDate(item.created_at)}</Text>
              </View>
            </View>
            <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={COLORS.textTertiary} />
          </View>
        </TouchableOpacity>

        {isExpanded && (
          <View style={styles.cardExpanded}>
            {item.summary ? (
              <Text style={styles.summaryText}>{item.summary}</Text>
            ) : null}

            {item.key_clauses?.length > 0 && (
              <View style={styles.clausesList}>
                <Text style={styles.clausesTitle}>Key Clauses</Text>
                {item.key_clauses.slice(0, 4).map((c, i) => (
                  <View key={i} style={styles.clauseRow}>
                    <View style={[styles.clauseBullet, { backgroundColor: color }]} />
                    <Text style={styles.clauseText} numberOfLines={2}>{c}</Text>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.cardActions}>
              <TouchableOpacity
                testID={`use-vault-doc-${item.id}`}
                style={[styles.actionBtn, { borderColor: color }]}
                onPress={() => {
                  setScanResult({
                    document_type: item.document_type,
                    extracted_text: item.extracted_text,
                    key_clauses: item.key_clauses,
                    parties: item.parties,
                    important_dates: item.important_dates,
                    financial_figures: item.financial_figures,
                    summary: item.summary,
                  });
                  Alert.alert(
                    'Document Ready ✓',
                    `"${item.name}" will be auto-attached to your next letter. Choose a complaint category from the Home tab.`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Pick Category', onPress: () => router.push('/(tabs)') },
                    ]
                  );
                }}
                activeOpacity={0.8}
              >
                <Ionicons name="create-outline" size={14} color={color} />
                <Text style={[styles.actionBtnText, { color }]}>Use in Letter</Text>
              </TouchableOpacity>

              <TouchableOpacity
                testID={`rename-vault-doc-${item.id}`}
                style={styles.actionBtnGhost}
                onPress={() => handleRename(item)}
              >
                <Ionicons name="pencil-outline" size={14} color={COLORS.textSecondary} />
                <Text style={styles.actionBtnGhostText}>Rename</Text>
              </TouchableOpacity>

              <TouchableOpacity
                testID={`delete-vault-doc-${item.id}`}
                style={styles.actionBtnGhost}
                onPress={() => handleDelete(item)}
              >
                {deleteMutation.isPending ? (
                  <ActivityIndicator size="small" color={COLORS.error} />
                ) : (
                  <Ionicons name="trash-outline" size={14} color={COLORS.error} />
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    );
  }, [expandedId, deleteMutation.isPending]);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.logoIcon}>
            <Ionicons name="folder" size={18} color={COLORS.primary} />
          </View>
          <View>
            <Text style={styles.headerTitle}>Document Vault</Text>
            <Text style={styles.headerSub}>
              {searchQuery
                ? `${filteredDocs.length} match${filteredDocs.length !== 1 ? 'es' : ''} for "${searchQuery}"`
                : `${docs?.length ?? 0} saved document${docs?.length !== 1 ? 's' : ''}`}
            </Text>
          </View>
        </View>
        <TouchableOpacity
          testID="add-vault-document-button"
          style={styles.addBtn}
          onPress={() => router.push('/vault-upload')}
          activeOpacity={0.8}
        >
          <Ionicons name="add" size={22} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <View style={styles.searchBar}>
        <Ionicons name="search" size={16} color={COLORS.textTertiary} />
        <TextInput
          testID="vault-search-input"
          style={styles.searchInput}
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search docs by name, party, clause…"
          placeholderTextColor={COLORS.textTertiary}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
        />
        {!!searchQuery && (
          <TouchableOpacity
            testID="vault-search-clear"
            onPress={() => setSearchQuery('')}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="close-circle" size={18} color={COLORS.textTertiary} />
          </TouchableOpacity>
        )}
      </View>

      {!!folders?.length && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.folderChipsRow}
          style={styles.folderChipsContainer}
        >
          <TouchableOpacity
            testID="folder-chip-all"
            onPress={() => setActiveFolderId(null)}
            style={[styles.chip, !activeFolderId && styles.chipActive]}
            activeOpacity={0.85}
          >
            <Ionicons name="albums" size={14} color={!activeFolderId ? '#FFFFFF' : COLORS.textSecondary} />
            <Text style={[styles.chipText, !activeFolderId && styles.chipTextActive]}>All</Text>
          </TouchableOpacity>
          {folders.map((f) => {
            const active = activeFolderId === f.id;
            return (
              <TouchableOpacity
                testID={`folder-chip-${f.id}`}
                key={f.id}
                onPress={() => setActiveFolderId(f.id)}
                style={[
                  styles.chip,
                  active && { backgroundColor: f.color, borderColor: f.color },
                ]}
                activeOpacity={0.85}
              >
                <Ionicons name={f.icon as any} size={14} color={active ? '#FFFFFF' : f.color} />
                <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                  {f.name}
                </Text>
                {f.document_count > 0 && (
                  <View style={[styles.chipCount, active && { backgroundColor: 'rgba(255,255,255,0.25)' }]}>
                    <Text style={[styles.chipCountText, active && { color: '#FFFFFF' }]}>{f.document_count}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            testID="folder-chip-unfiled"
            onPress={() => setActiveFolderId('unfiled')}
            style={[styles.chip, activeFolderId === 'unfiled' && styles.chipActive]}
            activeOpacity={0.85}
          >
            <Ionicons name="ellipsis-horizontal-circle-outline" size={14} color={activeFolderId === 'unfiled' ? '#FFFFFF' : COLORS.textSecondary} />
            <Text style={[styles.chipText, activeFolderId === 'unfiled' && styles.chipTextActive]}>Unfiled</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={48} color={COLORS.textTertiary} />
          <Text style={styles.emptyText}>Couldn't load vault</Text>
          <TouchableOpacity testID="retry-vault-button" style={styles.retryBtn} onPress={() => refetch()}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : !filteredDocs?.length ? (
        <View style={styles.center}>
          <View style={styles.emptyIcon}>
            <Ionicons
              name={searchQuery ? 'search-outline' : 'folder-open-outline'}
              size={56}
              color={COLORS.textTertiary}
            />
          </View>
          <Text style={styles.emptyTitle}>
            {searchQuery
              ? 'No matches'
              : activeFolderId ? 'No documents in this folder' : 'Vault is Empty'}
          </Text>
          <Text style={styles.emptyText}>
            {searchQuery
              ? `Nothing matches "${searchQuery}". Try a different name, party, or clause.`
              : activeFolderId
              ? 'Upload a document and pick this folder, or pick "All" above to see everything.'
              : 'Save lease agreements, custody orders, insurance policies and other documents to reuse them in any complaint letter.'}
          </Text>
          {!searchQuery && (
            <TouchableOpacity
              testID="add-first-vault-doc-button"
              style={styles.emptyAddBtn}
              onPress={() => router.push('/vault-upload')}
              activeOpacity={0.85}
            >
              <Ionicons name="cloud-upload-outline" size={18} color="#FFFFFF" />
              <Text style={styles.emptyAddText}>
                {activeFolderId ? 'Add Document' : 'Add Your First Document'}
              </Text>
            </TouchableOpacity>
          )}
          {searchQuery && (
            <TouchableOpacity
              testID="vault-clear-search-from-empty"
              style={styles.emptyAddBtn}
              onPress={() => setSearchQuery('')}
              activeOpacity={0.85}
            >
              <Ionicons name="close-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.emptyAddText}>Clear Search</Text>
            </TouchableOpacity>
          )}
          {!activeFolderId && !searchQuery && (
            <View style={styles.supportedTypes}>
              {['PDF', 'DOCX', 'XLSX', 'Photo/Scan'].map((t) => (
                <View key={t} style={styles.typePillSmall}>
                  <Text style={styles.typePillSmallText}>{t}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : (
        <FlatList
          testID="vault-documents-list"
          data={filteredDocs}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={COLORS.primary} />}
        />
      )}

      {/* Rename Modal */}
      <Modal visible={!!renameDoc} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Rename Document</Text>
            <TextInput
              testID="rename-input"
              style={styles.modalInput}
              value={renameText}
              onChangeText={setRenameText}
              autoFocus
              placeholderTextColor={COLORS.textTertiary}
              placeholder="Document name"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setRenameDoc(null)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="confirm-rename-button"
                style={styles.modalConfirm}
                onPress={() => renameDoc && renameMutation.mutate({ id: renameDoc.id, name: renameText })}
                disabled={renameMutation.isPending}
              >
                {renameMutation.isPending
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={styles.modalConfirmText}>Save</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoIcon: {
    width: 38, height: 38, borderRadius: 10,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  headerSub: { fontSize: 11, color: COLORS.textSecondary, marginTop: 1 },
  addBtn: {
    width: 40, height: 40, borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 12, borderWidth: 1, borderColor: COLORS.border,
    marginHorizontal: 16, marginTop: 12, marginBottom: 4,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  searchInput: {
    flex: 1, color: '#FFFFFF', fontSize: 14, paddingVertical: 0,
  },
  folderChipsContainer: {
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
    flexGrow: 0,
  },
  folderChipsRow: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: COLORS.bgSecondary, borderRadius: 20,
    borderWidth: 1, borderColor: COLORS.border,
    paddingHorizontal: 12, paddingVertical: 7,
    maxWidth: 180,
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 12, color: COLORS.textSecondary, fontWeight: '600' },
  chipTextActive: { color: '#FFFFFF' },
  chipCount: {
    backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 8,
    paddingHorizontal: 6, paddingVertical: 1, marginLeft: 4,
  },
  chipCountText: { fontSize: 10, fontWeight: '700', color: COLORS.textSecondary },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyIcon: {
    width: 96, height: 96, borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 16,
  },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: '#FFFFFF', marginBottom: 8 },
  emptyText: { fontSize: 14, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 22, marginBottom: 24 },
  emptyAddBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: COLORS.primary, borderRadius: 14,
    paddingHorizontal: 24, paddingVertical: 14, marginBottom: 16,
  },
  emptyAddText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  supportedTypes: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' },
  typePillSmall: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: COLORS.border,
  },
  typePillSmallText: { fontSize: 11, color: COLORS.textSecondary, fontWeight: '600' },
  retryBtn: { backgroundColor: COLORS.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12, marginTop: 16 },
  retryText: { color: '#FFFFFF', fontWeight: '700' },
  list: { padding: 16, paddingBottom: 24 },
  card: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 14,
    borderWidth: 1, borderColor: COLORS.border, marginBottom: 10, overflow: 'hidden',
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  docIcon: { width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  cardInfo: { flex: 1 },
  docName: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', marginBottom: 4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  typePill: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  typePillText: { fontSize: 11, fontWeight: '700' },
  dateText: { fontSize: 11, color: COLORS.textTertiary },
  cardExpanded: { borderTopWidth: 1, borderTopColor: COLORS.border, padding: 14 },
  summaryText: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 20, marginBottom: 12 },
  clausesList: { marginBottom: 14 },
  clausesTitle: { fontSize: 11, fontWeight: '700', color: COLORS.textTertiary, letterSpacing: 0.5, marginBottom: 8, textTransform: 'uppercase' },
  clauseRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 6 },
  clauseBullet: { width: 6, height: 6, borderRadius: 3, marginTop: 7, flexShrink: 0 },
  clauseText: { flex: 1, fontSize: 12, color: '#FFFFFF', lineHeight: 18 },
  cardActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  actionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: 1.5, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 6, flex: 1, justifyContent: 'center',
  },
  actionBtnText: { fontSize: 12, fontWeight: '700' },
  actionBtnGhost: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6,
  },
  actionBtnGhostText: { fontSize: 12, color: COLORS.textSecondary },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: COLORS.bgSecondary, borderRadius: 16, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF', marginBottom: 16 },
  modalInput: {
    backgroundColor: COLORS.bg, borderRadius: 10,
    borderWidth: 1, borderColor: COLORS.border,
    padding: 14, color: '#FFFFFF', fontSize: 15, marginBottom: 16,
  },
  modalActions: { flexDirection: 'row', gap: 10 },
  modalCancel: { flex: 1, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  modalCancelText: { color: COLORS.textSecondary, fontWeight: '600' },
  modalConfirm: { flex: 1, backgroundColor: COLORS.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  modalConfirmText: { color: '#FFFFFF', fontWeight: '700' },
});
