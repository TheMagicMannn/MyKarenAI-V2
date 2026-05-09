import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView,
  KeyboardAvoidingView, Platform, FlatList, ActivityIndicator, Alert, Modal,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { api, LegalCitation } from '../../src/api/client';
import { COLORS, CATEGORY_COLORS, CATEGORY_ICONS, CATEGORY_LABELS } from '../../src/constants';
import H from '../../src/utils/haptics';

type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
  citations?: LegalCitation[];
  jurisdiction_label?: string;
  is_default_fallback?: boolean;
  vault_docs_used?: Array<{ id: string; filename: string }>;
};

type VaultDoc = { id: string; filename: string };

const CATEGORY_TITLE: Record<string, string> = {
  landlord: 'Landlord & Lease',
  custody: 'Custody & Co-Parenting',
  insurance: 'Insurance Denial',
  work: 'Workplace',
  banned: 'Service Ban',
  flight: 'Flight & Travel',
  product: 'Faulty Product',
  other: 'Other Issue',
};

export default function AskChatScreen() {
  const router = useRouter();
  const { category } = useLocalSearchParams<{ category: string }>();
  const { user } = useAuth();
  const catKey = category || 'other';

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [quota, setQuota] = useState<{ used: number; limit: number; remaining: number; tier: string } | null>(null);
  const [autoVaultDocs, setAutoVaultDocs] = useState<VaultDoc[]>([]);
  const [selectedDocs, setSelectedDocs] = useState<VaultDoc[]>([]);
  const [docPickerVisible, setDocPickerVisible] = useState(false);
  const [showCitations, setShowCitations] = useState<string | null>(null);

  const flatListRef = useRef<FlatList>(null);

  const categoryColor = CATEGORY_COLORS[catKey] || COLORS.primary;
  const categoryIcon = CATEGORY_ICONS[catKey] || 'chatbubbles';
  const categoryLabel = CATEGORY_TITLE[catKey] || 'Ask MyKaren';

  // Load thread on mount
  useEffect(() => {
    loadThread();
  }, [catKey]);

  const loadThread = useCallback(async () => {
    setInitialLoading(true);
    try {
      const data = await api.askGetThread(catKey);
      setMessages(data.messages || []);
      setQuota(data.quota);
      setAutoVaultDocs(data.auto_vault_docs || []);
      // Pre-select auto docs
      setSelectedDocs(data.auto_vault_docs || []);
    } catch (e: any) {
      console.error('loadThread error', e);
    } finally {
      setInitialLoading(false);
    }
  }, [catKey]);

  const welcomeMessage: Message = {
    id: 'welcome',
    role: 'assistant',
    content: `Hi! I'm your ${categoryLabel} advisor. Ask me anything about your ${CATEGORY_LABELS[catKey]?.toLowerCase() || 'issue'} — I'll reference your state's laws and any documents you've uploaded. What's on your mind?`,
  };

  const displayMessages = messages.length === 0 ? [welcomeMessage] : messages;

  async function sendMessage() {
    const text = input.trim();
    if (!text || loading) return;

    // Check quota
    if (quota && quota.limit > 0 && quota.remaining <= 0) {
      Alert.alert(
        'Monthly Limit Reached',
        `You've used all ${quota.limit} free questions this month. Upgrade to PRO for unlimited questions!`,
        [
          { text: 'Maybe Later', style: 'cancel' },
          { text: 'Upgrade', onPress: () => router.push('/paywall') },
        ]
      );
      return;
    }

    setInput('');
    const tempUserMsg: Message = {
      id: `temp-${Date.now()}`,
      role: 'user',
      content: text,
    };
    setMessages((prev) => [...prev, tempUserMsg]);
    setLoading(true);

    try {
      const docIds = selectedDocs.map((d) => d.id);
      const result = await api.askPostQuestion(catKey, text, docIds);

      // Replace temp message with real ones
      setMessages((prev) => {
        const filtered = prev.filter((m) => m.id !== tempUserMsg.id);
        return [
          ...filtered,
          {
            id: result.user_message.id,
            role: 'user',
            content: result.user_message.content,
            timestamp: result.user_message.timestamp,
          },
          {
            id: result.assistant_message.id,
            role: 'assistant',
            content: result.assistant_message.content,
            timestamp: result.assistant_message.timestamp,
            citations: result.assistant_message.citations,
            jurisdiction_label: result.assistant_message.jurisdiction_label,
            is_default_fallback: result.assistant_message.is_default_fallback,
            vault_docs_used: result.assistant_message.vault_docs_used,
          },
        ];
      });
      setQuota(result.quota);
      H.success();
    } catch (e: any) {
      console.error('sendMessage error', e);
      if (e.message?.includes('quota_exceeded') || e.status === 402) {
        Alert.alert(
          'Monthly Limit Reached',
          'You have used all your free questions. Upgrade to PRO for unlimited!',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Upgrade', onPress: () => router.push('/paywall') },
          ]
        );
        // Remove temp message
        setMessages((prev) => prev.filter((m) => m.id !== tempUserMsg.id));
      } else {
        // Add error message
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== tempUserMsg.id),
          tempUserMsg,
          {
            id: `error-${Date.now()}`,
            role: 'assistant',
            content: 'Sorry, I encountered an error. Please try again.',
          },
        ]);
      }
    } finally {
      setLoading(false);
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
    }
  }

  function handleClearThread() {
    H.warning();
    Alert.alert('Clear Conversation?', 'This will delete your chat history for this category.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.askClearThread(catKey);
            setMessages([]);
            H.success();
          } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not clear thread.');
          }
        },
      },
    ]);
  }

  function toggleDocSelection(doc: VaultDoc) {
    H.tap();
    setSelectedDocs((prev) => {
      const exists = prev.some((d) => d.id === doc.id);
      if (exists) {
        return prev.filter((d) => d.id !== doc.id);
      }
      return [...prev, doc];
    });
  }

  function renderMessage({ item }: { item: Message }) {
    const isUser = item.role === 'user';
    const hasCitations = !isUser && item.citations && item.citations.length > 0;
    const hasVaultDocs = !isUser && item.vault_docs_used && item.vault_docs_used.length > 0;

    return (
      <View style={[styles.msgWrapper, isUser && styles.msgWrapperUser]}>
        {!isUser && (
          <View style={[styles.avatar, { backgroundColor: categoryColor + '22' }]}>
            <Ionicons name={categoryIcon as any} size={14} color={categoryColor} />
          </View>
        )}
        <View style={styles.msgContent}>
          <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAssistant]}>
            <Text style={[styles.bubbleText, isUser && styles.bubbleTextUser]}>{item.content}</Text>
          </View>

          {/* Jurisdiction badge */}
          {!isUser && item.jurisdiction_label && (
            <View style={styles.jurisdictionBadge}>
              <Ionicons name="location-outline" size={10} color={COLORS.textTertiary} />
              <Text style={styles.jurisdictionText}>{item.jurisdiction_label}</Text>
              {item.is_default_fallback && (
                <Text style={styles.fallbackText}>(generic)</Text>
              )}
            </View>
          )}

          {/* Sources button */}
          {(hasCitations || hasVaultDocs) && (
            <TouchableOpacity
              style={styles.sourcesBtn}
              onPress={() => {
                H.tap();
                setShowCitations(showCitations === item.id ? null : item.id);
              }}
            >
              <Ionicons
                name={showCitations === item.id ? 'chevron-up' : 'chevron-down'}
                size={12}
                color={COLORS.primary}
              />
              <Text style={styles.sourcesBtnText}>
                {showCitations === item.id ? 'Hide sources' : 'View sources'}
              </Text>
            </TouchableOpacity>
          )}

          {/* Expanded citations */}
          {showCitations === item.id && (
            <View style={styles.citationsBox}>
              {item.vault_docs_used && item.vault_docs_used.length > 0 && (
                <View style={styles.citationSection}>
                  <Text style={styles.citationHeader}>Your Documents:</Text>
                  {item.vault_docs_used.map((d, i) => (
                    <Text key={d.id} style={styles.citationItem}>• {d.filename}</Text>
                  ))}
                </View>
              )}
              {item.citations && item.citations.length > 0 && (
                <View style={styles.citationSection}>
                  <Text style={styles.citationHeader}>Legal Sources:</Text>
                  {item.citations.slice(0, 5).map((c, i) => (
                    <View key={i} style={styles.citationRow}>
                      <Text style={styles.citationLabel}>{c.citation}</Text>
                      <Text style={styles.citationText} numberOfLines={2}>{c.text}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    );
  }

  // Quota display
  const quotaDisplay = quota
    ? quota.limit < 0
      ? 'Unlimited'
      : `${quota.remaining}/${quota.limit} left`
    : '';

  return (
    <SafeAreaView style={styles.safe}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity testID="chat-back-btn" onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{categoryLabel}</Text>
          <View style={styles.liveIndicator}>
            <View style={[styles.liveDot, { backgroundColor: categoryColor }]} />
            <Text style={[styles.liveText, { color: categoryColor }]}>Ask AI</Text>
          </View>
        </View>
        <TouchableOpacity testID="chat-clear-btn" onPress={handleClearThread} style={styles.backBtn}>
          <Ionicons name="trash-outline" size={20} color={COLORS.textSecondary} />
        </TouchableOpacity>
      </View>

      {/* Quota bar */}
      <View style={styles.quotaBar}>
        <View style={styles.quotaLeft}>
          <Ionicons name="chatbubbles-outline" size={14} color={COLORS.textSecondary} />
          <Text style={styles.quotaText}>
            {quota?.tier === 'free' ? 'Free tier' : 'PRO'} • {quotaDisplay}
          </Text>
        </View>
        {quota && quota.tier === 'free' && quota.limit > 0 && (
          <TouchableOpacity onPress={() => router.push('/paywall')}>
            <Text style={styles.upgradeLink}>Upgrade</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Document chips */}
      {autoVaultDocs.length > 0 && (
        <View style={styles.docsBar}>
          <Text style={styles.docsLabel}>Using docs:</Text>
          <FlatList
            horizontal
            data={autoVaultDocs}
            keyExtractor={(d) => d.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
            renderItem={({ item }) => {
              const isSelected = selectedDocs.some((d) => d.id === item.id);
              return (
                <TouchableOpacity
                  style={[styles.docChip, isSelected && styles.docChipSelected]}
                  onPress={() => toggleDocSelection(item)}
                >
                  <Ionicons
                    name={isSelected ? 'checkmark-circle' : 'document-outline'}
                    size={12}
                    color={isSelected ? categoryColor : COLORS.textSecondary}
                  />
                  <Text
                    style={[styles.docChipText, isSelected && { color: categoryColor }]}
                    numberOfLines={1}
                  >
                    {item.filename}
                  </Text>
                </TouchableOpacity>
              );
            }}
          />
        </View>
      )}

      {/* Disclaimer */}
      <View style={styles.disclaimer}>
        <Ionicons name="shield-outline" size={11} color={COLORS.textTertiary} />
        <Text style={styles.disclaimerText}>Self-help guidance, not legal advice.</Text>
      </View>

      {/* Chat area */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.chatContainer}
        keyboardVerticalOffset={0}
      >
        {initialLoading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={categoryColor} />
            <Text style={styles.loadingText}>Loading conversation...</Text>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            testID="chat-messages-list"
            data={displayMessages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={styles.messageList}
            onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
            showsVerticalScrollIndicator={false}
          />
        )}

        {loading && (
          <View style={styles.typingIndicator}>
            <ActivityIndicator size="small" color={categoryColor} />
            <Text style={styles.typingText}>MyKaren is thinking...</Text>
          </View>
        )}

        {/* Input bar */}
        <View style={styles.inputBar}>
          <TextInput
            testID="chat-input"
            style={styles.chatInput}
            placeholder={`Ask about your ${CATEGORY_LABELS[catKey]?.toLowerCase() || 'issue'}...`}
            placeholderTextColor={COLORS.textTertiary}
            value={input}
            onChangeText={setInput}
            multiline
            maxLength={800}
            returnKeyType="send"
            onSubmitEditing={sendMessage}
            blurOnSubmit={false}
          />
          <TouchableOpacity
            testID="chat-send-btn"
            style={[styles.sendBtn, { backgroundColor: categoryColor }, (!input.trim() || loading) && styles.sendBtnDisabled]}
            onPress={sendMessage}
            disabled={!input.trim() || loading}
          >
            <Ionicons name="send" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  backBtn: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center' },
  headerCenter: { alignItems: 'center', flex: 1 },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  liveIndicator: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  liveText: { fontSize: 11, fontWeight: '600' },

  quotaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: COLORS.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  quotaLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quotaText: { fontSize: 12, color: COLORS.textSecondary },
  upgradeLink: { fontSize: 12, color: COLORS.primary, fontWeight: '600' },

  docsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: COLORS.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 8,
  },
  docsLabel: { fontSize: 11, color: COLORS.textTertiary },
  docChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.bgTertiary,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: COLORS.border,
    maxWidth: 150,
  },
  docChipSelected: { borderColor: COLORS.primary, backgroundColor: 'rgba(123,47,247,0.1)' },
  docChipText: { fontSize: 11, color: COLORS.textSecondary },

  disclaimer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: COLORS.bg,
  },
  disclaimerText: { fontSize: 10, color: COLORS.textTertiary },

  chatContainer: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { fontSize: 14, color: COLORS.textSecondary },
  messageList: { padding: 16, paddingBottom: 8 },

  msgWrapper: { flexDirection: 'row', marginBottom: 16, alignItems: 'flex-start' },
  msgWrapperUser: { flexDirection: 'row-reverse' },
  msgContent: { maxWidth: '82%' },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  bubble: {
    borderRadius: 18,
    padding: 14,
  },
  bubbleUser: { backgroundColor: COLORS.primary, borderBottomRightRadius: 4 },
  bubbleAssistant: { backgroundColor: COLORS.bgSecondary, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 15, color: '#FFFFFF', lineHeight: 22 },
  bubbleTextUser: { color: '#FFFFFF' },

  jurisdictionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 6,
    marginLeft: 4,
  },
  jurisdictionText: { fontSize: 10, color: COLORS.textTertiary },
  fallbackText: { fontSize: 10, color: COLORS.textTertiary, fontStyle: 'italic' },

  sourcesBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
    marginLeft: 4,
  },
  sourcesBtnText: { fontSize: 11, color: COLORS.primary, fontWeight: '500' },

  citationsBox: {
    marginTop: 8,
    backgroundColor: COLORS.bgTertiary,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  citationSection: { marginBottom: 10 },
  citationHeader: { fontSize: 11, fontWeight: '700', color: COLORS.textSecondary, marginBottom: 6 },
  citationItem: { fontSize: 11, color: COLORS.textSecondary, marginBottom: 2 },
  citationRow: { marginBottom: 8 },
  citationLabel: { fontSize: 10, fontWeight: '600', color: COLORS.primary, marginBottom: 2 },
  citationText: { fontSize: 10, color: COLORS.textTertiary, lineHeight: 14 },

  typingIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  typingText: { fontSize: 13, color: COLORS.textSecondary, fontStyle: 'italic' },

  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.bgSecondary,
  },
  chatInput: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 15,
    maxHeight: 100,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.5 },
});
