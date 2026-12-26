import type { Conversation } from '../types.js';
import type { AppStore } from '../store/store.js';

// Realistic unit cost assumptions for India WhatsApp Business + Cloud + Optional LLM + Voice
export const COST_RATES_INR = {
  whatsapp_utility_template: 0.145, // Meta India utility conversation rate (₹/msg)
  whatsapp_session_reply: 0.02,     // Compute/BSP session fee estimate (₹/msg)
  llm_per_1k_tokens: 0.015,         // Gemini Flash / GPT-4o-mini blended estimate
  voice_call_per_attempt: 1.10,     // Exotel/Knowlarity ~30s AI IVR call
  rto_cost_saved_avg: 175,          // Midpoint of ₹150–₹200 two-way freight per brief
};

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
}

export function computeConversationCostInr(conv: Conversation, voiceCallsCount = 0): number {
  const outboundMsgs = conv.messages.filter((m) => m.role === 'agent').length;
  const templates = outboundMsgs > 0 ? 1 : 0;
  const sessionReplies = Math.max(0, outboundMsgs - 1);
  const llmCost = (conv.llm_tokens_est / 1000) * COST_RATES_INR.llm_per_1k_tokens;
  const voiceCost = voiceCallsCount * COST_RATES_INR.voice_call_per_attempt;
  return Number(
    (
      templates * COST_RATES_INR.whatsapp_utility_template +
      sessionReplies * COST_RATES_INR.whatsapp_session_reply +
      llmCost +
      voiceCost
    ).toFixed(4)
  );
}

export function computeMetrics(store: AppStore): MetricsSummary {
  const convs = Array.from(store.conversations.values());
  const voiceByConv = new Map<string, number>();
  for (const vc of store.voiceCalls) {
    if (vc.status !== 'opted_out_blocked') {
      voiceByConv.set(vc.conversation_id, (voiceByConv.get(vc.conversation_id) || 0) + 1);
    }
  }

  let contacted = 0;
  let rescued = 0;
  let rtoConfirmed = 0;
  let optedOut = 0;
  let escalatedOps = 0;
  let closedAbuse = 0;
  let active = 0;
  let awaitingConfirmation = 0;
  let reminderSent = 0;
  let humanTakeover = 0;
  let totalCost = 0;
  let writesSucceeded = 0;
  let writesDeduplicated = 0;
  let writesFailed = 0;
  const resolveDurations: number[] = [];

  const byReason: MetricsSummary['by_reason'] = {};
  const byLanguage: MetricsSummary['by_language'] = {};
  const byBrand: MetricsSummary['by_brand'] = {};

  for (const c of convs) {
    if (c.messages.some((m) => m.role === 'agent')) contacted++;
    if (c.human_takeover) humanTakeover++;

    const cost = computeConversationCostInr(c, voiceByConv.get(c.id) || 0);
    totalCost += cost;

    for (const w of c.writes) {
      if (w.status === 'succeeded') writesSucceeded++;
      else if (w.status === 'deduplicated') writesDeduplicated++;
      else writesFailed++;
    }

    if (!byReason[c.reason_code]) byReason[c.reason_code] = { total: 0, rescued: 0, rto: 0, opted_out: 0 };
    if (!byLanguage[c.language]) byLanguage[c.language] = { total: 0, rescued: 0, rto: 0, opted_out: 0 };
    if (!byBrand[c.brand]) byBrand[c.brand] = { total: 0, rescued: 0, rto: 0, cost_inr: 0 };

    byReason[c.reason_code].total++;
    byLanguage[c.language].total++;
    byBrand[c.brand].total++;
    byBrand[c.brand].cost_inr = Number((byBrand[c.brand].cost_inr + cost).toFixed(4));

    switch (c.status) {
      case 'resolved_rescued':
        rescued++;
        byReason[c.reason_code].rescued++;
        byLanguage[c.language].rescued++;
        byBrand[c.brand].rescued++;
        break;
      case 'resolved_rto':
        rtoConfirmed++;
        byReason[c.reason_code].rto++;
        byLanguage[c.language].rto++;
        byBrand[c.brand].rto++;
        break;
      case 'opted_out':
        optedOut++;
        byReason[c.reason_code].opted_out++;
        byLanguage[c.language].opted_out++;
        break;
      case 'escalated_ops':
        escalatedOps++;
        break;
      case 'closed_abuse':
        closedAbuse++;
        break;
      case 'awaiting_confirmation':
        awaitingConfirmation++;
        break;
      case 'reminder_sent':
        reminderSent++;
        break;
      default:
        active++;
        break;
    }

    if (c.resolved_at) {
      const durSec = Math.max(
        1,
        (new Date(c.resolved_at).getTime() - new Date(c.created_at).getTime()) / 1000
      );
      resolveDurations.push(durSec);
    }
  }

  const resolved = rescued + rtoConfirmed + optedOut + closedAbuse;
  const rescuedPct = contacted > 0 ? Number(((rescued / contacted) * 100).toFixed(1)) : 0;

  resolveDurations.sort((a, b) => a - b);
  const medianSec =
    resolveDurations.length === 0
      ? 0
      : resolveDurations.length % 2 === 1
      ? resolveDurations[Math.floor(resolveDurations.length / 2)]
      : (resolveDurations[resolveDurations.length / 2 - 1] + resolveDurations[resolveDurations.length / 2]) / 2;
  const avgSec =
    resolveDurations.length === 0
      ? 0
      : resolveDurations.reduce((a, b) => a + b, 0) / resolveDurations.length;

  const costPerRescued = rescued > 0 ? Number((totalCost / rescued).toFixed(2)) : 0;
  const totalSavings = rescued * COST_RATES_INR.rto_cost_saved_avg;
  const netRoi = Number((totalSavings - totalCost).toFixed(2));

  return {
    total_conversations: convs.length,
    contacted,
    resolved,
    rescued,
    rescued_pct: rescuedPct,
    rto_confirmed: rtoConfirmed,
    opted_out: optedOut,
    escalated_ops: escalatedOps,
    closed_abuse: closedAbuse,
    active,
    awaiting_confirmation: awaitingConfirmation,
    reminder_sent: reminderSent,
    human_takeover: humanTakeover,
    median_time_to_resolve_sec: Number(medianSec.toFixed(1)),
    avg_time_to_resolve_sec: Number(avgSec.toFixed(1)),
    total_cost_inr: Number(totalCost.toFixed(2)),
    cost_per_rescued_inr: costPerRescued,
    total_rto_savings_inr: totalSavings,
    net_roi_inr: netRoi,
    target_cost_per_rescued_inr: 10,
    by_reason: byReason,
    by_language: byLanguage,
    by_brand: byBrand,
    voice_calls_queued: store.voiceCalls.filter((v) => v.status !== 'opted_out_blocked').length,
    writes_succeeded: writesSucceeded,
    writes_deduplicated: writesDeduplicated,
    writes_failed: writesFailed,
  };
}
