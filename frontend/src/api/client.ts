import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const BASE_URL = process.env.EXPO_PUBLIC_BACKEND_URL || '';

async function getToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return localStorage.getItem('mykaren_token'); } catch { return null; }
  }
  return await SecureStore.getItemAsync('mykaren_token');
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let msg = 'Request failed';
    try {
      const err = await res.json();
      msg = err.detail || err.message || msg;
    } catch {}
    const error = new Error(msg) as Error & { status: number };
    error.status = res.status;
    throw error;
  }

  return res.json();
}

export const api = {
  generateLetter: (category: string, formData: Record<string, string>) =>
    request<{
      id: string;
      category: string;
      title: string;
      letter_text: string;
      created_at: string;
      form_data: Record<string, string>;
    }>('/api/letters/generate', {
      method: 'POST',
      body: JSON.stringify({ category, form_data: formData }),
    }),

  getHistory: () =>
    request<Array<{
      id: string;
      category: string;
      title: string;
      letter_text: string;
      created_at: string;
      form_data: Record<string, string>;
    }>>('/api/letters/history'),

  getLetter: (id: string) =>
    request<{
      id: string;
      category: string;
      title: string;
      letter_text: string;
      created_at: string;
      form_data: Record<string, string>;
    }>(`/api/letters/${id}`),

  custodyChat: (message: string, sessionId?: string) =>
    request<{ reply: string; session_id: string }>('/api/custody/chat', {
      method: 'POST',
      body: JSON.stringify({ message, session_id: sessionId }),
    }),

  updateSubscription: (plan: string) =>
    request<{ success: boolean; subscription_tier: string }>('/api/subscription/update', {
      method: 'POST',
      body: JSON.stringify({ plan }),
    }),

  addCredits: () =>
    request<{ success: boolean; letter_credits: number }>('/api/credits/add', {
      method: 'POST',
    }),

  extractDocument: (image_base64: string, image_type: string, document_type: string) =>
    request<{
      document_type: string;
      extracted_text: string;
      key_clauses: string[];
      parties: string[];
      important_dates: string[];
      financial_figures: string[];
      summary: string;
    }>('/api/documents/extract', {
      method: 'POST',
      body: JSON.stringify({ image_base64, image_type, document_type }),
    }),
};
