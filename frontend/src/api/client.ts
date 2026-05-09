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
  // ── Auth ──────────────────────────────────────────────────────────────────
  generateLetter: (
    category: string,
    formData: Record<string, string>,
    attached_vault_doc_ids: string[] = []
  ) =>
    request<{
      id: string; category: string; title: string;
      letter_text: string; created_at: string; form_data: Record<string, string>;
      saved_to_folder_id?: string | null; saved_to_folder_name?: string | null;
    }>('/api/letters/generate', {
      method: 'POST',
      body: JSON.stringify({ category, form_data: formData, attached_vault_doc_ids }),
    }),

  getHistory: () =>
    request<Array<{
      id: string; category: string; title: string; letter_text: string; created_at: string;
      form_data: Record<string, string>;
      saved_to_folder_id?: string | null; saved_to_folder_name?: string | null;
    }>>('/api/letters/history'),

  getLetter: (id: string) =>
    request<{
      id: string; category: string; title: string; letter_text: string; created_at: string;
      form_data: Record<string, string>;
      saved_to_folder_id?: string | null; saved_to_folder_name?: string | null;
    }>(`/api/letters/${id}`),

  updateLetter: (id: string, letter_text: string) =>
    request<{ success: boolean }>(`/api/letters/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ letter_text }),
    }),

  regenerateLetter: (
    id: string,
    form_data: Record<string, string> = {},
    extra_instructions = '',
    attached_vault_doc_ids: string[] = [],
  ) =>
    request<{
      id: string; category: string; title: string;
      letter_text: string; created_at: string; form_data: Record<string, string>;
      saved_to_folder_id?: string | null; saved_to_folder_name?: string | null;
    }>(`/api/letters/${id}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ form_data, extra_instructions, attached_vault_doc_ids }),
    }),

  // Account
  deleteAccount: () =>
    request<{ success: boolean; deleted: Record<string, number> }>('/api/users/me', {
      method: 'DELETE',
    }),

  // Custody chat persistence
  custodyChat: (message: string, session_id?: string) =>
    request<{ reply: string; session_id: string }>('/api/custody/chat', {
      method: 'POST',
      body: JSON.stringify({ message, session_id }),
    }),

  getCustodySessions: () =>
    request<Array<{ id: string; title: string; created_at: string; updated_at: string; message_count: number }>>(
      '/api/custody/sessions'
    ),

  getCustodyMessages: (session_id: string) =>
    request<Array<{ id: string; role: 'user' | 'assistant'; content: string; created_at: string }>>(
      `/api/custody/sessions/${session_id}/messages`
    ),

  deleteCustodySession: (session_id: string) =>
    request<{ success: boolean }>(`/api/custody/sessions/${session_id}`, { method: 'DELETE' }),

  // ── Billing (RevenueCat + Stripe stub) ────────────────────────────────────
  syncRevenueCat: (data: { rc_user_id: string; active_entitlements: string[]; plan: string }) =>
    request<{ success: boolean; subscription_tier: string }>('/api/billing/revenuecat/sync', {
      method: 'POST', body: JSON.stringify(data),
    }),

  stripeCheckoutSession: (data: { plan: string; currency?: string }) =>
    request<{ url: string; session_id: string; mode: 'live' | 'dummy' }>('/api/billing/stripe/checkout-session', {
      method: 'POST', body: JSON.stringify(data),
    }),

  updateSubscription: (plan: string) =>
    request<{ success: boolean; subscription_tier: string }>('/api/subscription/update', {
      method: 'POST', body: JSON.stringify({ plan }),
    }),

  custodyChat: (message: string, sessionId?: string) =>
    request<{ reply: string; session_id: string }>('/api/custody/chat', {
      method: 'POST', body: JSON.stringify({ message, session_id: sessionId }),
    }),

  updateSubscription: (plan: string) =>
    request<{ success: boolean; subscription_tier: string }>('/api/subscription/update', {
      method: 'POST', body: JSON.stringify({ plan }),
    }),

  addCredits: () =>
    request<{ success: boolean; letter_credits: number }>('/api/credits/add', { method: 'POST' }),

  extractDocument: (image_base64: string, image_type: string, document_type: string) =>
    request<{
      document_type: string; extracted_text: string; key_clauses: string[];
      parties: string[]; important_dates: string[]; financial_figures: string[]; summary: string;
    }>('/api/documents/extract', {
      method: 'POST', body: JSON.stringify({ image_base64, image_type, document_type }),
    }),

  // ── Vault ─────────────────────────────────────────────────────────────────
  vaultAnalyze: (file_base64: string, file_type: string, original_filename: string, document_type: string) =>
    request<{
      document_type: string; extracted_text: string; key_clauses: string[];
      parties: string[]; important_dates: string[]; financial_figures: string[]; summary: string;
    }>('/api/vault/analyze', {
      method: 'POST',
      body: JSON.stringify({ file_base64, file_type, original_filename, document_type }),
    }),

  vaultSave: (data: {
    name: string; document_type: string; original_filename: string; file_type: string;
    summary: string; extracted_text: string; key_clauses: string[];
    parties: string[]; important_dates: string[]; financial_figures: string[];
    folder_id?: string | null;
  }) =>
    request<{
      id: string; name: string; document_type: string; original_filename: string;
      file_type: string; summary: string; extracted_text: string; key_clauses: string[];
      parties: string[]; important_dates: string[]; financial_figures: string[];
      created_at: string; folder_id?: string | null; letter_id?: string | null;
    }>('/api/vault/save', { method: 'POST', body: JSON.stringify(data) }),

  getVaultDocuments: (folderId?: string) => {
    const qs = folderId ? `?folder_id=${encodeURIComponent(folderId)}` : '';
    return request<Array<{
      id: string; name: string; document_type: string; original_filename: string;
      file_type: string; summary: string; extracted_text: string; key_clauses: string[];
      parties: string[]; important_dates: string[]; financial_figures: string[];
      created_at: string; folder_id?: string | null; letter_id?: string | null;
    }>>(`/api/vault/documents${qs}`);
  },

  getVaultDocument: (id: string) =>
    request<{
      id: string; name: string; document_type: string; original_filename: string;
      file_type: string; summary: string; extracted_text: string; key_clauses: string[];
      parties: string[]; important_dates: string[]; financial_figures: string[];
      created_at: string; folder_id?: string | null; letter_id?: string | null;
    }>(`/api/vault/documents/${id}`),

  deleteVaultDocument: (id: string) =>
    request<{ success: boolean }>(`/api/vault/documents/${id}`, { method: 'DELETE' }),

  renameVaultDocument: (id: string, name: string) =>
    request<{ success: boolean }>(`/api/vault/documents/${id}`, {
      method: 'PATCH', body: JSON.stringify({ name }),
    }),

  moveVaultDocument: (id: string, folder_id: string | null) =>
    request<{ success: boolean }>(`/api/vault/documents/${id}/move`, {
      method: 'PATCH', body: JSON.stringify({ folder_id }),
    }),

  // ── Folders ───────────────────────────────────────────────────────────────
  getFolders: () =>
    request<Array<{
      id: string; name: string; icon: string; color: string;
      is_preset: boolean; preset_key?: string | null;
      document_count: number; created_at: string;
    }>>('/api/vault/folders'),

  createFolder: (name: string, icon = 'folder', color = '#5AC8FA') =>
    request<{
      id: string; name: string; icon: string; color: string;
      is_preset: boolean; preset_key?: string | null;
      document_count: number; created_at: string;
    }>('/api/vault/folders', { method: 'POST', body: JSON.stringify({ name, icon, color }) }),

  updateFolder: (id: string, data: { name?: string; icon?: string; color?: string }) =>
    request<{ success: boolean }>(`/api/vault/folders/${id}`, {
      method: 'PATCH', body: JSON.stringify(data),
    }),

  deleteFolder: (id: string) =>
    request<{ success: boolean }>(`/api/vault/folders/${id}`, { method: 'DELETE' }),

  // ── Profile ───────────────────────────────────────────────────────────────
  getProfile: () =>
    request<{
      id: string; email: string; full_name: string; subscription_tier: string;
      letter_credits: number;
      personal_info: { phone?: string; address_line_1?: string; address_line_2?: string;
        city?: string; state?: string; postcode?: string; country?: string; };
    }>('/api/users/profile'),

  updateProfile: (data: {
    full_name?: string; phone?: string; address_line_1?: string; address_line_2?: string;
    city?: string; state?: string; postcode?: string; country?: string;
  }) =>
    request<{
      id: string; email: string; full_name: string; subscription_tier: string;
      letter_credits: number; personal_info: Record<string, string>;
    }>('/api/users/profile', { method: 'PUT', body: JSON.stringify(data) }),
};
