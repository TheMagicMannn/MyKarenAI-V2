import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, Modal, StyleSheet, FlatList,
  ActivityIndicator, TextInput, KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { COLORS } from '../constants';

export type Folder = {
  id: string;
  name: string;
  icon: string;
  color: string;
  is_preset: boolean;
  preset_key?: string | null;
  document_count: number;
  created_at: string;
};

type Props = {
  visible: boolean;
  onClose: () => void;
  onPick: (folder: Folder) => void;
  initialFolderId?: string | null;
  /** Suggest a preset folder by key based on document_type, e.g. "lease" */
  suggestPresetKey?: string | null;
};

export default function FolderPicker({ visible, onClose, onPick, initialFolderId, suggestPresetKey }: Props) {
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');

  const { data: folders, isLoading } = useQuery({
    queryKey: ['folders'],
    queryFn: api.getFolders,
    enabled: visible,
  });

  const createMutation = useMutation({
    mutationFn: (name: string) => api.createFolder(name, 'folder', '#5AC8FA'),
    onSuccess: (folder) => {
      qc.invalidateQueries({ queryKey: ['folders'] });
      setNewName('');
      setShowCreate(false);
      onPick(folder);
    },
    onError: (e: any) => Alert.alert('Error', e.message || 'Could not create folder'),
  });

  function handleCreateConfirm() {
    if (!newName.trim()) {
      Alert.alert('Name required', 'Please enter a folder name.');
      return;
    }
    createMutation.mutate(newName.trim());
  }

  // Sort: suggested-first, presets in order, then custom
  const sortedFolders = React.useMemo(() => {
    if (!folders) return [];
    return [...folders].sort((a, b) => {
      if (suggestPresetKey) {
        if (a.preset_key === suggestPresetKey) return -1;
        if (b.preset_key === suggestPresetKey) return 1;
      }
      return 0;
    });
  }, [folders, suggestPresetKey]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Choose Folder</Text>
              <Text style={styles.sub}>Where should this document live?</Text>
            </View>
            <TouchableOpacity testID="folder-picker-close" onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={26} color={COLORS.textSecondary} />
            </TouchableOpacity>
          </View>

          {isLoading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={COLORS.primary} />
            </View>
          ) : (
            <FlatList
              testID="folder-picker-list"
              data={sortedFolders}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.list}
              ListHeaderComponent={
                suggestPresetKey ? (
                  <Text style={styles.listHeader}>SUGGESTED FOLDER FIRST</Text>
                ) : null
              }
              ListFooterComponent={
                showCreate ? (
                  <View style={styles.createRow}>
                    <View style={[styles.folderIcon, { backgroundColor: COLORS.primary + '22' }]}>
                      <Ionicons name="add" size={20} color={COLORS.primary} />
                    </View>
                    <TextInput
                      testID="new-folder-name-input"
                      style={styles.createInput}
                      value={newName}
                      onChangeText={setNewName}
                      placeholder="e.g. 10 Maple St Lease"
                      placeholderTextColor={COLORS.textTertiary}
                      autoFocus
                      onSubmitEditing={handleCreateConfirm}
                    />
                    <TouchableOpacity
                      testID="confirm-new-folder"
                      style={styles.createBtn}
                      onPress={handleCreateConfirm}
                      disabled={createMutation.isPending}
                    >
                      {createMutation.isPending
                        ? <ActivityIndicator size="small" color="#fff" />
                        : <Text style={styles.createBtnText}>Create</Text>
                      }
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    testID="show-create-folder-button"
                    style={styles.addFolderRow}
                    onPress={() => setShowCreate(true)}
                    activeOpacity={0.85}
                  >
                    <View style={[styles.folderIcon, { backgroundColor: 'rgba(123,47,247,0.15)' }]}>
                      <Ionicons name="add-circle-outline" size={22} color={COLORS.primary} />
                    </View>
                    <Text style={styles.addFolderText}>Create new folder</Text>
                  </TouchableOpacity>
                )
              }
              renderItem={({ item }) => {
                const selected = item.id === initialFolderId;
                const isSuggested = item.preset_key === suggestPresetKey;
                return (
                  <TouchableOpacity
                    testID={`folder-pick-${item.id}`}
                    style={[
                      styles.folderRow,
                      selected && { borderColor: item.color, backgroundColor: item.color + '15' },
                      isSuggested && { borderColor: item.color },
                    ]}
                    onPress={() => onPick(item)}
                    activeOpacity={0.85}
                  >
                    <View style={[styles.folderIcon, { backgroundColor: item.color + '22' }]}>
                      <Ionicons name={item.icon as any} size={22} color={item.color} />
                    </View>
                    <View style={styles.folderInfo}>
                      <View style={styles.folderNameRow}>
                        <Text style={styles.folderName} numberOfLines={1}>{item.name}</Text>
                        {isSuggested && (
                          <View style={[styles.suggestPill, { backgroundColor: item.color + '33' }]}>
                            <Text style={[styles.suggestPillText, { color: item.color }]}>SUGGESTED</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.folderMeta}>
                        {item.document_count} document{item.document_count !== 1 ? 's' : ''}
                        {item.is_preset ? ' · Built-in' : ''}
                      </Text>
                    </View>
                    {selected && (
                      <Ionicons name="checkmark-circle" size={22} color={item.color} />
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: COLORS.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingTop: 8, maxHeight: '85%',
  },
  handle: {
    alignSelf: 'center', width: 40, height: 4,
    backgroundColor: COLORS.border, borderRadius: 2, marginBottom: 8,
  },
  header: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  title: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  sub: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  center: { padding: 60, alignItems: 'center' },
  list: { padding: 16, paddingBottom: 32 },
  listHeader: {
    fontSize: 11, fontWeight: '700', color: COLORS.textTertiary,
    letterSpacing: 1, marginBottom: 8,
  },
  folderRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 14,
    borderWidth: 1.5, borderColor: COLORS.border, marginBottom: 8,
  },
  folderIcon: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  folderInfo: { flex: 1 },
  folderNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  folderName: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', flexShrink: 1 },
  folderMeta: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },
  suggestPill: { borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  suggestPillText: { fontSize: 9, fontWeight: '700', letterSpacing: 0.5 },
  addFolderRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12,
    borderWidth: 1.5, borderStyle: 'dashed', borderColor: COLORS.primary,
    backgroundColor: 'rgba(123,47,247,0.05)', marginTop: 8,
  },
  addFolderText: { flex: 1, fontSize: 14, color: COLORS.primary, fontWeight: '700' },
  createRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12,
    backgroundColor: COLORS.bgSecondary, borderWidth: 1, borderColor: COLORS.primary, marginTop: 8,
  },
  createInput: {
    flex: 1, color: '#FFFFFF', fontSize: 14,
    paddingVertical: 8,
  },
  createBtn: {
    backgroundColor: COLORS.primary, borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 8, minWidth: 70, alignItems: 'center',
  },
  createBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
});
