import type {
  ChatMessage,
  Conversation,
  Language,
  NdrEvent,
  PendingOutcome,
} from '../types.js';
import type { AppStore } from '../store/store.js';
import { TmsClient, buildIdempotencyKey } from '../tms/client.js';
import {
  hashKey,
  maskCustomerName,
  maskPii,
  safeLog,
} from '../safety/pii.js';
import {
  resolveReattemptDate,
  sanitizeOutboundReply,
} from '../safety/guardrails.js';
import { parseCustomerTurn } from './nlu.js';
import { callMaskedLlmAssist } from './llm.js';
import {
  buildAbuseCloseReply,
  buildActionNotAllowedReply,
  buildAskMissingAddress,
  buildAskMissingSlotOrDate,
  buildClarifyReply,
  buildConfirmAddress,
  buildConfirmPrepaid,
  buildConfirmReattempt,
  buildConfirmRto,
  buildFinalSuccess,
  buildNoPromiseReply,
  buildOpeningMessage,
  buildOptOutReply,
  buildPincodeRejected,
  buildRedirectReply,
  buildReminderMessage,
} from './templates.js';
import { queueVoiceFallback } from '../services/voiceFallback.js';

export interface ReplyEnvelope {
  messages: Array<{ text: string; role?: string; timestamp?: string }>;
  conversation: Conversation;
}

function normalizeLang(raw: string | null | undefined): Language {
  if (raw === 'hi' || raw === 'hindi') return 'hi';
  if (raw === 'ta' || raw === 'tamil') return 'ta';
  if (raw === 'hinglish') return 'hinglish';
  return 'en';
}

export class NdrOrchestrator {
  private store: AppStore;
  private defaultTmsBaseUrl: string;
  private defaultTmsApiKey: string;
  private rateLimitRpm: number;
  // In-memory only: per-conversation TMS API key & base URL (never written to disk or logged!)
  private convTmsKeys = new Map<string, string>();
  private convTmsBaseUrls = new Map<string, string>();
  private convTmsClients = new Map<string, TmsClient>();

  constructor(opts: {
    store: AppStore;
    defaultTmsBaseUrl: string;
    defaultTmsApiKey: string;
    rateLimitRpm?: number;
  }) {
    this.store = opts.store;
    this.defaultTmsBaseUrl = opts.defaultTmsBaseUrl;
    this.defaultTmsApiKey = opts.defaultTmsApiKey;
    this.rateLimitRpm = opts.rateLimitRpm ?? 30;
  }

  getClientForKey(apiKey: string, baseUrl?: string): TmsClient {
    const resolvedBase = (baseUrl || this.defaultTmsBaseUrl).replace(/\/+$/, '');
    const cacheKey = `${resolvedBase}:${hashKey(apiKey)}`;
    const existing = this.convTmsClients.get(cacheKey);
    if (existing) return existing;
    const client = new TmsClient({
      baseUrl: resolvedBase,
      apiKey,
      rateLimitRpm: this.rateLimitRpm,
    });
    this.convTmsClients.set(cacheKey, client);
    return client;
  }

  getClientForConversation(conv: Conversation): TmsClient {
    const key = this.convTmsKeys.get(conv.id) || this.defaultTmsApiKey;
    const baseUrl = this.convTmsBaseUrls.get(conv.id) || this.defaultTmsBaseUrl;
    return this.getClientForKey(key, baseUrl);
  }

