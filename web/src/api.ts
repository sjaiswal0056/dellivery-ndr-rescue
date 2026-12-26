export interface ChatMessage {
  id: string;
  role: 'agent' | 'customer' | 'ops' | 'system';
  text: string;
  masked_text?: string;
  language?: string;
  timestamp: string;
  channel?: string;
}

export interface WriteRecord {
  idempotency_key: string;
  endpoint: string;
  payload: Record<string, unknown>;
  status: 'succeeded' | 'deduplicated' | 'failed';
  attempts: number;
  error?: string;
  timestamp: string;
}

export interface TimelineEvent {
  id: string;
  awb: string;
  type: string;
  summary: string;
  payload?: Record<string, unknown>;
  timestamp: string;
}

export interface VoiceCallRecord {
  id: string;
  awb: string;
  language: string;
  status: string;
  script: string;
  provider: string;
  created_at: string;
}

export interface Conversation {
  id: string;
  awb: string;
  ndr_id: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  status: string;
  language: string;
  customer_name_masked: string;
  customer_phone?: string;
  city: string;
  cod_amount: number;
  payment_mode: string;
  attempt_no: number;
  items_summary: string;
  current_address: { line1: string; landmark?: string; city: string; pincode: string };
  messages: ChatMessage[];
  pending_outcome: Record<string, unknown> | null;
  final_outcome: Record<string, unknown> | null;
  rejected_pincodes: string[];
  reminder_count: number;
  human_takeover: boolean;
  opted_out: boolean;
  last_masked_prompt?: string;
  writes: WriteRecord[];
  created_at: string;
  updated_at: string;
  resolved_at?: string;
  source: string;
}

export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal' | 'concise';
  allowed_actions: Array<'reattempt' | 'address_update' | 'prepaid' | 'rto'>;
  enabled_languages: Array<'en' | 'hinglish' | 'hi' | 'ta'>;
  max_reminders: number;
  voice_fallback_enabled: boolean;
  ops_contact_number: string;
}

export interface MetricsSummary {
  total_conversations: number;
  contacted: number;
  resolved: number;
  rescued: number;
  rescued_pct: number;
  rto_confirmed: number;
  opted_out: number;
  escalated_ops: number;
  closed_abuse: number;
  active: number;
  awaiting_confirmation: number;
  reminder_sent: number;
  human_takeover: number;
  median_time_to_resolve_sec: number;
  avg_time_to_resolve_sec: number;
  total_cost_inr: number;
  cost_per_rescued_inr: number;
  total_rto_savings_inr: number;
  net_roi_inr: number;
  target_cost_per_rescued_inr: number;
  by_reason: Record<string, { total: number; rescued: number; rto: number; opted_out: number }>;
  by_language: Record<string, { total: number; rescued: number; rto: number; opted_out: number }>;
  by_brand: Record<string, { total: number; rescued: number; rto: number; cost_inr: number }>;
  voice_calls_queued: number;
  writes_succeeded: number;
  writes_deduplicated: number;
  writes_failed: number;
  mock_tms_stats?: {
    requests: number;
    errors500: number;
    errors429: number;
    lostWriteResponses: number;
    idempotencyReplays: number;
    writesExecuted: number;
  };
}

export const api = {
  async health() {
    return (await fetch('/api/health')).json();
  },
  async listConversations(params?: Record<string, string>) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return (await fetch(`/api/conversations${qs}`)).json() as Promise<{ items: Conversation[]; total: number }>;
  },
  async getConversation(id: string) {
    return (await fetch(`/api/conversations/${id}`)).json() as Promise<{
      conversation: Conversation;
      timeline: TimelineEvent[];
      voice_calls: VoiceCallRecord[];
      tms_shipment: Record<string, unknown> | null;
    }>;
  },
  async startDemoConversation(body: {
    reason_code: string;
    language: string;
    brand: string;
    city: string;
    customer_name: string;
  }) {
    const res = await fetch('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ create_demo: true, ...body }),
    });
    return res.json();
  },
  async sendCustomerMessage(id: string, text: string) {
    const res = await fetch(`/api/conversations/${id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return res.json();
  },
  async takeover(id: string, enable: boolean) {
    const res = await fetch(`/api/conversations/${id}/takeover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enable }),
    });
    return res.json();
  },
  async opsReply(id: string, text: string) {
    const res = await fetch(`/api/conversations/${id}/ops-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return res.json();
  },
  async sendReminder(id: string) {
    const res = await fetch(`/api/conversations/${id}/reminder`, { method: 'POST' });
    return res.json();
  },
  async triggerVoiceFallback(id: string) {
    const res = await fetch(`/api/conversations/${id}/voice-fallback`, { method: 'POST' });
    return res.json();
  },
  async metrics() {
    return (await fetch('/api/metrics')).json() as Promise<MetricsSummary>;
  },
  async brands() {
    return (await fetch('/api/brands')).json() as Promise<{ items: BrandConfig[] }>;
  },
  async saveBrand(brand: BrandConfig) {
    const res = await fetch(`/api/brands/${encodeURIComponent(brand.brand)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(brand),
    });
    return res.json();
  },
  async seedDemo() {
    return (await fetch('/api/admin/seed-demo', { method: 'POST' })).json();
  },
  async pollTms(maxNew = 5) {
    return (await fetch('/api/admin/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ max_new: maxNew }),
    })).json();
  },
  async evalReport() {
    return (await fetch('/api/eval/report')).json();
  },
};

export const STATUS_META: Record<string, { label: string; cls: string }> = {
  resolved_rescued: { label: 'Rescued', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  resolved_rto: { label: 'RTO Confirmed', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  opted_out: { label: 'Opted Out (STOP)', cls: 'bg-slate-200 text-slate-700 border-slate-300' },
  closed_abuse: { label: 'Closed (Abuse)', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  escalated_ops: { label: 'Escalated to Ops', cls: 'bg-orange-100 text-orange-800 border-orange-200' },
  human_takeover: { label: 'Human Takeover', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  awaiting_confirmation: { label: 'Awaiting Confirm', cls: 'bg-sky-100 text-sky-800 border-sky-200' },
  reminder_sent: { label: 'Reminder Sent', cls: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  active: { label: 'Active', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
};

export const REASON_LABELS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Unreachable',
  ADDRESS_ISSUE: 'Address Issue',
  FUTURE_DELIVERY_REQUESTED: 'Future Slot',
  CUSTOMER_REFUSED: 'Refused / Not Ordered',
  COD_NOT_READY: 'COD Not Ready',
};

export const LANG_LABELS: Record<string, string> = {
  en: 'English',
  hinglish: 'Hinglish',
  hi: 'हिन्दी',
  ta: 'தமிழ்',
};
