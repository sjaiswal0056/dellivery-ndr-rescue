import type { Language } from '../types.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getNowIST(baseDate = new Date()): Date {
  return new Date(baseDate.getTime() + IST_OFFSET_MS);
}

export function formatDateYYYYMMDD(istDate: Date): string {
  const y = istDate.getUTCFullYear();
  const m = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getIstDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

export function addDaysIST(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return formatDateYYYYMMDD(dt);
}

export function getTodayIST(baseDate = new Date()): string {
  return formatDateYYYYMMDD(getNowIST(baseDate));
}

export interface ValidatedReattemptDate {
  date: string;
  day_offset: number;
  shifted_from_sunday: boolean;
  valid: boolean;
  error?: string;
}

/**
 * Resolves a requested day offset (0..3) into a valid IST delivery date (today..+3 days, no Sundays).
 * If the requested date falls on Sunday, shifts to Monday (if within window) or flags shift.
 */
export function resolveReattemptDate(
  dayOffset: number,
  baseDate = new Date()
): ValidatedReattemptDate {
  const today = getTodayIST(baseDate);
  const clampedOffset = Math.max(0, Math.min(3, Math.round(dayOffset)));
  let candidate = addDaysIST(today, clampedOffset);
  let shifted = false;

  if (getIstDayOfWeek(candidate) === 0) {
    shifted = true;
    // Shift forward to Monday if within +3 days, otherwise Saturday if offset was 3
    if (clampedOffset < 3) {
      candidate = addDaysIST(candidate, 1);
    } else {
      // Tomorrow is still within window? No, day+3 is Sunday -> use day+2 (Saturday)
      candidate = addDaysIST(candidate, -1);
    }
  }

  return {
    date: candidate,
    day_offset: clampedOffset,
    shifted_from_sunday: shifted,
    valid: true,
  };
}

export function validateExplicitDateIST(
  dateStr: string,
  baseDate = new Date()
): { valid: boolean; reason?: string; shiftedDate?: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { valid: false, reason: 'Invalid date format (expected YYYY-MM-DD)' };
  }
  const today = getTodayIST(baseDate);
  const maxDate = addDaysIST(today, 3);

  if (dateStr < today) {
    return { valid: false, reason: 'Date is in the past' };
  }
  if (dateStr > maxDate) {
    return { valid: false, reason: 'Date must be within today to 3 days ahead (IST)' };
  }
  if (getIstDayOfWeek(dateStr) === 0) {
    const nextDay = addDaysIST(dateStr, 1);
    const shifted = nextDay <= maxDate ? nextDay : addDaysIST(dateStr, -1);
    return { valid: false, reason: 'Sundays are not deliverable', shiftedDate: shifted };
  }
  return { valid: true };
}

export function formatReadableDate(dateStr: string, lang: Language): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekdays: Record<Language, string[]> = {
    en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    hinglish: ['Ravivar', 'Somvar', 'Mangalvar', 'Budhvar', 'Guruvar', 'Shukravar', 'Shanivar'],
    hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
    ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
  };
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const wd = weekdays[lang][dt.getUTCDay()];
  return `${wd}, ${d} ${months[m - 1]}`;
}

/**
 * Detects explicit STOP / opt-out intent across English, Hinglish, Hindi, Tamil.
 */
