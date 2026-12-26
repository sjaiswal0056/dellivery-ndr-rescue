import type { Conversation, Language, VoiceCallRecord } from '../types.js';
import type { AppStore } from '../store/store.js';
import { safeLog } from '../safety/pii.js';

export function buildVoiceScript(conv: Conversation): string {
  const brand = conv.brand;
  const awb = conv.awb;
  const lang: Language = conv.language;

  if (lang === 'hi') {
    return `नमस्ते, यह Dellivery की ओर से आपके ${brand} ऑर्डर (${awb}) के लिए ऑटोमेटेड कॉल है। आपकी डिलीवरी पूरी नहीं हो पाई थी। कल सुबह डिलीवरी के लिए 1 दबाएं, कल शाम के लिए 2 दबाएं, या ऑर्डर वापस करने के लिए 3 दबाएं। हमारी सहायता टीम से बात करने के लिए 0 दबाएं।`;
  }
  if (lang === 'ta') {
    return `வணக்கம், இது உங்கள் ${brand} ஆர்டர் (${awb}) குறித்த Dellivery அழைப்பு. நாளை காலை டெலிவரிக்கு 1 அழுத்தவும், நாளை மாலைக்கு 2 அழுத்தவும், திருப்பி அனுப்ப 3 அழுத்தவும், உதவிக்கு 0 அழுத்தவும்.`;
  }
  if (lang === 'hinglish') {
    return `Namaste, yeh Dellivery se aapke ${brand} order (${awb}) ke liye automated call hai. Kal subah delivery ke liye 1 dabayein, kal shaam ke liye 2 dabayein, ya return ke liye 3 dabayein. Ops team se baat karne ke liye 0 dabayein.`;
  }
  return `Hello, this is an automated delivery rescue call from Dellivery for your ${brand} order (${awb}). Press 1 for tomorrow morning delivery, press 2 for tomorrow evening, press 3 to confirm return, or press 0 to speak with our operations desk.`;
}

/**
 * Bonus feature: Outbound AI voice call fallback for customers who don't reply
 * after the single allowed WhatsApp reminder.
 * Strictly honors opt-out (STOP) before queueing!
 */
export function queueVoiceFallback(store: AppStore, conv: Conversation): VoiceCallRecord | null {
  if (conv.opted_out || store.isOptedOut(conv.awb, conv.customer_phone)) {
    const blocked: VoiceCallRecord = {
      id: `vc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      conversation_id: conv.id,
      awb: conv.awb,
      brand: conv.brand,
      language: conv.language,
      status: 'opted_out_blocked',
      script: '',
      provider: 'simulated',
      created_at: new Date().toISOString(),
    };
    store.addVoiceCall(blocked);
    safeLog('info', 'voice.fallback.blocked_opt_out', { conversation_id: conv.id, awb: conv.awb });
    return blocked;
  }

  const brandConfig = store.getBrandConfig(conv.brand);
  if (!brandConfig.voice_fallback_enabled) return null;

  // Dedupe: don't queue more than 1 voice call per conversation
  const existing = store.listVoiceCalls(conv.awb).find((v) => v.conversation_id === conv.id && v.status !== 'opted_out_blocked');
  if (existing) return existing;

  const call: VoiceCallRecord = {
    id: `vc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    conversation_id: conv.id,
    awb: conv.awb,
    brand: conv.brand,
    language: conv.language,
    status: 'queued',
    script: buildVoiceScript(conv),
    provider: 'simulated',
    created_at: new Date().toISOString(),
  };

  store.addVoiceCall(call);
  store.addTimeline({
    awb: conv.awb,
    conversation_id: conv.id,
    type: 'voice.fallback.queued',
    summary: `Outbound voice fallback queued (${conv.language}, simulated Twilio/Exotel adapter)`,
    payload: { call_id: call.id, provider: call.provider, language: call.language },
  });
  safeLog('info', 'voice.fallback.queued', {
    conversation_id: conv.id,
    awb: conv.awb,
    data: { call_id: call.id, language: call.language },
  });
  return call;
}
