import React, { useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList,
  SafeAreaView, Animated, StatusBar, Image,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { COLORS } from '../../src/constants';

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

  greetingSection: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14 },
  greeting: { fontSize: 22, fontWeight: '700', color: '#FFFFFF', marginBottom: 8 },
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
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18, shadowRadius: 8, elevation: 4,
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
});
