import { env } from '../config/env.js';
import type { Language } from '../types.js';
import { maskPii, safeLog } from '../safety/pii.js';
import type { DetectedIntent } from './nlu.js';

export interface LlmAssistResult {
  intent?: DetectedIntent;
  reply?: string;
  masked_prompt: string;
  tokens_est: number;
  used_llm: boolean;
}

/**
 * Optional LLM adapter (Gemini or OpenAI-compatible).
 * Always masks ALL PII before constructing any outbound prompt!
 */
export async function callMaskedLlmAssist(params: {
  userText: string;
  reasonCode: string;
  brand: string;
  language: Language;
  customerName: string;
  customerPhone?: string;
  currentAddress?: string;
}): Promise<LlmAssistResult> {
  const maskedUser = maskPii(params.userText, {
    name: params.customerName,
    phone: params.customerPhone,
    address: params.currentAddress,
  });

  const maskedPrompt = [
    `System: You are Dellivery's polite NDR rescue assistant for brand "${params.brand}".`,
    `Reason code: ${params.reasonCode}. Preferred reply language: ${params.language}.`,
    `Rules: NEVER promise discounts, refunds, cashback, or free delivery. Never ask for OTP or card details. Keep reply concise (max 2 sentences). Reply in the exact language (${params.language}, native script for hi/ta).`,
    `Customer message (PII-masked): "${maskedUser.masked}"`,
    `Return JSON: {"intent": "reattempt|address_update|prepaid|rto|opt_out|abuse|no_promise|off_topic|ambiguous", "reply": "..."}`,
  ].join('\n');

  const tokensEst = Math.ceil(maskedPrompt.length / 4) + 60;

  if (env.llmProvider === 'none') {
    return { masked_prompt: maskedPrompt, tokens_est: 0, used_llm: false };
  }

  try {
    if (env.llmProvider === 'gemini' && env.geminiApiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: maskedPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 200 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      const parsed = JSON.parse(raw) as { intent?: DetectedIntent; reply?: string };
      return { intent: parsed.intent, reply: parsed.reply, masked_prompt: maskedPrompt, tokens_est: tokensEst, used_llm: true };
    }

    if (env.llmProvider === 'openai' && env.openaiApiKey) {
      const res = await fetch(`${env.openaiBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: env.openaiModel,
          temperature: 0.2,
          max_tokens: 200,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: maskedPrompt }],
        }),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content || '{}';
      const parsed = JSON.parse(raw) as { intent?: DetectedIntent; reply?: string };
      return { intent: parsed.intent, reply: parsed.reply, masked_prompt: maskedPrompt, tokens_est: tokensEst, used_llm: true };
    }
  } catch (err) {
    safeLog('warn', 'llm.fallback_to_rules', {
      data: { provider: env.llmProvider, error: err instanceof Error ? err.message : String(err) },
    });
  }

  return { masked_prompt: maskedPrompt, tokens_est: 0, used_llm: false };
}
