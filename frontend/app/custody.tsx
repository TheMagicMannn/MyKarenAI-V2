import React, { useState, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView,
  KeyboardAvoidingView, Platform, FlatList, ActivityIndicator, Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/api/client';
import { COLORS } from '../src/constants';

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
  const flatListRef = useRef<FlatList>(null);

  if (user?.subscription_tier !== 'family') {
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
        <View style={{ width: 36 }} />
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
  headerCenter: { alignItems: 'center' },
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
});