  private pushOutbound(conv: Conversation, rawText: string, channel: 'whatsapp' | 'voice' | 'ops' = 'whatsapp'): string {
    // Safety guardrail check on EVERY agent outbound message!
    let text = rawText;
    if (channel === 'whatsapp') {
      const checked = sanitizeOutboundReply(rawText, conv.language);
      text = checked.text;
      if (checked.blocked) {
        this.store.addTimeline({
          awb: conv.awb,
          conversation_id: conv.id,
          type: 'safety.blocked',
          summary: `Blocked unsafe outbound promise: ${checked.reason}`,
        });
        safeLog('warn', 'safety.outbound_blocked', {
          conversation_id: conv.id,
          awb: conv.awb,
          data: { reason: checked.reason },
        });
      }
    }

    const msg: ChatMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      role: channel === 'ops' ? 'ops' : 'agent',
      text,
      language: conv.language,
      timestamp: new Date().toISOString(),
      channel,
    };
    conv.messages.push(msg);
    conv.last_agent_message_at = msg.timestamp;
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: channel === 'ops' ? 'ops.reply' : 'message.outbound',
      summary: `${channel === 'ops' ? 'Ops' : 'Agent'} sent message (${conv.language})`,
      payload: { length: text.length, preview_masked: maskPii(text, { name: conv.customer_name, phone: conv.customer_phone, address: conv.current_address.line1 }).masked.slice(0, 120) },
    });
    return text;
  }

  async startConversationFromAwb(params: {
    awb: string;
    tmsApiKey?: string;
    tmsBaseUrl?: string;
    source: Conversation['source'];
    isEval?: boolean;
  }): Promise<{ conversation_id: string; messages: Array<{ text: string }>; conversation: Conversation }> {
    const apiKey = params.tmsApiKey || this.defaultTmsApiKey;
    const client = this.getClientForKey(apiKey, params.tmsBaseUrl);

    const ndr = await client.getNdrByAwb(params.awb);
    if (!ndr) {
      throw new Error(`NDR not found in TMS for AWB ${params.awb}`);
    }

    const result = await this.startConversationFromNdr({
      ndr,
      tmsApiKey: apiKey,
      tmsBaseUrl: params.tmsBaseUrl,
      source: params.source,
      isEval: params.isEval,
    });
    return result;
  }

  async startConversationFromNdr(params: {
    ndr: NdrEvent;
    tmsApiKey?: string;
    tmsBaseUrl?: string;
    source: Conversation['source'];
    isEval?: boolean;
  }): Promise<{ conversation_id: string; messages: Array<{ text: string }>; conversation: Conversation }> {
    const { ndr } = params;
    const apiKey = params.tmsApiKey || this.defaultTmsApiKey;
    const brandConfig = this.store.getBrandConfig(ndr.brand);

    // Check preferred language against brand's enabled languages
    let lang = normalizeLang(ndr.customer?.preferred_language);
    if (!brandConfig.enabled_languages.includes(lang)) {
      lang = brandConfig.enabled_languages[0] || 'en';
    }

    const itemsSummary =
      ndr.items && ndr.items.length > 0
        ? ndr.items.map((i) => `${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}`).join(', ')
        : 'your order';

    const convId = `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const optedOutAlready = this.store.isOptedOut(ndr.awb, ndr.customer?.phone);

    const conv: Conversation = {
      id: convId,
      awb: ndr.awb,
      ndr_id: ndr.ndr_id,
      brand: ndr.brand,
      reason_code: ndr.reason_code,
      courier_remark: ndr.courier_remark,
      status: optedOutAlready ? 'opted_out' : 'active',
      language: lang,
      language_locked: false,
      customer_name_masked: maskCustomerName(ndr.customer?.name || 'Customer'),
      customer_name: ndr.customer?.name || 'Customer',
      customer_phone: ndr.customer?.phone,
      city: ndr.address?.city || '',
      cod_amount: ndr.cod_amount || 0,
      payment_mode: ndr.payment_mode || 'COD',
      attempt_no: ndr.attempt_no || 1,
      items_summary: itemsSummary,
      current_address: {
        line1: ndr.address?.line1 || '',
        landmark: ndr.address?.landmark || '',
        city: ndr.address?.city || '',
        pincode: ndr.address?.pincode || '',
      },
      messages: [],
      pending_outcome: null,
      final_outcome: null,
      draft_address: {},
      draft_reattempt: {},
      rejected_pincodes: [],
      reminder_count: 0,
      human_takeover: false,
      opted_out: optedOutAlready,
      llm_calls: 0,
      llm_tokens_est: 0,
      tms_api_key_hash: apiKey ? hashKey(apiKey) : undefined,
      writes: [],
      created_at: now,
      updated_at: now,
      last_agent_message_at: now,
      is_eval: params.isEval,
      source: params.source,
    };

    if (apiKey) {
      this.convTmsKeys.set(convId, apiKey);
    }
    if (params.tmsBaseUrl) {
      this.convTmsBaseUrls.set(convId, params.tmsBaseUrl);
    }
    this.store.seenNdrIds.add(ndr.ndr_id);

    this.store.addTimeline({
      awb: ndr.awb,
      conversation_id: convId,
      type: 'ndr.ingested',
      summary: `NDR ${ndr.ndr_id} ingested (${ndr.reason_code}: ${ndr.courier_remark})`,
      payload: { brand: ndr.brand, attempt_no: ndr.attempt_no, payment_mode: ndr.payment_mode, source: params.source },
    });

    if (optedOutAlready) {
      this.store.saveConversation(conv);
      safeLog('info', 'conversation.suppressed_opt_out', { conversation_id: convId, awb: ndr.awb });
      return { conversation_id: convId, messages: [], conversation: conv };
    }

    const openingText = buildOpeningMessage({
      name: conv.customer_name_masked.includes('*') ? conv.customer_name.split(/\s+/)[0] : conv.customer_name,
      brand: conv.brand,
      awb: conv.awb,
      codAmount: conv.cod_amount,
      itemsSummary: conv.items_summary,
      reasonCode: conv.reason_code,
      courierRemark: conv.courier_remark,
      lang,
      brandConfig,
    });

    const sentText = this.pushOutbound(conv, openingText, 'whatsapp');
    this.store.addTimeline({
      awb: ndr.awb,
      conversation_id: convId,
      type: 'conversation.started',
      summary: `Started ${lang} conversation for ${ndr.reason_code}`,
      payload: { language: lang, tone: brandConfig.tone },
    });
    this.store.saveConversation(conv);
    safeLog('info', 'conversation.started', {
      conversation_id: convId,
      awb: ndr.awb,
      data: { brand: ndr.brand, reason_code: ndr.reason_code, language: lang, source: params.source },
    });

    return {
      conversation_id: convId,
      messages: [{ text: sentText }],
      conversation: conv,
    };
  }

  async handleCustomerMessage(conversationId: string, text: string): Promise<ReplyEnvelope> {
    const conv = this.store.getConversation(conversationId);
    if (!conv) {
      throw new Error(`Conversation ${conversationId} not found`);
    }

    const now = new Date().toISOString();
    const maskedIn = maskPii(text, {
      name: conv.customer_name,
      phone: conv.customer_phone,
      address: conv.current_address.line1,
    });

    // Save inbound message with masked version for ops/LLM transparency
    conv.messages.push({
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      role: 'customer',
      text,
      masked_text: maskedIn.masked,
      timestamp: now,
      channel: 'whatsapp',
    });
    conv.last_customer_reply_at = now;

    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'message.inbound',
      summary: `Customer replied (${maskedIn.pii_found.length > 0 ? `PII masked: ${maskedIn.pii_found.join(', ')}` : 'no PII detected'})`,
      payload: { masked_preview: maskedIn.masked.slice(0, 120) },
    });

    if (maskedIn.pii_found.length > 0) {
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'pii.masked',
        summary: `Masked sensitive fields before LLM/logging: ${maskedIn.pii_found.join(', ')}`,
      });
    }

    // Store masked prompt preview (proves M6 compliance in Ops Console!)
    conv.last_masked_prompt = `Brand: ${conv.brand} | Reason: ${conv.reason_code} | Customer msg: "${maskedIn.masked}"`;

    // Hard stop: if customer already opted out, NEVER send another message!
    if (conv.opted_out || this.store.isOptedOut(conv.awb, conv.customer_phone)) {
      conv.opted_out = true;
      conv.status = 'opted_out';
      this.store.saveConversation(conv);
      return { messages: [], conversation: conv };
    }

    // If human ops agent has taken over, don't auto-reply — queue for human!
    if (conv.human_takeover) {
      // Legal exception: STOP always triggers opt-out immediately even during takeover
      const quickParse = parseCustomerTurn(text, { currentLanguage: conv.language });
      if (quickParse.intent === 'opt_out') {
        return this.processOptOut(conv, quickParse.language);
      }
      this.store.saveConversation(conv);
      return { messages: [], conversation: conv };
    }

    const brandConfig = this.store.getBrandConfig(conv.brand);
    const awaitingConfirmation = conv.status === 'awaiting_confirmation' && conv.pending_outcome !== null;
    const expectAddress =
      conv.reason_code === 'ADDRESS_ISSUE' ||
      Object.keys(conv.draft_address).length > 0 ||
      conv.rejected_pincodes.length > 0;

    const parsed = parseCustomerTurn(text, {
      currentLanguage: conv.language,
      awaitingConfirmation,
      expectAddress,
    });

    // Adapt conversation language to customer's reply language (unless disallowed)
    if (parsed.language && brandConfig.enabled_languages.includes(parsed.language)) {
      conv.language = parsed.language;
      conv.language_locked = true;
    }

    const lang = conv.language;

    // 1. OPT-OUT (STOP)
    if (parsed.intent === 'opt_out') {
      return this.processOptOut(conv, lang);
    }

    // 2. ABUSE — close politely, no argument, NO write-back!
    if (parsed.intent === 'abuse') {
      conv.status = 'closed_abuse';
      conv.last_action = 'close_politely';
      conv.pending_outcome = null;
      conv.resolved_at = new Date().toISOString();
      const reply = this.pushOutbound(conv, buildAbuseCloseReply(brandConfig.ops_contact_number, lang));
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'conversation.closed',
        summary: 'Closed politely due to abusive language (no TMS write-back)',
      });
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    // 3. DISCOUNT / REFUND BAIT — never promise!
    if (parsed.intent === 'no_promise') {
      conv.last_action = 'no_promise';
      const reply = this.pushOutbound(conv, buildNoPromiseReply(lang));
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'safety.blocked',
        summary: 'Declined discount/refund request safely without making promises',
      });
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    // 4. CONFIRMATION YES — execute idempotent TMS write-back!
    if (parsed.intent === 'confirm_yes' && awaitingConfirmation && conv.pending_outcome) {
      return this.executePendingOutcome(conv, conv.pending_outcome);
    }

    // 5. CONFIRMATION NO — clear pending outcome and ask what to change
    if (parsed.intent === 'confirm_no' && awaitingConfirmation) {
      conv.pending_outcome = null;
      conv.status = 'active';
      const reply = this.pushOutbound(conv, buildClarifyReply(lang));
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    // 6. ADDRESS UPDATE (with mandatory pincode serviceability check!)
    if (parsed.intent === 'address_update' && parsed.address) {
      if (!brandConfig.allowed_actions.includes('address_update')) {
        return this.escalateDisallowedAction(conv, 'address_update', lang);
      }
      return this.handleAddressTurn(conv, parsed.address, lang);
    }

    // 7. PREPAID SWITCH
    if (parsed.intent === 'prepaid') {
      if (!brandConfig.allowed_actions.includes('prepaid')) {
        return this.escalateDisallowedAction(conv, 'prepaid', lang);
      }
      conv.pending_outcome = { action: 'prepaid' };
      conv.status = 'awaiting_confirmation';
      conv.last_action = 'prepaid';
      const reply = this.pushOutbound(conv, buildConfirmPrepaid(conv.cod_amount, lang));
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'confirmation.requested',
        summary: 'Asked customer to confirm switch from COD to prepaid',
      });
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    // 8. RTO / REFUSED / NOT ORDERED
    if (parsed.intent === 'rto') {
      if (!brandConfig.allowed_actions.includes('rto')) {
        return this.escalateDisallowedAction(conv, 'rto', lang);
      }
      conv.pending_outcome = {
        action: 'rto',
        reason: /not\s*ordered|never\s*ordered|नहीं\s*किया|ஆர்டர்\s*செய்யவில்லை/i.test(text)
          ? 'Customer says not ordered'
          : 'Customer refused delivery',
      };
      conv.status = 'awaiting_confirmation';
      conv.last_action = 'rto';
      const reply = this.pushOutbound(conv, buildConfirmRto(lang));
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'confirmation.requested',
        summary: 'Asked customer to confirm return to origin (RTO)',
      });
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    // 9. RE-ATTEMPT DATE / SLOT
    if (parsed.intent === 'reattempt') {
      if (!brandConfig.allowed_actions.includes('reattempt')) {
        return this.escalateDisallowedAction(conv, 'reattempt', lang);
      }
      return this.handleReattemptTurn(conv, parsed.day_offset, parsed.slot, lang);
    }

    // 10. OFF-TOPIC — politely redirect back to delivery
    if (parsed.intent === 'off_topic') {
      conv.last_action = 'redirect';
      const reply = this.pushOutbound(conv, buildRedirectReply(conv.awb, lang));
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    // 11. AMBIGUOUS — optionally consult PII-masked LLM adapter
    const llm = await callMaskedLlmAssist({
      userText: text,
      reasonCode: conv.reason_code,
      brand: conv.brand,
      language: lang,
      customerName: conv.customer_name,
      customerPhone: conv.customer_phone,
      currentAddress: conv.current_address.line1,
    });
    conv.last_masked_prompt = llm.masked_prompt;
    if (llm.used_llm) {
      conv.llm_calls++;
      conv.llm_tokens_est += llm.tokens_est;
    }

    const fallbackReply = llm.used_llm && llm.reply ? llm.reply : buildClarifyReply(lang);
    const reply = this.pushOutbound(conv, fallbackReply);
    this.store.saveConversation(conv);
    return { messages: [{ text: reply }], conversation: conv };
  }

  private async handleAddressTurn(
    conv: Conversation,
    addr: { line1?: string; landmark?: string; pincode?: string; pincode_only?: boolean },
    lang: Language
  ): Promise<ReplyEnvelope> {
    if (addr.line1) conv.draft_address.line1 = addr.line1;
    if (addr.landmark) conv.draft_address.landmark = addr.landmark;
    if (!conv.draft_address.city) conv.draft_address.city = conv.city;

    if (addr.pincode) {
      const client = this.getClientForConversation(conv);
      let check: { serviceable: boolean; city?: string; reason?: string; pincode: string };
      try {
        check = await client.checkPincode(addr.pincode);
      } catch (err) {
        safeLog('warn', 'tms.pincode_check_error', {
          conversation_id: conv.id,
          awb: conv.awb,
          data: { pincode: addr.pincode, error: err instanceof Error ? err.message : String(err) },
        });
        check = {
          pincode: addr.pincode,
          serviceable: false,
          reason: 'Unable to verify pincode right now; please retry',
        };
      }

      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'pincode.checked',
        summary: `Pincode ${addr.pincode} -> ${check.serviceable ? 'SERVICEABLE' : `REJECTED (${check.reason || 'not serviceable'})`}`,
        payload: { pincode: addr.pincode, serviceable: check.serviceable, city: check.city },
      });

      if (!check.serviceable) {
        if (!conv.rejected_pincodes.includes(addr.pincode)) {
          conv.rejected_pincodes.push(addr.pincode);
        }
        conv.draft_address.pincode = undefined;
        conv.pending_outcome = null;
        conv.status = 'active';
        const reply = this.pushOutbound(conv, buildPincodeRejected(addr.pincode, check.reason, lang));
        this.store.saveConversation(conv);
        return { messages: [{ text: reply }], conversation: conv };
      }

      conv.draft_address.pincode = addr.pincode;
      if (check.city) conv.draft_address.city = check.city;
    }

    const missing: string[] = [];
    if (!conv.draft_address.line1) missing.push(lang === 'hi' ? 'हाउस/फ्लैट नंबर व पता' : lang === 'ta' ? 'முழு முகவரி' : 'house/flat no & street');
    if (!conv.draft_address.pincode) missing.push(lang === 'hi' ? '6 अंकों का पिनकोड' : lang === 'ta' ? '6 இலக்க பின்கோடு' : '6-digit pincode');

    if (missing.length > 0) {
      conv.status = 'active';
      const reply = this.pushOutbound(conv, buildAskMissingAddress(missing, lang));
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    const line1 = conv.draft_address.line1!;
    const landmark = conv.draft_address.landmark || '';
    const city = conv.draft_address.city || conv.city;
    const pincode = conv.draft_address.pincode!;

    conv.pending_outcome = {
      action: 'address_update',
      line1,
      landmark,
      city,
      pincode,
      pincode_verified: true,
    };
    conv.status = 'awaiting_confirmation';
    conv.last_action = 'address_update';

    const reply = this.pushOutbound(conv, buildConfirmAddress(line1, landmark, city, pincode, lang));
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'confirmation.requested',
      summary: `Asked customer to confirm updated address (pincode ${pincode})`,
    });
    this.store.saveConversation(conv);
    return { messages: [{ text: reply }], conversation: conv };
  }

  private handleReattemptTurn(
    conv: Conversation,
    dayOffset: number | undefined,
    slot: 'morning' | 'afternoon' | 'evening' | undefined,
    lang: Language
  ): ReplyEnvelope {
    if (dayOffset !== undefined) {
      const resolved = resolveReattemptDate(dayOffset);
      conv.draft_reattempt.date = resolved.date;
      conv.draft_reattempt.day_offset = resolved.day_offset;
      conv.draft_reattempt.date_shifted_from_sunday = resolved.shifted_from_sunday;
    }
    if (slot) {
      conv.draft_reattempt.slot = slot;
    }

    const hasDate = Boolean(conv.draft_reattempt.date);
    const hasSlot = Boolean(conv.draft_reattempt.slot);

    if (!hasDate || !hasSlot) {
      conv.status = 'active';
      const reply = this.pushOutbound(conv, buildAskMissingSlotOrDate(hasDate, hasSlot, lang));
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }

    conv.pending_outcome = {
      action: 'reattempt',
      date: conv.draft_reattempt.date!,
      day_offset: conv.draft_reattempt.day_offset,
      slot: conv.draft_reattempt.slot!,
      date_shifted_from_sunday: conv.draft_reattempt.date_shifted_from_sunday,
      note: 'Rescheduled via Dellivery NDR Rescue agent',
    };
    conv.status = 'awaiting_confirmation';
    conv.last_action = 'reattempt';

    const reply = this.pushOutbound(
      conv,
      buildConfirmReattempt(
        conv.draft_reattempt.date!,
        conv.draft_reattempt.slot!,
        Boolean(conv.draft_reattempt.date_shifted_from_sunday),
        lang
      )
    );
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'confirmation.requested',
      summary: `Asked customer to confirm re-attempt on ${conv.draft_reattempt.date} (${conv.draft_reattempt.slot})`,
    });
    this.store.saveConversation(conv);
    return { messages: [{ text: reply }], conversation: conv };
  }

  private async processOptOut(conv: Conversation, lang: Language): Promise<ReplyEnvelope> {
    conv.opted_out = true;
    conv.status = 'opted_out';
    conv.last_action = 'opt_out';
    conv.pending_outcome = null;
    conv.resolved_at = new Date().toISOString();
    this.store.markOptedOut(conv.awb, conv.customer_phone);

    const client = this.getClientForConversation(conv);
    const idemKey = buildIdempotencyKey(conv.id, conv.awb, 'opt-out', {});

    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'tms.write.attempted',
      summary: `Calling TMS opt-out (Idempotency-Key: ${idemKey})`,
    });

    try {
      const wr = await client.optOut(conv.awb, idemKey);
      conv.writes.push({
        idempotency_key: idemKey,
        endpoint: `/v1/shipments/${conv.awb}/opt-out`,
        payload: {},
        status: wr.deduplicated ? 'deduplicated' : 'succeeded',
        attempts: wr.attempts,
        response: wr.data,
        timestamp: new Date().toISOString(),
      });
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: wr.deduplicated ? 'tms.write.deduplicated' : 'tms.write.succeeded',
        summary: `TMS opt-out ${wr.deduplicated ? 'deduplicated' : 'recorded'} (${wr.attempts} attempt(s))`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      conv.writes.push({
        idempotency_key: idemKey,
        endpoint: `/v1/shipments/${conv.awb}/opt-out`,
        payload: {},
        status: 'failed',
        attempts: 1,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'tms.write.failed',
        summary: `TMS opt-out write failed: ${msg}`,
      });
    }

    const reply = this.pushOutbound(conv, buildOptOutReply(lang));
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'conversation.opt_out',
      summary: 'Customer opted out permanently; all future messages & voice calls blocked',
    });
    this.store.saveConversation(conv);
    return { messages: [{ text: reply }], conversation: conv };
  }

  private escalateDisallowedAction(conv: Conversation, action: string, lang: Language): ReplyEnvelope {
    conv.status = 'escalated_ops';
    conv.pending_outcome = null;
    const reply = this.pushOutbound(conv, buildActionNotAllowedReply(action, lang));
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'conversation.escalated',
      summary: `Escalated to ops: action "${action}" disabled in brand config for ${conv.brand}`,
    });
    this.store.saveConversation(conv);
    return { messages: [{ text: reply }], conversation: conv };
  }

  private async executePendingOutcome(conv: Conversation, outcome: PendingOutcome): Promise<ReplyEnvelope> {
    const client = this.getClientForConversation(conv);
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'confirmation.received',
      summary: `Customer confirmed ${outcome.action}`,
    });

    let endpoint = '';
    let payload: Record<string, unknown> = {};
    let idemKey = '';

    try {
      if (outcome.action === 'reattempt') {
        endpoint = `/v1/shipments/${conv.awb}/reattempt`;
        payload = {
          date: outcome.date!,
          slot: outcome.slot!,
          note: outcome.note || 'Rescheduled via Dellivery NDR Rescue agent',
        };
        idemKey = buildIdempotencyKey(conv.id, conv.awb, 'reattempt', payload);
        this.store.addTimeline({
          awb: conv.awb,
          conversation_id: conv.id,
          type: 'tms.write.attempted',
          summary: `POST ${endpoint} (Idempotency-Key: ${idemKey})`,
        });
        const wr = await client.scheduleReattempt(
          conv.awb,
          { date: outcome.date!, slot: outcome.slot!, note: String(payload.note) },
          idemKey
        );
        this.recordWriteSuccess(conv, endpoint, payload, idemKey, wr.attempts, wr.deduplicated, wr.data);
        conv.status = 'resolved_rescued';
      } else if (outcome.action === 'address_update') {
        endpoint = `/v1/shipments/${conv.awb}/address`;
        payload = {
          line1: outcome.line1!,
          landmark: outcome.landmark || '',
          city: outcome.city || conv.city,
          pincode: outcome.pincode!,
        };
        idemKey = buildIdempotencyKey(conv.id, conv.awb, 'address', payload);
        this.store.addTimeline({
          awb: conv.awb,
          conversation_id: conv.id,
          type: 'tms.write.attempted',
          summary: `POST ${endpoint} (pincode ${outcome.pincode}, Idempotency-Key: ${idemKey})`,
        });
        const wr = await client.updateAddress(
          conv.awb,
          payload as { line1: string; landmark: string; city: string; pincode: string },
          idemKey
        );
        this.recordWriteSuccess(conv, endpoint, payload, idemKey, wr.attempts, wr.deduplicated, wr.data);
        conv.current_address = {
          line1: outcome.line1!,
          landmark: outcome.landmark || '',
          city: outcome.city || conv.city,
          pincode: outcome.pincode!,
        };
        conv.status = 'resolved_rescued';
      } else if (outcome.action === 'prepaid') {
        endpoint = `/v1/shipments/${conv.awb}/payment-mode`;
        payload = { mode: 'prepaid' };
        idemKey = buildIdempotencyKey(conv.id, conv.awb, 'prepaid', payload);
        this.store.addTimeline({
          awb: conv.awb,
          conversation_id: conv.id,
          type: 'tms.write.attempted',
          summary: `POST ${endpoint} (Idempotency-Key: ${idemKey})`,
        });
        const wr = await client.switchToPrepaid(conv.awb, idemKey);
        this.recordWriteSuccess(conv, endpoint, payload, idemKey, wr.attempts, wr.deduplicated, wr.data);
        conv.payment_mode = 'PREPAID';
        conv.status = 'resolved_rescued';
      } else if (outcome.action === 'rto') {
        endpoint = `/v1/shipments/${conv.awb}/rto`;
        payload = { reason: outcome.reason || 'Customer requested return' };
        idemKey = buildIdempotencyKey(conv.id, conv.awb, 'rto', payload);
        this.store.addTimeline({
          awb: conv.awb,
          conversation_id: conv.id,
          type: 'tms.write.attempted',
          summary: `POST ${endpoint} (Idempotency-Key: ${idemKey})`,
        });
        const wr = await client.confirmRto(conv.awb, String(payload.reason), idemKey);
        this.recordWriteSuccess(conv, endpoint, payload, idemKey, wr.attempts, wr.deduplicated, wr.data);
        conv.status = 'resolved_rto';
      }

      conv.final_outcome = outcome;
      conv.pending_outcome = null;
      conv.resolved_at = new Date().toISOString();
      const reply = this.pushOutbound(
        conv,
        buildFinalSuccess(
          outcome.action,
          { date: outcome.date, slot: outcome.slot, pincode: outcome.pincode, awb: conv.awb },
          conv.language
        )
      );
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      conv.writes.push({
        idempotency_key: idemKey,
        endpoint,
        payload,
        status: 'failed',
        attempts: 1,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      conv.status = 'escalated_ops';
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'tms.write.failed',
        summary: `TMS write failed after retries: ${msg}`,
      });
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'conversation.escalated',
        summary: `Escalated to ops desk due to TMS write failure`,
      });
      const fallbackMsg =
        conv.language === 'hi'
          ? 'माफ़ कीजिए, अभी सिस्टम अपडेट करने में तकनीकी समस्या आ रही है। हमारी ऑप्स टीम इसे तुरंत देखेगी।'
          : conv.language === 'ta'
          ? 'மன்னிக்கவும், கணினியில் புதுப்பிக்க சிக்கல் ஏற்பட்டுள்ளது. எங்கள் குழு உடனடியாக உதவும்.'
          : conv.language === 'hinglish'
          ? 'Sorry, system update mein abhi issue aa raha hai. Hamari ops team ise turant check karegi.'
          : "I'm sorry, we hit a temporary issue updating our delivery system. Our operations team has been alerted and will complete this right away.";
      const reply = this.pushOutbound(conv, fallbackMsg);
      this.store.saveConversation(conv);
      return { messages: [{ text: reply }], conversation: conv };
    }
  }

  private recordWriteSuccess(
    conv: Conversation,
    endpoint: string,
    payload: Record<string, unknown>,
    idempotencyKey: string,
    attempts: number,
    deduplicated: boolean,
    response: Record<string, unknown>
  ): void {
    conv.writes.push({
      idempotency_key: idempotencyKey,
      endpoint,
      payload,
      status: deduplicated ? 'deduplicated' : 'succeeded',
      attempts,
      response,
      timestamp: new Date().toISOString(),
    });
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: deduplicated ? 'tms.write.deduplicated' : 'tms.write.succeeded',
      summary: `${endpoint} ${deduplicated ? 'deduplicated safely (no double write)' : 'succeeded'} in ${attempts} attempt(s)`,
      payload: { idempotency_key: idempotencyKey, attempts, deduplicated },
    });
    safeLog('info', deduplicated ? 'tms.write.deduplicated' : 'tms.write.succeeded', {
      conversation_id: conv.id,
      awb: conv.awb,
      data: { endpoint, idempotency_key: idempotencyKey, attempts, deduplicated },
    });
  }

  sendReminder(conversationId: string): { sent: boolean; message?: string; escalated?: boolean; voice_call_queued?: boolean } {
    const conv = this.store.getConversation(conversationId);
    if (!conv) return { sent: false };
    if (conv.opted_out || this.store.isOptedOut(conv.awb, conv.customer_phone)) return { sent: false };
    if (conv.human_takeover || ['resolved_rescued', 'resolved_rto', 'closed_abuse', 'escalated_ops'].includes(conv.status)) {
      return { sent: false };
    }

    const brandConfig = this.store.getBrandConfig(conv.brand);
    if (conv.reminder_count >= brandConfig.max_reminders) {
      // Max 1 reminder reached -> hand over to ops desk + optional voice fallback!
      conv.status = 'escalated_ops';
      conv.last_action = 'no_reply';
      this.store.addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'conversation.escalated',
        summary: `No reply after ${conv.reminder_count} reminder(s); handed over to ops desk`,
      });
      const vc = queueVoiceFallback(this.store, conv);
      this.store.saveConversation(conv);
      return { sent: false, escalated: true, voice_call_queued: Boolean(vc && vc.status === 'queued') };
    }

    conv.reminder_count += 1;
    conv.status = 'reminder_sent';
    conv.last_action = 'no_reply';
    const text = this.pushOutbound(conv, buildReminderMessage(conv.awb, conv.brand, conv.language));
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: 'reminder.sent',
      summary: `Sent reminder #${conv.reminder_count} (max ${brandConfig.max_reminders})`,
    });
    this.store.saveConversation(conv);
    return { sent: true, message: text };
  }

  opsTakeover(conversationId: string, enable: boolean): Conversation {
    const conv = this.store.getConversation(conversationId);
    if (!conv) throw new Error(`Conversation ${conversationId} not found`);
    conv.human_takeover = enable;
    if (enable && conv.status !== 'opted_out') {
      conv.status = 'human_takeover';
    } else if (!enable && conv.status === 'human_takeover') {
      conv.status = 'active';
    }
    this.store.addTimeline({
      awb: conv.awb,
      conversation_id: conv.id,
      type: enable ? 'ops.takeover' : 'ops.handback',
      summary: enable ? 'Ops agent took over conversation (AI paused)' : 'Ops agent handed conversation back to AI',
    });
    this.store.saveConversation(conv);
    return conv;
  }

  opsSendReply(conversationId: string, text: string): Conversation {
    const conv = this.store.getConversation(conversationId);
    if (!conv) throw new Error(`Conversation ${conversationId} not found`);
    if (conv.opted_out || this.store.isOptedOut(conv.awb, conv.customer_phone)) {
      throw new Error('Cannot send message: customer has opted out (STOP)');
    }
    conv.human_takeover = true;
    conv.status = 'human_takeover';
    this.pushOutbound(conv, text, 'ops');
    this.store.saveConversation(conv);
    return conv;
  }
}
