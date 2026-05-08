import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, SafeAreaView,
  ScrollView, Share, Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { ActivityIndicator } from 'react-native';
import { api } from '../../src/api/client';
import { COLORS, CATEGORY_COLORS, CATEGORY_LABELS } from '../../src/constants';

export default function LetterPreviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [copied, setCopied] = useState(false);

  const { data: letter, isLoading, error } = useQuery({
    queryKey: ['letter', id],
    queryFn: () => api.getLetter(id!),
    enabled: !!id,
  });

  async function handleCopy() {
    if (!letter) return;
    await Clipboard.setStringAsync(letter.letter_text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleShare() {
    if (!letter) return;
    await Share.share({
      message: letter.letter_text,
      title: letter.title,
    });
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
          testID="history-nav-button"
          style={styles.actionBtn}
          onPress={() => router.push('/(tabs)/history')}
          activeOpacity={0.8}
        >
          <Ionicons name="folder-outline" size={18} color="#FFFFFF" />
          <Text style={styles.actionText}>History</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={[styles.categoryTag, { backgroundColor: catColor + '22' }]}>
          <View style={[styles.categoryDot, { backgroundColor: catColor }]} />
          <Text style={[styles.categoryText, { color: catColor }]}>
            {CATEGORY_LABELS[letter.category] || letter.category}
          </Text>
        </View>

        <View style={styles.letterCard} testID="letter-content">
          <Text style={styles.letterText} selectable>{letter.letter_text}</Text>
        </View>

        <View style={styles.disclaimerBox}>
          <Ionicons name="shield-outline" size={14} color={COLORS.textTertiary} />
          <Text style={styles.disclaimerText}>
            MyKaren is a self-help tool, not a law firm. This letter is not legal advice. Consult a qualified lawyer for your specific situation.
          </Text>
        </View>

        <View style={styles.tipsCard}>
          <Text style={styles.tipsTitle}>Next Steps</Text>
          <Text style={styles.tipItem}>1. Review and personalise the letter with your specific details</Text>
          <Text style={styles.tipItem}>2. Send via recorded/tracked mail or email</Text>
          <Text style={styles.tipItem}>3. Keep a copy for your records</Text>
          <Text style={styles.tipItem}>4. Follow up if no response within 14 days</Text>
        </View>
      </ScrollView>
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
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: '#FFFFFF', marginHorizontal: 8 },
  actionBar: {
    flexDirection: 'row', backgroundColor: COLORS.bgSecondary,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, gap: 6 },
  actionText: { fontSize: 13, fontWeight: '600', color: '#FFFFFF' },
  actionDivider: { width: 1, backgroundColor: COLORS.border },
  scroll: { padding: 16, paddingBottom: 40 },
  categoryTag: {
    flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start',
    borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, marginBottom: 16, gap: 6,
  },
  categoryDot: { width: 8, height: 8, borderRadius: 4 },
  categoryText: { fontSize: 13, fontWeight: '600' },
  letterCard: {
    backgroundColor: '#FFFFFF', borderRadius: 12, padding: 20, marginBottom: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15, shadowRadius: 6, elevation: 4,
  },
  letterText: {
    fontSize: 14, color: '#1A1A2E', lineHeight: 22,
    fontFamily: Platform.OS === 'ios' ? 'Courier New' : 'monospace',
  },
  disclaimerBox: {
    flexDirection: 'row', gap: 6, alignItems: 'flex-start',
    backgroundColor: COLORS.bgTertiary, borderRadius: 10, padding: 12, marginBottom: 16,
  },
  disclaimerText: { flex: 1, fontSize: 11, color: COLORS.textTertiary, lineHeight: 16 },
  tipsCard: {
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 16,
    borderWidth: 1, borderColor: COLORS.border,
  },
  tipsTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', marginBottom: 12 },
  tipItem: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 20, marginBottom: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  loadingText: { marginTop: 16, color: COLORS.textSecondary, fontSize: 14 },
  errorText: { marginTop: 12, fontSize: 16, fontWeight: '600', color: '#FFFFFF' },
  backFallback: {
    marginTop: 16, backgroundColor: COLORS.primary,
    borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12,
  },
  backFallbackText: { color: '#FFFFFF', fontWeight: '700' },
});
