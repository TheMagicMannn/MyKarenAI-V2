import React, { useState, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView,
  KeyboardAvoidingView, Platform, FlatList, ActivityIndicator, Alert,
  Modal,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/api/client';
import { COLORS } from '../src/constants';
import H from '../src/utils/haptics';

type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
};

export default function CustodyScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [messages, setMessages] = useState<Message[]>([
    {
      id: '0',
      role: 'assistant',
      text: "Hello! I'm your Custody Copilot. I can help you understand your custody rights, parenting schedules, and what to do if your custody order is being violated. What would you like to know?",
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [sessionsVisible, setSessionsVisible] = useState(false);
  const flatListRef = useRef<FlatList>(null);

  const { data: sessions, refetch: refetchSessions } = useQuery({
    queryKey: ['custodySessions'],
    queryFn: api.getCustodySessions,
    enabled: ['family', 'consumer'].includes(user?.subscription_tier || ''),
    staleTime: 30_000,
  });

  async function loadSession(id: string) {
    H.tap();
    try {
      const msgs = await api.getCustodyMessages(id);
      setSessionId(id);
      const formatted: Message[] = msgs.map((m) => ({
        id: m.id, role: m.role, text: m.content,
      }));
      // Prepend the welcome assistant intro for clarity
      setMessages([
        { id: '0', role: 'assistant', text: "Welcome back — continuing this previous conversation." },
        ...formatted,
      ]);
      setSessionsVisible(false);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not load this conversation.');
    }
  }

  function startNewSession() {
    H.tap();
    setSessionId(undefined);
    setMessages([{
      id: '0',
      role: 'assistant',
      text: "Hello! I'm your Custody Copilot. I can help you understand your custody rights, parenting schedules, and what to do if your custody order is being violated. What would you like to know?",
    }]);
    setSessionsVisible(false);
  }

  async function deleteSession(id: string) {
    H.warning();
    Alert.alert('Delete Conversation?', 'This permanently removes this chat history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try {
            await api.deleteCustodySession(id);
            await refetchSessions();
            if (sessionId === id) startNewSession();
          } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not delete.');
          }
        },
      },
    ]);
  }

  if (!['family', 'consumer'].includes(user?.subscription_tier || '')) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Custody Copilot</Text>
          <View style={{ width: 36 }} />
        </View>
        <View style={styles.paywallContainer}>
          <Ionicons name="people" size={64} color="#BF5AF2" />
          <Text style={styles.paywallTitle}>Family Plan Required</Text>
          <Text style={styles.paywallSubtitle}>
            Unlock the Custody Copilot with the Family Plan to get AI-powered answers to your custody questions.
          </Text>
          <TouchableOpacity
            testID="custody-upgrade-button"
            style={styles.upgradeBtn}
            onPress={() => router.push('/paywall')}
          >
            <Text style={styles.upgradeBtnText}>Upgrade to Family Plan</Text>
          </TouchableOpacity>
          <TouchableOpacity testID="custody-back-button" onPress={() => router.back()} style={styles.backLink}>
            <Text style={styles.backLinkText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  async function sendMessage() {
    const text = input.trim();
    if (!text || loading) return;
    setInput('');

    const userMsg: Message = { id: Date.now().toString(), role: 'user', text };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await api.custodyChat(text, sessionId);
      setSessionId(res.session_id);
      const assistantMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        text: res.reply,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      H.success();
      refetchSessions();
    } catch (e: any) {
      if (e.status === 402) {
        router.push('/paywall');
        return;
      }
      const errorMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        text: 'Sorry, I encountered an error. Please try again.',
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setLoading(false);
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
    }
  }

  function renderMessage({ item }: { item: Message }) {
    const isUser = item.role === 'user';
    return (
      <View style={[styles.msgWrapper, isUser && styles.msgWrapperUser]}>
        {!isUser && (
          <View style={styles.avatar}>
            <Ionicons name="people" size={14} color="#BF5AF2" />
          </View>
        )}
        <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAssistant]}>
          <Text style={[styles.bubbleText, isUser && styles.bubbleTextUser]}>{item.text}</Text>
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity testID="custody-back-button" onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Custody Copilot</Text>
          <View style={styles.liveIndicator}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>AI-Powered</Text>
          </View>
        </View>
        <TouchableOpacity
          testID="custody-history-button"
          onPress={() => { H.tap(); refetchSessions(); setSessionsVisible(true); }}
          style={styles.backBtn}
        >
          <Ionicons name="time-outline" size={22} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <View style={styles.disclaimer}>
        <Ionicons name="shield-outline" size={12} color={COLORS.textTertiary} />
        <Text style={styles.disclaimerText}>Not legal advice. Consult a family lawyer for your case.</Text>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.chatContainer}
        keyboardVerticalOffset={0}
      >
        <FlatList
          ref={flatListRef}
          testID="custody-chat-list"
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessage}
          contentContainerStyle={styles.messageList}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
          showsVerticalScrollIndicator={false}
        />

        {loading && (
          <View style={styles.typingIndicator}>
            <ActivityIndicator size="small" color="#BF5AF2" />
            <Text style={styles.typingText}>Copilot is thinking...</Text>
          </View>
        )}

        <View style={styles.inputBar}>
          <TextInput
            testID="custody-chat-input"
            style={styles.chatInput}
            placeholder="Ask about custody rights, schedules, violations..."
            placeholderTextColor={COLORS.textTertiary}
            value={input}
            onChangeText={setInput}
            multiline
            maxLength={500}
            returnKeyType="send"
            onSubmitEditing={sendMessage}
            blurOnSubmit={false}
          />
          <TouchableOpacity
            testID="custody-send-button"
            style={[styles.sendBtn, (!input.trim() || loading) && styles.sendBtnDisabled]}
            onPress={sendMessage}
            disabled={!input.trim() || loading}
          >
            <Ionicons name="send" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <Modal
        visible={sessionsVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSessionsVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Past Conversations</Text>
              <TouchableOpacity testID="custody-sessions-close" onPress={() => setSessionsVisible(false)}>
                <Ionicons name="close" size={24} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              testID="custody-new-chat-button"
              style={styles.newChatBtn}
              onPress={startNewSession}
              activeOpacity={0.85}
            >
              <Ionicons name="add-circle" size={20} color="#FFFFFF" />
              <Text style={styles.newChatText}>Start New Conversation</Text>
            </TouchableOpacity>

            {!sessions?.length ? (
              <View style={styles.modalEmpty}>
                <Ionicons name="chatbubbles-outline" size={42} color={COLORS.textTertiary} />
                <Text style={styles.modalEmptyText}>No past conversations yet</Text>
              </View>
            ) : (
              <FlatList
                testID="custody-sessions-list"
                data={sessions}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: 16 }}
                renderItem={({ item }) => {
                  const active = item.id === sessionId;
                  return (
                    <TouchableOpacity
                      testID={`custody-session-${item.id}`}
                      style={[styles.sessionRow, active && styles.sessionRowActive]}
                      onPress={() => loadSession(item.id)}
                      activeOpacity={0.85}
                    >
                      <Ionicons name="chatbubble-ellipses-outline" size={18} color="#BF5AF2" />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.sessionTitle} numberOfLines={1}>{item.title}</Text>
                        <Text style={styles.sessionMeta}>
                          {item.message_count} messages · {new Date(item.updated_at).toLocaleDateString()}
                        </Text>
                      </View>
                      <TouchableOpacity
                        testID={`delete-session-${item.id}`}
                        onPress={() => deleteSession(item.id)}
                        hitSlop={{top:10,bottom:10,left:10,right:10}}
                      >
                        <Ionicons name="trash-outline" size={18} color={COLORS.textTertiary} />
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                }}
              />
            )}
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
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  backBtn: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center' },
  headerCenter: { alignItems: 'center', flex: 1 },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  liveIndicator: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#32D74B' },
  liveText: { fontSize: 11, color: '#32D74B', fontWeight: '600' },
  disclaimer: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 16, paddingVertical: 8,
    backgroundColor: COLORS.bgSecondary, borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  disclaimerText: { fontSize: 11, color: COLORS.textTertiary },
  chatContainer: { flex: 1 },
  messageList: { padding: 16, paddingBottom: 8 },
  msgWrapper: { flexDirection: 'row', marginBottom: 16, alignItems: 'flex-end' },
  msgWrapperUser: { flexDirection: 'row-reverse' },
  avatar: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: 'rgba(191,90,242,0.2)',
    alignItems: 'center', justifyContent: 'center', marginRight: 8,
  },
  bubble: {
    maxWidth: '78%', borderRadius: 18, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1, shadowRadius: 3, elevation: 2,
  },
  bubbleUser: { backgroundColor: '#7B2FF7', borderBottomRightRadius: 4 },
  bubbleAssistant: { backgroundColor: COLORS.bgSecondary, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 15, color: '#FFFFFF', lineHeight: 22 },
  bubbleTextUser: { color: '#FFFFFF' },
  typingIndicator: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 20, paddingVertical: 10,
  },
  typingText: { fontSize: 13, color: COLORS.textSecondary, fontStyle: 'italic' },
  inputBar: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 10,
    padding: 12, borderTopWidth: 1, borderTopColor: COLORS.border,
    backgroundColor: COLORS.bgSecondary,
  },
  chatInput: {
    flex: 1, backgroundColor: COLORS.bg,
    borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10,
    color: '#FFFFFF', fontSize: 15, maxHeight: 100,
    borderWidth: 1, borderColor: COLORS.border,
  },
  sendBtn: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: '#7B2FF7', alignItems: 'center', justifyContent: 'center',
  },
  sendBtnDisabled: { backgroundColor: COLORS.bgTertiary },
  // Paywall lock state
  paywallContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  paywallTitle: { fontSize: 22, fontWeight: '700', color: '#FFFFFF', marginTop: 16, marginBottom: 10 },
  paywallSubtitle: { fontSize: 14, color: COLORS.textSecondary, textAlign: 'center', lineHeight: 22, marginBottom: 24 },
  upgradeBtn: {
    backgroundColor: '#7B2FF7', borderRadius: 14,
    paddingHorizontal: 28, paddingVertical: 16, width: '100%', alignItems: 'center', marginBottom: 12,
  },
  upgradeBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  backLink: { paddingVertical: 10 },
  backLinkText: { color: COLORS.textSecondary, fontSize: 14 },
  // Sessions modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: COLORS.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingTop: 8, maxHeight: '85%',
  },
  modalHandle: {
    alignSelf: 'center', width: 40, height: 4,
    backgroundColor: COLORS.border, borderRadius: 2, marginBottom: 8,
  },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  newChatBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: '#BF5AF2', borderRadius: 12,
    margin: 16, paddingVertical: 13,
  },
  newChatText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  modalEmpty: { padding: 50, alignItems: 'center', gap: 12 },
  modalEmptyText: { color: COLORS.textSecondary, fontSize: 14 },
  sessionRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: COLORS.bgSecondary, borderRadius: 12, padding: 13,
    borderWidth: 1, borderColor: COLORS.border, marginBottom: 8,
  },
  sessionRowActive: { borderColor: '#BF5AF2', backgroundColor: 'rgba(191,90,242,0.1)' },
  sessionTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  sessionMeta: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
});
