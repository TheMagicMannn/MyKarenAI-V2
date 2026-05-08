import React, { useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  SafeAreaView, ActivityIndicator, RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../src/api/client';
import { COLORS, CATEGORY_COLORS, CATEGORY_LABELS } from '../../src/constants';

type HistoryItem = {
  id: string;
  category: string;
  title: string;
  letter_text: string;
  created_at: string;
  form_data: Record<string, string>;
};

function formatDate(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

export default function HistoryScreen() {
  const router = useRouter();
  const { data, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ['history'],
    queryFn: () => api.getHistory(),
    retry: 1,
  });

  const renderItem = useCallback(({ item }: { item: HistoryItem }) => {
    const color = CATEGORY_COLORS[item.category] || COLORS.primary;
    const preview = item.letter_text.slice(0, 90).replace(/\n/g, ' ');

    return (
      <TouchableOpacity
        testID={`history-item-${item.id}`}
        style={styles.item}
        onPress={() => router.push(`/letter/${item.id}`)}
        activeOpacity={0.8}
      >
        <View style={[styles.categoryDot, { backgroundColor: color }]} />
        <View style={styles.itemContent}>
          <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
          <Text style={styles.itemMeta}>
            {CATEGORY_LABELS[item.category] || item.category} · {formatDate(item.created_at)}
          </Text>
          <Text style={styles.itemPreview} numberOfLines={2}>{preview}...</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
      </TouchableOpacity>
    );
  }, []);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <View style={styles.logoIcon}>
          <Ionicons name="document-text" size={18} color={COLORS.primary} />
        </View>
        <Text style={styles.headerTitle}>Letter History</Text>
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={48} color={COLORS.textTertiary} />
          <Text style={styles.emptyText}>Couldn't load history</Text>
          <TouchableOpacity testID="retry-history-button" style={styles.retryBtn} onPress={() => refetch()}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : !data || data.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="document-outline" size={64} color={COLORS.textTertiary} />
          <Text style={styles.emptyTitle}>No Letters Yet</Text>
          <Text style={styles.emptyText}>Generate your first complaint letter from the Home tab</Text>
        </View>
      ) : (
        <FlatList
          testID="history-list"
          data={data}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={COLORS.primary} />
          }
        />
      )}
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF', marginTop: 16, marginBottom: 8 },
  emptyText: { fontSize: 14, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 20 },
  retryBtn: {
    marginTop: 16, backgroundColor: COLORS.primary,
    borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12,
  },
  retryText: { color: '#FFFFFF', fontWeight: '700' },
  list: { padding: 16 },
  item: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: COLORS.bgSecondary, borderRadius: 14,
    padding: 16, marginBottom: 10,
    borderWidth: 1, borderColor: COLORS.border,
  },
  categoryDot: { width: 4, height: '80%', borderRadius: 2, marginRight: 12, alignSelf: 'center' },
  itemContent: { flex: 1, marginRight: 8 },
  itemTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', marginBottom: 3 },
  itemMeta: { fontSize: 12, color: COLORS.textSecondary, marginBottom: 4 },
  itemPreview: { fontSize: 13, color: COLORS.textTertiary, lineHeight: 18 },
});
