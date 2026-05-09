import React, { useRef, useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList,
  SafeAreaView, Animated, StatusBar, Image, Modal,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { COLORS, CATEGORY_COLORS, CATEGORY_ICONS, CATEGORY_LABELS } from '../../src/constants';
import { api } from '../../src/api/client';
import H from '../../src/utils/haptics';

type Category = {
  key: string;
  icon: string;
  color: string;
  label: string;
  desc: string;
  isPremium: boolean;
};

const CATEGORIES: Category[] = [
  { key: 'flight', icon: 'airplane', color: '#FF453A', label: 'Flight Issues', desc: 'Delays, cancellations, lost bags', isPremium: false },
  { key: 'landlord', icon: 'home', color: '#0A84FF', label: 'Landlord / Repairs', desc: 'Repairs, deposits, lease', isPremium: false },
  { key: 'product', icon: 'cube', color: '#FF9F0A', label: 'Faulty Product', desc: 'Refunds, warranty, recalls', isPremium: false },
  { key: 'custody', icon: 'people', color: '#BF5AF2', label: 'Custody Copilot', desc: 'Co-parenting & custody help', isPremium: true },
  { key: 'work', icon: 'briefcase', color: '#9898A0', label: 'Work Issue', desc: 'Wages, harassment, leave', isPremium: false },
  { key: 'insurance', icon: 'shield', color: '#32D74B', label: 'Insurance Denial', desc: 'Health, auto, home claims', isPremium: true },
  { key: 'banned', icon: 'close-circle', color: '#FFD60A', label: 'Banned from Service', desc: 'Account closures, bans', isPremium: true },
  { key: 'other', icon: 'help-circle', color: '#5AC8FA', label: 'Other Dispute', desc: 'Anything else, custom letter', isPremium: false },
];

function CategoryCard({ item, onPress }: { item: Category; onPress: () => void }) {
  const scale = useRef(new Animated.Value(1)).current;

  function onPressIn() {
    Animated.spring(scale, { toValue: 0.97, useNativeDriver: true, speed: 20 }).start();
  }
  function onPressOut() {
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 20 }).start();
  }

  return (
    <Animated.View style={[styles.cardWrapper, { transform: [{ scale }] }]}>
      <TouchableOpacity
        testID={`category-card-${item.key}`}
        style={styles.card}
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        activeOpacity={1}
      >
        {item.isPremium && (
          <View style={styles.premiumCorner}>
            <Ionicons name="star" size={9} color="#FFD60A" />
            <Text style={styles.premiumText}>PRO</Text>
          </View>
        )}
        <View style={[styles.iconBg, { backgroundColor: item.color + '22' }]}>
          <Ionicons name={item.icon as any} size={24} color={item.color} />
        </View>
        <View style={styles.cardTextWrap}>
          <Text style={styles.cardLabel} numberOfLines={1}>{item.label}</Text>
          <Text style={styles.cardDesc} numberOfLines={2}>{item.desc}</Text>
        </View>
        <View style={styles.cardFooter}>
          <Text style={styles.cardCta}>Start</Text>
          <Ionicons name="arrow-forward" size={14} color={COLORS.primary} />
        </View>
      </TouchableOpacity>
    </Animated.View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [askModalVisible, setAskModalVisible] = useState(false);
  const [quota, setQuota] = useState<{ used: number; limit: number; remaining: number; tier: string } | null>(null);

  // Load quota on mount
  useEffect(() => {
    api.askGetQuota().then(setQuota).catch(() => {});
  }, []);

  function handleCategoryPress(cat: Category) {
    if (cat.key === 'custody') {
      if (!['family', 'consumer'].includes(user?.subscription_tier || '')) {
        router.push('/paywall');
        return;
      }
      router.push('/custody');
      return;
    }
    if (cat.isPremium && user?.subscription_tier === 'free') {
      router.push('/paywall');
      return;
    }
    router.push(`/interview/${cat.key}`);
  }

  function openAskModal() {
    H.tap();
    setAskModalVisible(true);
  }

  function selectAskCategory(catKey: string) {
    H.tap();
    setAskModalVisible(false);
    router.push(`/chat/${catKey}`);
  }

  const tierLabel = user?.subscription_tier === 'family'
    ? 'FAMILY'
    : user?.subscription_tier === 'consumer'
    ? 'PRO'
    : 'FREE';
  const tierColor = tierLabel === 'FREE' ? COLORS.textTertiary : COLORS.primary;

  const quotaDisplay = quota
    ? quota.limit < 0
      ? 'Unlimited questions'
      : `${quota.remaining} of ${quota.limit} questions left this month`
    : '';

  // Categories for Ask AI picker
  const ASK_CATEGORIES = [
    { key: 'landlord', label: 'Landlord & Lease', icon: 'home', color: CATEGORY_COLORS.landlord },
    { key: 'flight', label: 'Flight & Travel', icon: 'airplane', color: CATEGORY_COLORS.flight },
    { key: 'product', label: 'Faulty Product', icon: 'cube', color: CATEGORY_COLORS.product },
    { key: 'work', label: 'Workplace', icon: 'briefcase', color: CATEGORY_COLORS.work },
    { key: 'insurance', label: 'Insurance Denial', icon: 'shield', color: CATEGORY_COLORS.insurance },
    { key: 'banned', label: 'Service Ban', icon: 'close-circle', color: CATEGORY_COLORS.banned },
    { key: 'custody', label: 'Custody & Co-Parenting', icon: 'people', color: CATEGORY_COLORS.custody },
    { key: 'other', label: 'Other Issue', icon: 'help-circle', color: CATEGORY_COLORS.other },
  ];

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Image
            source={require('../../assets/images/adaptive-icon.png')}
            style={styles.logoImg}
            resizeMode="contain"
          />
          <Text style={styles.headerTitle}>
            My Karen <Text style={styles.headerAccent}>AI</Text>
          </Text>
        </View>
        <View testID="subscription-badge" style={[styles.tierBadge, { borderColor: tierColor }]}>
          <Text style={[styles.tierText, { color: tierColor }]}>{tierLabel}</Text>
        </View>
      </View>

      {/* Ask MyKaren AI Hero Card */}
      <TouchableOpacity
        testID="ask-ai-hero"
        style={styles.heroCard}
        onPress={openAskModal}
        activeOpacity={0.9}
      >
        <View style={styles.heroGradient}>
          <View style={styles.heroIconWrap}>
            <Ionicons name="chatbubbles" size={28} color="#FFFFFF" />
          </View>
          <View style={styles.heroContent}>
            <View style={styles.heroTitleRow}>
              <Text style={styles.heroTitle}>Ask MyKaren AI</Text>
              <View style={styles.heroBeta}>
                <Text style={styles.heroBetaText}>NEW</Text>
              </View>
            </View>
            <Text style={styles.heroSubtitle}>
              Get instant answers grounded in your state's laws & your documents
            </Text>
            {quotaDisplay ? (
              <View style={styles.heroQuotaRow}>
                <Ionicons name="sparkles" size={12} color="rgba(255,255,255,0.7)" />
                <Text style={styles.heroQuota}>{quotaDisplay}</Text>
              </View>
            ) : null}
          </View>
          <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.6)" />
        </View>
      </TouchableOpacity>

      <View style={styles.greetingSection}>
        <Text style={styles.greeting}>Who are we fighting today?</Text>
        <View style={styles.subGreetingRow}>
          {user?.subscription_tier !== 'free' ? (
            <View style={styles.statusPill}>
              <Ionicons name="checkmark-circle" size={14} color={COLORS.success} />
              <Text style={styles.subGreeting}>Unlimited letters active</Text>
            </View>
          ) : (
            <View style={styles.statusPill}>
              <Ionicons name="ticket" size={14} color={COLORS.primary} />
              <Text style={styles.subGreeting}>
                {user?.letter_credits ?? 0} letter credit{(user?.letter_credits ?? 0) === 1 ? '' : 's'} remaining
              </Text>
            </View>
          )}
        </View>
      </View>

      <FlatList
        data={CATEGORIES}
        keyExtractor={(item) => item.key}
        numColumns={2}
        contentContainerStyle={styles.grid}
        columnWrapperStyle={styles.row}
        renderItem={({ item }) => (
          <CategoryCard item={item} onPress={() => handleCategoryPress(item)} />
        )}
        showsVerticalScrollIndicator={false}
      />

      <Text style={styles.disclaimer}>
        MyKaren is a self-help tool, not a law firm. Not legal advice.
      </Text>

      {/* Ask AI Category Picker Modal */}
      <Modal
        visible={askModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAskModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>What's your question about?</Text>
              <TouchableOpacity testID="ask-modal-close" onPress={() => setAskModalVisible(false)}>
                <Ionicons name="close" size={24} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              Pick a category so I can give you the most relevant advice
            </Text>
            <FlatList
              data={ASK_CATEGORIES}
              keyExtractor={(c) => c.key}
              contentContainerStyle={styles.modalList}
              renderItem={({ item }) => (
                <TouchableOpacity
                  testID={`ask-category-${item.key}`}
                  style={styles.askCatRow}
                  onPress={() => selectAskCategory(item.key)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.askCatIcon, { backgroundColor: item.color + '22' }]}>
                    <Ionicons name={item.icon as any} size={20} color={item.color} />
                  </View>
                  <Text style={styles.askCatLabel}>{item.label}</Text>
                  <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const CARD_HEIGHT = 168;

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center' },
  logoImg: { width: 38, height: 38, marginRight: 10 },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.3 },
  headerAccent: { color: COLORS.primary },
  tierBadge: {
    borderWidth: 1.5, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  tierText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },

  // Hero Card styles
  heroCard: {
    marginHorizontal: 16,
    marginTop: 14,
    borderRadius: 16,
    overflow: 'hidden',
  },
  heroGradient: {
    backgroundColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 12,
  },
  heroIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroContent: { flex: 1 },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroTitle: { fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
  heroBeta: {
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  heroBetaText: { fontSize: 9, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.5 },
  heroSubtitle: { fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 4, lineHeight: 17 },
  heroQuotaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  heroQuota: { fontSize: 11, color: 'rgba(255,255,255,0.7)' },

  greetingSection: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10 },
  greeting: { fontSize: 20, fontWeight: '700', color: '#FFFFFF', marginBottom: 8 },
  subGreetingRow: { flexDirection: 'row' },
  statusPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: COLORS.bgSecondary, borderRadius: 999,
    paddingHorizontal: 10, paddingVertical: 5,
    borderWidth: 1, borderColor: COLORS.border,
  },
  subGreeting: { fontSize: 12.5, color: COLORS.textSecondary, fontWeight: '500' },

  grid: { paddingHorizontal: 14, paddingBottom: 14 },
  row: { justifyContent: 'space-between', marginBottom: 12 },
  cardWrapper: { width: '48.5%' },
  card: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 18, padding: 14,
    borderWidth: 1, borderColor: COLORS.border,
    height: CARD_HEIGHT,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  iconBg: {
    width: 42, height: 42, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  cardTextWrap: { flex: 1, marginTop: 8, justifyContent: 'flex-start' },
  cardLabel: { fontSize: 14.5, fontWeight: '700', color: '#FFFFFF', marginBottom: 3 },
  cardDesc: { fontSize: 11.5, color: COLORS.textSecondary, lineHeight: 15 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  cardCta: { fontSize: 12, fontWeight: '700', color: COLORS.primary },
  premiumCorner: {
    position: 'absolute', top: 10, right: 10,
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: 'rgba(255,214,10,0.15)', borderRadius: 6,
    paddingHorizontal: 6, paddingVertical: 2,
    borderWidth: 1, borderColor: 'rgba(255,214,10,0.4)',
  },
  premiumText: { fontSize: 9.5, fontWeight: '800', color: '#FFD60A', letterSpacing: 0.3 },

  disclaimer: {
    textAlign: 'center', color: COLORS.textTertiary, fontSize: 10,
    paddingBottom: 12, paddingHorizontal: 20,
  },

  // Modal styles
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: COLORS.bg,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    maxHeight: '80%',
  },
  modalHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    backgroundColor: COLORS.border,
    borderRadius: 2,
    marginBottom: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 8,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  modalSubtitle: {
    fontSize: 13,
    color: COLORS.textSecondary,
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  modalList: { paddingHorizontal: 16, paddingBottom: 30 },
  askCatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  askCatIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askCatLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: '#FFFFFF' },
});
