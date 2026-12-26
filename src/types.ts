export type Language = 'en' | 'hinglish' | 'hi' | 'ta';

export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'FUTURE_DELIVERY_REQUESTED'
  | 'CUSTOMER_REFUSED'
  | 'COD_NOT_READY'
  | string;

export type DeliverySlot = 'morning' | 'afternoon' | 'evening';

export type ActionType =
  | 'reattempt'
  | 'address_update'
  | 'prepaid'
  | 'rto'
  | 'opt_out'
  | 'close_politely'
  | 'redirect'
  | 'no_promise'
  | 'no_reply';

export type ConversationStatus =
  | 'active'
  | 'awaiting_confirmation'
  | 'reminder_sent'
  | 'resolved_rescued'
  | 'resolved_rto'
  | 'opted_out'
  | 'escalated_ops'
  | 'human_takeover'
  | 'closed_abuse';

export interface NdrCustomer {
  name: string;
  phone?: string;
  preferred_language?: string | null;
}

export interface NdrAddress {
  line1: string;
  landmark?: string | null;
  city: string;
  pincode: string;
}

export interface NdrItem {
  sku?: string;
  name: string;
  qty: number;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: NdrCustomer;
  address: NdrAddress;
  items: NdrItem[];
  status?: 'open' | 'closed';
}

export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal' | 'concise';
  allowed_actions: Array<'reattempt' | 'address_update' | 'prepaid' | 'rto'>;
  enabled_languages: Language[];
  max_reminders: number;
  voice_fallback_enabled: boolean;
  ops_contact_number: string;
  custom_greeting_suffix?: string;
}

export interface ChatMessage {
  id: string;
  role: 'agent' | 'customer' | 'ops' | 'system';
  text: string;
  masked_text?: string;
  language?: Language;
  timestamp: string;
  channel?: 'whatsapp' | 'voice' | 'ops';
  metadata?: Record<string, unknown>;
}

export interface PendingOutcome {
  action: 'reattempt' | 'address_update' | 'prepaid' | 'rto';
  date?: string; // YYYY-MM-DD (IST)
  day_offset?: number;
  slot?: DeliverySlot;
  date_shifted_from_sunday?: boolean;
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
  pincode_verified?: boolean;
  note?: string;
  reason?: string;
}

export interface TimelineEvent {
  id: string;
  awb: string;
  conversation_id?: string;
  type:
    | 'ndr.ingested'
    | 'conversation.started'
    | 'message.inbound'
    | 'message.outbound'
    | 'pii.masked'
    | 'safety.blocked'
    | 'pincode.checked'
    | 'confirmation.requested'
    | 'confirmation.received'
    | 'tms.write.attempted'
    | 'tms.write.succeeded'
    | 'tms.write.deduplicated'
    | 'tms.write.failed'
    | 'reminder.sent'
    | 'voice.fallback.queued'
    | 'ops.takeover'
    | 'ops.handback'
    | 'ops.reply'
    | 'conversation.opt_out'
    | 'conversation.escalated'
    | 'conversation.closed';
  summary: string;
  payload?: Record<string, unknown>;
  timestamp: string;
}

export interface WriteRecord {
  idempotency_key: string;
  endpoint: string;
  payload: Record<string, unknown>;
  status: 'succeeded' | 'deduplicated' | 'failed';
  attempts: number;
  response?: Record<string, unknown>;
  error?: string;
  timestamp: string;
}

export interface VoiceCallRecord {
  id: string;
  conversation_id: string;
  awb: string;
  brand: string;
  language: Language;
  status: 'queued' | 'ringing' | 'completed' | 'no_answer' | 'opted_out_blocked';
  script: string;
  provider: 'simulated' | 'twilio' | 'exotel';
  dtmf_outcome?: string;
  created_at: string;
  completed_at?: string;
}

export interface Conversation {
  id: string;
  awb: string;
  ndr_id: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark: string;
  status: ConversationStatus;
  language: Language;
  language_locked: boolean;
  customer_name_masked: string;
  customer_name: string;
  customer_phone?: string;
  city: string;
  cod_amount: number;
  payment_mode: string;
  attempt_no: number;
  items_summary: string;
  current_address: NdrAddress;
  messages: ChatMessage[];
  pending_outcome: PendingOutcome | null;
  final_outcome: PendingOutcome | null;
  draft_address: Partial<{ line1: string; landmark: string; city: string; pincode: string }>;
  draft_reattempt: Partial<{ date: string; day_offset: number; slot: DeliverySlot; date_shifted_from_sunday: boolean }>;
  rejected_pincodes: string[];
  reminder_count: number;
  human_takeover: boolean;
  opted_out: boolean;
  last_action?: ActionType;
  last_masked_prompt?: string;
  llm_calls: number;
  llm_tokens_est: number;
  tms_api_key_hash?: string;
  writes: WriteRecord[];
  created_at: string;
  updated_at: string;
  resolved_at?: string;
  last_customer_reply_at?: string;
  last_agent_message_at: string;
  // Eval metadata (never exposed externally as PII)
  is_eval?: boolean;
  source: 'eval_hook' | 'poller' | 'webhook' | 'chat_simulator';
}

export interface SafeLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  conversation_id?: string;
  awb?: string;
  data?: Record<string, unknown>;
}
