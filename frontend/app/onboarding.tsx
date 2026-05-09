import React, { useRef, useState } from 'react';
import {
  View, Text, StyleSheet, SafeAreaView, TouchableOpacity, FlatList,
  Dimensions, Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../src/constants';
import H from '../src/utils/haptics';

async function safeSetOnboardingFlag() {
  try {
    if (Platform.OS === 'web') {
      try { window.localStorage.setItem('onboarding_seen', '1'); } catch {}
      return;
    }
    await SecureStore.setItemAsync('onboarding_seen', '1');
  } catch {}
}

const { width: SCREEN_W } = Dimensions.get('window');

const SLIDES = [
  {
    icon: 'flash-outline',
    iconBg: '#7B2FF7',
    title: 'AI Letters in 30 Seconds',
    text: "Pick a category, answer a few questions, and MyKaren drafts a firm, law-citing complaint letter for you — flights, landlords, employers, insurers and more.",
  },
  {
    icon: 'folder-outline',
    iconBg: '#0A84FF',
    title: 'Document Vault',
    text: "Save scanned agreements, leases, and emails into smart folders. Karen reads them when drafting your next letter — so context never gets lost.",
  },
  {
    icon: 'shield-checkmark-outline',
    iconBg: '#32D74B',
    title: 'State-Specific Citations',
    text: "Add your state in Personal Details and Karen will cite real statutes that apply where you live. We never make up legal references.",
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const flatRef = useRef<FlatList>(null);

  function next() {
    H.tap();
    if (index < SLIDES.length - 1) {
      flatRef.current?.scrollToIndex({ index: index + 1, animated: true });
      setIndex(index + 1);
    } else {
      finish();
    }
  }

  function skip() {
    finish();
  }

  async function finish() {
    H.success();
    await safeSetOnboardingFlag();
    router.replace('/(auth)/login');
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.skipRow}>
        <TouchableOpacity testID="onboarding-skip" onPress={skip} hitSlop={{top:10,bottom:10,left:10,right:10}}>
          <Text style={styles.skipText}>Skip</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        testID="onboarding-pager"
        ref={flatRef}
        data={SLIDES}
        keyExtractor={(_, i) => `slide-${i}`}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => {
          const i = Math.round(e.nativeEvent.contentOffset.x / SCREEN_W);
          setIndex(i);
        }}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width: SCREEN_W }]}>
            <View style={[styles.iconBg, { backgroundColor: item.iconBg + '22' }]}>
              <Ionicons name={item.icon as any} size={64} color={item.iconBg} />
            </View>
            <Text style={styles.title}>{item.title}</Text>
            <Text style={styles.text}>{item.text}</Text>
          </View>
        )}
      />

      <View style={styles.dotsRow}>
        {SLIDES.map((_, i) => (
          <View
            key={i}
            style={[
              styles.dot,
              i === index && styles.dotActive,
            ]}
          />
        ))}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          testID="onboarding-next"
          style={styles.cta}
          onPress={next}
          activeOpacity={0.85}
        >
          <Text style={styles.ctaText}>
            {index < SLIDES.length - 1 ? 'Next' : 'Get Started'}
          </Text>
          <Ionicons
            name={index < SLIDES.length - 1 ? 'chevron-forward' : 'rocket-outline'}
            size={18}
            color="#FFFFFF"
          />
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  skipRow: {
    flexDirection: 'row', justifyContent: 'flex-end',
    paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4,
  },
  skipText: { color: COLORS.textSecondary, fontSize: 15, fontWeight: '600' },
  slide: { flex: 1, padding: 32, alignItems: 'center', justifyContent: 'center' },
  iconBg: {
    width: 130, height: 130, borderRadius: 32,
    alignItems: 'center', justifyContent: 'center', marginBottom: 32,
  },
  title: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', textAlign: 'center', marginBottom: 14 },
  text: { fontSize: 15, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 22, paddingHorizontal: 12 },
  dotsRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingVertical: 12 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.border },
  dotActive: { width: 22, backgroundColor: COLORS.primary },
  actions: { paddingHorizontal: 24, paddingBottom: 24 },
  cta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: COLORS.primary, borderRadius: 14, paddingVertical: 16,
  },
  ctaText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
