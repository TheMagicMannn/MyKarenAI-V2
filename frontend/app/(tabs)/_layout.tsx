import React, { useState } from 'react';
import { View, TouchableOpacity, StyleSheet, Modal, Text, FlatList } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, CATEGORY_COLORS } from '../../src/constants';
import H from '../../src/utils/haptics';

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

export default function TabsLayout() {
  const router = useRouter();
  const [fabModalVisible, setFabModalVisible] = useState(false);

  function openFabModal() {
    H.tap();
    setFabModalVisible(true);
  }

  function selectCategory(catKey: string) {
    H.tap();
    setFabModalVisible(false);
    router.push(`/chat/${catKey}`);
  }

  return (
    <View style={styles.container}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarStyle: {
            backgroundColor: '#232336',
            borderTopColor: 'rgba(255,255,255,0.07)',
            borderTopWidth: 1,
            height: 70,
            paddingBottom: 12,
            paddingTop: 8,
          },
          tabBarActiveTintColor: '#7B2FF7',
          tabBarInactiveTintColor: '#6C6C80',
          tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ color, size }) => <Ionicons name="home" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="vault"
          options={{
            title: 'My Vault',
            tabBarIcon: ({ color, size }) => <Ionicons name="folder" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="history"
          options={{
            title: 'Activity',
            tabBarIcon: ({ color, size }) => <Ionicons name="document-text" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: 'Settings',
            tabBarIcon: ({ color, size }) => <Ionicons name="settings" size={size} color={color} />,
          }}
        />
      </Tabs>

      {/* Floating Action Button */}
      <TouchableOpacity
        testID="ask-ai-fab"
        style={styles.fab}
        onPress={openFabModal}
        activeOpacity={0.85}
      >
        <Ionicons name="chatbubbles" size={24} color="#FFFFFF" />
      </TouchableOpacity>

      {/* FAB Category Picker Modal */}
      <Modal
        visible={fabModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFabModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Ask MyKaren AI</Text>
              <TouchableOpacity testID="fab-modal-close" onPress={() => setFabModalVisible(false)}>
                <Ionicons name="close" size={24} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              What topic is your question about?
            </Text>
            <FlatList
              data={ASK_CATEGORIES}
              keyExtractor={(c) => c.key}
              contentContainerStyle={styles.modalList}
              renderItem={({ item }) => (
                <TouchableOpacity
                  testID={`fab-category-${item.key}`}
                  style={styles.catRow}
                  onPress={() => selectCategory(item.key)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.catIcon, { backgroundColor: item.color + '22' }]}>
                    <Ionicons name={item.icon as any} size={20} color={item.color} />
                  </View>
                  <Text style={styles.catLabel}>{item.label}</Text>
                  <Ionicons name="chevron-forward" size={18} color={COLORS.textTertiary} />
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  fab: {
    position: 'absolute',
    bottom: 85,
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    zIndex: 100,
  },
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
  catRow: {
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
  catIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: '#FFFFFF' },
});
