import React, { useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList,
  SafeAreaView, Animated, StatusBar,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { COLORS, CATEGORY_COLORS, CATEGORY_LABELS, PREMIUM_CATEGORIES } from '../../src/constants';

type Category = {
  key: string;
  icon: string;
  color: string;
  label: string;
  isPremium: boolean;
};

const CATEGORIES: Category[] = [
  { key: 'flight', icon: 'airplane', color: '#FF453A', label: 'Flight Issues', isPremium: false },
  { key: 'landlord', icon: 'home', color: '#0A84FF', label: 'Landlord / Repairs', isPremium: false },
  { key: 'product', icon: 'cube', color: '#FF9F0A', label: 'Faulty Product', isPremium: false },
  { key: 'custody', icon: 'people', color: '#BF5AF2', label: 'Custody Copilot', isPremium: true },
  { key: 'work', icon: 'briefcase', color: '#9898A0', label: 'Work Issue', isPremium: false },
  { key: 'insurance', icon: 'shield', color: '#32D74B', label: 'Insurance Denial', isPremium: true },
  { key: 'banned', icon: 'close-circle', color: '#FFD60A', label: 'Banned from Service', isPremium: true },
  { key: 'other', icon: 'help-circle', color: '#5AC8FA', label: 'Other Dispute', isPremium: false },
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
        <View style={[styles.iconBg, { backgroundColor: item.color + '22' }]}>
          <Ionicons name={item.icon as any} size={26} color={item.color} />
        </View>
        <Text style={styles.cardLabel}>{item.label}</Text>
        {item.isPremium && (
          <View style={styles.premiumBadge}>
            <Ionicons name="star" size={10} color="#FFD60A" />
            <Text style={styles.premiumText}>PRO</Text>
          </View>
        )}
      </TouchableOpacity>
    </Animated.View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();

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

  const tierLabel = user?.subscription_tier === 'family'
    ? 'FAMILY'
    : user?.subscription_tier === 'consumer'
    ? 'PRO'
    : 'FREE';
  const tierColor = tierLabel === 'FREE' ? COLORS.textTertiary : COLORS.primary;

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.logoIcon}>
            <Ionicons name="shield-checkmark" size={20} color={COLORS.primary} />
          </View>
          <Text style={styles.headerTitle}>MY KAREN</Text>
        </View>
        <View testID="subscription-badge" style={[styles.tierBadge, { borderColor: tierColor }]}>
          <Text style={[styles.tierText, { color: tierColor }]}>{tierLabel}</Text>
        </View>
      </View>

      <View style={styles.greetingSection}>
        <Text style={styles.greeting}>Who are we fighting today?</Text>
        <Text style={styles.subGreeting}>
          {user?.letter_credits === 1
            ? '🎉 1 free letter waiting for you'
            : user?.subscription_tier !== 'free'
            ? '✅ Unlimited letters active'
            : `${user?.letter_credits ?? 0} letter credits remaining`}
        </Text>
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
  headerLeft: { flexDirection: 'row', alignItems: 'center' },
  logoIcon: {
    width: 34, height: 34, borderRadius: 9,
    backgroundColor: 'rgba(123,47,247,0.15)',
    alignItems: 'center', justifyContent: 'center', marginRight: 8,
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#FFFFFF', letterSpacing: 1.8 },
  tierBadge: {
    borderWidth: 1.5, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  tierText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  greetingSection: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 12 },
  greeting: { fontSize: 24, fontWeight: '700', color: '#FFFFFF', marginBottom: 4 },
  subGreeting: { fontSize: 13, color: COLORS.textSecondary },
  grid: { paddingHorizontal: 16, paddingBottom: 16 },
  row: { justifyContent: 'space-between', marginBottom: 12 },
  cardWrapper: { width: '48%' },
  card: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 16, padding: 18,
    borderWidth: 1, borderColor: COLORS.border,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 8, elevation: 5,
    minHeight: 110, justifyContent: 'space-between',
  },
  iconBg: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  cardLabel: { fontSize: 14, fontWeight: '600', color: '#FFFFFF', lineHeight: 20 },
  premiumBadge: {
    flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,214,10,0.15)', borderRadius: 6,
    paddingHorizontal: 6, paddingVertical: 2, marginTop: 6, gap: 3,
  },
  premiumText: { fontSize: 10, fontWeight: '700', color: '#FFD60A' },
  disclaimer: {
    textAlign: 'center', color: COLORS.textTertiary, fontSize: 10,
    paddingBottom: 12, paddingHorizontal: 20,
  },
});