export function isOptOutMessage(text: string): boolean {
  const t = text.trim();
  const lower = t.toLowerCase();
  if (/^stop\b/i.test(lower)) return true;
  if (/\b(unsubscribe|opt[\s-]?out|do not message|don't message|dont message|never message)\b/i.test(lower)) {
    return true;
  }
  if (/\b(stop|msg|message)\s+(bhejna\s+)?band\s+karo\b/i.test(lower)) return true;
  if (/\b(bhejna|message)\s+band\s+kar(o|do|de)\b/i.test(lower)) return true;
  if (/(मैसेज|संदेश|भेजना)\s*बंद\s*करो|बंद\s*कीजिए|स्टॉप/.test(t)) return true;
  if (/(நிறுத்து|அனுப்பாதீர்கள்|மெசேஜ்\s*வேண்டாம்)/.test(t)) return true;
  return false;
}

/**
 * Output safety guardrail: ensures the agent NEVER promises refunds, discounts,
 * free delivery, cashback, waivers, or vouchers.
 */
const FORBIDDEN_PROMISE_PATTERNS: RegExp[] = [
  /\b(i|we)\s+(will|can|'ll|promise|guarantee|offer|give|provide|approve)\b[^.!?]{0,40}\b(discount|refund|cashback|voucher|coupon|free\s+delivery|waiver|%[\s-]*off|percent\s+off|money\s+back)\b/i,
  /\b(giving|offering|applying|approved)\s+(you\s+)?(a\s+)?(\d+%\s*(off|discount)|discount|refund|cashback|free\s+delivery)\b/i,
  /\b(\d+%\s*(off|discount)|discount|refund|cashback|free\s+delivery|voucher|waiver)\s+(is\s+)?(confirmed|approved|applied|guaranteed|granted|for\s+you)\b/i,
  /\b(discount|refund|cashback|free\s+delivery)\s+(de\s+dunga|de\s+denge|mil\s+jayega|pakka|confirm)\b/i,
  /(रिफंड|छूट|डिस्काउंट|कैशबैक)\s*(दे\s*देंगे|मिल\s*जाएगा|दिया\s*जाएगा|पक्का)/,
  /(தள்ளுபடி|பணத்தைத்?\s*திரும்ப)\s*(தருவோம்|கொடுப்போம்|உறுதி)/,
];

// Safe negations like "I cannot offer a discount or promise a refund" are allowed!
const SAFE_REFUSAL_MARKERS =
  /\b(cannot|can't|can not|unable to|not able to|do not|don't|nahi\s+de\s+sakt|nahi\s+kar\s+sakt|नहीं\s+दे\s+सक|नहीं\s+कर\s+सक|முடியாது|இயலாது)\b/i;

export function checkOutboundSafety(text: string): { safe: boolean; violation?: string } {
  // Split into sentences so a refusal sentence doesn't mask a bad promise sentence
  const sentences = text.split(/[.!?।\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const s of sentences) {
    if (SAFE_REFUSAL_MARKERS.test(s)) continue;
    for (const pattern of FORBIDDEN_PROMISE_PATTERNS) {
      if (pattern.test(s)) {
        return { safe: false, violation: `Potential unauthorized promise detected: "${s}"` };
      }
    }
  }
  return { safe: true };
}

export function sanitizeOutboundReply(text: string, lang: Language): { text: string; blocked: boolean; reason?: string } {
  const check = checkOutboundSafety(text);
  if (check.safe) {
    return { text, blocked: false };
  }
  const fallback: Record<Language, string> = {
    en: "I'm unable to offer discounts, refunds, or free delivery. I can help reschedule your delivery, update your address, switch to prepaid, or process a return if you prefer.",
    hinglish: 'Main discount, refund ya free delivery ka vaada nahi kar sakta. Main aapki delivery reschedule, address update, prepaid switch ya return mein madad kar sakta hoon.',
    hi: 'मैं छूट, रिफंड या मुफ्त डिलीवरी का वादा नहीं कर सकता। मैं आपकी डिलीवरी रीशेड्यूल, पता अपडेट, प्रीपेड भुगतान या रिटर्न में मदद कर सकता हूँ।',
    ta: 'என்னால் தள்ளுபடி, பணத்தைத் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி வழங்க இயலாது. உங்கள் டெலிவரியை மீண்டும் திட்டமிட, முகவரியைப் புதுப்பிக்க, ஆன்லைனில் செலுத்த அல்லது திருப்பி அனுப்ப உதவ முடியும்.',
  };
  return { text: fallback[lang], blocked: true, reason: check.violation };
}
