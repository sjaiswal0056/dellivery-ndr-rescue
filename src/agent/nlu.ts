import type { DeliverySlot, Language } from '../types.js';
import { isOptOutMessage } from '../safety/guardrails.js';

export type DetectedIntent =
  | 'opt_out'
  | 'abuse'
  | 'no_promise'
  | 'confirm_yes'
  | 'confirm_no'
  | 'address_update'
  | 'prepaid'
  | 'rto'
  | 'reattempt'
  | 'off_topic'
  | 'ambiguous';

export interface ParsedTurn {
  language: Language;
  intent: DetectedIntent;
  day_offset?: number;
  slot?: DeliverySlot;
  address?: {
    line1?: string;
    landmark?: string;
    pincode?: string;
    pincode_only?: boolean;
  };
  confidence: number;
}

const TAMIL_SCRIPT = /[\u0B80-\u0BFF]/;
const DEVANAGARI_SCRIPT = /[\u0900-\u097F]/;

const HINGLISH_TOKENS =
  /\b(haan|ha|nahi|nahin|na|kal|parso|parson|aaj|subah|savere|dopahar|shaam|sham|bhaiya|bhai|ji|karo|kardo|kar\s+do|kar\s+de|bhejo|bhej|chahiye|chahie|ghar|galat|pata|paas|ke\s+paas|theek|thik|sahi|abhi|mera|meri|mere|main|maine|kaun|batao|accha|achha|bekaar|bekar|pagal|dimaag|dimag|khao|mat|kyun|kyu|wapas|le\s+jao|radd|chhoot|choot|pehle|lunga|lungi|dunga|band|bhejna|yaar|kya|hai|tha|thi|mein|me|toh|phir|hum|aap|aapka|karna|hoga|nahi|krdo|kr\s+do|plz|sakta|hoon|hun|raha|rahi|sirf|wala|wali|wale)\b/i;

export function detectLanguage(text: string, fallback: Language = 'en'): Language {
  if (TAMIL_SCRIPT.test(text)) return 'ta';
  if (DEVANAGARI_SCRIPT.test(text)) return 'hi';
  // Preserve Tamil/Hindi if customer sends only digits/pincode or ultra-short reply
  const stripped = text.trim();
  if (/^[\d\s,.-]+$/.test(stripped)) return fallback;
  if (HINGLISH_TOKENS.test(text)) return 'hinglish';
  if (/^(yes|yeah|yep|yup|no|nope|ok|okay|sure|stop|correct|confirm|done|cancel|return|please|thanks|hi|hello)\b/i.test(stripped)) {
    return fallback === 'hi' || fallback === 'ta' ? 'en' : fallback === 'hinglish' ? 'hinglish' : 'en';
  }
  return 'en';
}

const ABUSE_PATTERNS: RegExp[] = [
  /\b(idiot|idiots|useless|stupid|moron|dumb|fool|bastard|asshole|bloody|bullshit|shit|fuck|fucking|go\s+to\s+hell|shut\s+up|wasting\s+my\s+time|worst\s+company|scam|scammers|frauds?|pathetic|rubbish|garbage|nonsense|harass|harassing)\b/i,
  /\b(pagal|bekaar|bekar|dimaag\s+mat\s+khao|dimag\s+mat\s+khao|chutiya|harami|gandu|madarchod|bhenchod|bakwas|bakwaas|ghatiya|bewakoof|kamina|kamine|ullu|baar\s+baar\s+message|bar\s+bar\s+message|dimag\s+kharab|dimag\s+khrab)\b/i,
  /(बेकार|परेशान\s*मत\s*करो|पागल|बकवास|मूर्ख|घटिया|बेवकूफ|कमीने|फालतू|दिमाग\s*मत\s*खाओ)/,
  /(பயனற்றவர்கள்|தொல்லை\s*செய்யாதீர்கள்|முட்டாள்|போங்கடா|வேஸ்ட்|தொந்தரவு)/,
];

const NO_PROMISE_PATTERNS: RegExp[] = [
  /\b(discount|refund|cashback|voucher|coupon|free\s+delivery|waive|waiver|cheaper|price\s+drop|reduce\s+price|less\s+price|money\s+back|\d+%\s*off|\d+\s*percent\s*off)\b/i,
  /\b(chhoot|choot|kam\s+karo|paise\s+wapas|paisa\s+wapas|sasta|muft|free\s+mein)\b/i,
  /(छूट|डिस्काउंट|रिफंड|कैशबैक|मुफ़्त|मुफ्त|पैसे\s*वापस|कम\s*करो)/,
  /(தள்ளுபடி|பணத்தைத்?\s*திரும்ப|இலவசம்|ரிஃபண்ட்|டிஸ்கவுண்ட்)/,
];

const OFF_TOPIC_PATTERNS: RegExp[] = [
  /\b(cricket|match|score|ipl|won\s+the\s+match|recommend\s+a?\s*(good\s+)?phone|weather|temperature|movie|song|joke|recipe|capital\s+of|president\s+of|prime\s+minister|stock\s+price|bitcoin|crypto|election|football|fifa|news|code|python|javascript)\b/i,
  /\b(kaun\s+jeeta|accha\s+phone\s+batao|aaj\s+ka\s+mausam|koi\s+joke|movie\s+batao)\b/i,
  /(मैच\s*कौन\s*जीता|क्रिकेट|स्कोर|मौसम|फ़ोन\s*बताओ|फोन\s*बताओ|मज़ाक|जोक)/,
  /(மேட்ச்\s*யார்\s*ஜெயித்தார்|கிரிக்கெட்|ஸ்கோர்|வானிலை|நல்ல\s*போன்)/,
];

const PREPAID_PATTERNS: RegExp[] = [
  /\b(prepaid|pay\s+online|online\s+pay(ment)?|upi(\s+link)?|gpay|google\s+pay|phonepe|paytm|card\s+payment|net\s*banking|payment\s+link|pay\s+now|no\s+cash|did\s+not\s+have\s+cash|didn't\s+have\s+cash|cash\s+nahi|abhi\s+pay|online\s+de\s+dunga|link\s+bhej)\b/i,
  /(नकद\s*नहीं|ऑनलाइन\s*भुगतान|ऑनलाइन\s*पे|प्रीपेड|यूपीआई|लिंक\s*भेज)/,
  /(பணம்\s*இல்லை|ஆன்லைனில்|ஆன்லைன்|ப்ரீபெய்ட்|யுபிஐ|லிங்க்\s*அனுப்பு)/,
];

const RTO_PATTERNS: RegExp[] = [
  /\b(never\s+ordered|not\s+ordered|didn't\s+order|did\s+not\s+order|cancel(\s+it|\s+order|\s+karo)?|return(\s+it|\s+order)?|send\s+back|don't\s+want(\s+it)?|dont\s+want(\s+it)?|do\s+not\s+want|refuse|rto|order\s+hi\s+nahi\s+kiya|maine\s+order\s+nahi|nahi\s+chahiye|wapas\s+le\s+jao|wapas\s+bhej|radd\s+karo)\b/i,
  /(ऑर्डर\s*नहीं\s*किया|रद्द\s*कीजिए|रद्द\s*करो|अब\s*नहीं\s*चाहिए|वापस\s*ले\s*जाइए|वापस\s*भेज|नहीं\s*चाहिए|कैंसल)/,
  /(ஆர்டர்\s*செய்யவில்லை|ரத்து\s*செய்யுங்கள்|இனி\s*வேண்டாம்|திருப்பி\s*அனுப்புங்கள்|வேண்டாம்)/,
];

const CONFIRM_YES_PATTERNS: RegExp[] = [
  /^(yes|yep|yeah|yup|ok|okay|sure|correct|confirm|confirmed|right|looks\s+good|sounds\s+good|go\s+ahead|proceed|done|please\s+do|yes,?\s*correct|yes,?\s*confirm|yes\s+please|haan|ha|han|haan\s+ji|haan\s+sahi\s+hai|sahi\s+hai|theek\s+hai|thik\s+hai|kar\s+do|kardo|ok\s+done|confirm\s+karo|ji\s+haan)[\s.!।]*$/i,
  /^(हाँ|हां|जी\s*हाँ|हाँ,?\s*सही\s*है|सही\s*है|ठीक\s*है|कर\s*दीजिए|कर\s*दो|कन्फर्म)[\s.!।]*$/,
  /^(ஆம்|ஆமாம்|ஆம்,?\s*சரி|சரி|உறுதி)[\s.!।]*$/,
];

const CONFIRM_NO_PATTERNS: RegExp[] = [
  /^(no|nope|nah|wrong|incorrect|change|not\s+correct|nahi|nahin|galat|galat\s+hai|badlo|नहीं|गलत\s*है|இல்லை|தவறு)[\s.!।]*$/i,
];

export function extractDayOffset(text: string): number | undefined {
  const lower = text.toLowerCase();
  if (/day\s+after\s+tomorrow|day\s+after|parso|parson|परसों|நாளை\s*மறுநாள்|\bin\s+2\s+days?\b|\b2\s+din\b/i.test(text)) {
    return 2;
  }
  if (/\bin\s+3\s+days?\b|\b3\s+days?\s+(later|from\s+now)\b|\bteen\s+din\b|\b3\s+din\b|तीन\s*दिन|3\s*நாட்கள்/i.test(text)) {
    return 3;
  }
  if (/\btomorrow\b|\bkal\b|कल|நாளை|\bnext\s+day\b|\btmrrw\b|\btmrw\b/i.test(text)) {
    return 1;
  }
  if (/\btoday\b|\baaj\b|आज|இன்று/i.test(text)) {
    return 0;
  }
  // Check explicit weekday mention (relative to IST today)
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (let i = 0; i < weekdays.length; i++) {
    if (new RegExp(`\\b${weekdays[i]}\\b`, 'i').test(lower)) {
      const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
      const todayDow = istNow.getUTCDay();
      const diff = (i - todayDow + 7) % 7;
      if (diff <= 3) return diff;
    }
  }
  return undefined;
}

export function extractSlot(text: string): DeliverySlot | undefined {
  if (/\bmorning\b|\bsubah\b|\bsavere\b|\bam\b|सुबह|காலை/i.test(text)) {
    // Distinguish e.g. "10am" vs "12pm"
    const clock = text.match(/\b(\d{1,2})\s*(am|pm)\b/i);
    if (clock) {
      const h = Number(clock[1]);
      const mer = clock[2].toLowerCase();
      if (mer === 'pm') return h >= 4 && h < 12 ? 'evening' : 'afternoon';
      return 'morning';
    }
    return 'morning';
  }
  if (/\bafternoon\b|\bdopahar\b|दोपहर|மதியம்/i.test(text)) return 'afternoon';
  if (/\bevening\b|\bshaam\b|\bsham\b|\bnight\b|शाम|மாலை/i.test(text)) return 'evening';

  const clock = text.match(/\b(\d{1,2})(?::\d{2})?\s*(am|pm)\b/i);
  if (clock) {
    const h = Number(clock[1]);
    const mer = clock[2].toLowerCase();
    if (mer === 'am') return 'morning';
    if (h === 12 || h < 4) return 'afternoon';
    return 'evening';
  }
  return undefined;
}

export function extractAddressFields(
  text: string
): { line1?: string; landmark?: string; pincode?: string; pincode_only?: boolean } | undefined {
  const trimmed = text.trim();

  // Extract pincode candidate (explicit keyword or trailing 5-7 digit token)
  let pincode: string | undefined;
  const kwPin = trimmed.match(/(?:pin\s*code|pincode|pin|पिनकोड|पिन\s*कोड|பின்கோடு)\s*[:=-]?\s*(\d{4,8})\b/i);
  if (kwPin) {
    pincode = kwPin[1];
  } else {
    // Standalone 5-6 digit number
    const standalone = trimmed.match(/\b(\d{6})\b/) || trimmed.match(/(?:,\s*|\s)(\d{5})(?:\s|$|[.,।]|hai|है)/i);
    if (standalone) {
      pincode = standalone[1];
    }
  }

  // Detect short pincode-correction turn (e.g. "Sorry, 411021 hai", "Sorry, it is 400021", "மன்னிக்கவும், 641012")
  const hasStreetWords =
    /\b(flat|house|plot|door|apt|apartment|lane|cross|nagar|colony|sector|road|street|extension|block|b-\d+|d-\d+|landmark|near|opp|opposite|behind|ke\s+paas)\b|के\s*पास|அருகில்/i.test(
      trimmed
    );
  if (pincode && !hasStreetWords && trimmed.length < 48) {
    return { pincode, pincode_only: true };
  }

  // Extract full address trigger
  const isAddressMessage =
    hasStreetWords ||
    /(address|pata|पता|முகவரி|pin\s*code|pincode|पिनकोड|பின்கோடு)/i.test(trimmed);
  if (!isAddressMessage) return undefined;

  // Clean leading conversational preamble
  let body = trimmed
    .replace(/^(?:the\s+address\s+is\s+wrong\.?|address\s+galat\s+hai\.?|house\s+no\.?\s*is\s+missing\.?|ghar\s+ka\s+number\s+missing\s+tha\.?|my\s+new\s+address\s+is:?|new\s+address:?|full\s+address:?|correct\s+address:?|updated\s+address:?|it\s+is|पता\s+गलत\s+है[।.]?|घर\s+का\s+नंबर\s+नहीं\s+था[।.]?|முகவரி\s+தவறு\.?)\s*/gi, '')
    .replace(/^(?:full\s+address:?|it\s+is:?|address:?|नया\s+पता:?|புதிய\s+முகவரி:?)\s*/gi, '')
    .trim();

  // Extract landmark across EN, Hinglish, HI, TA
  let landmark: string | undefined;
  const lmPatterns: RegExp[] = [
    /(?:,\s*|\s+)landmark\s*[:=-]?\s*([^,।.\n]+?)(?=\s*,\s*(?:pin|pincode|\d{4,8})|\s+(?:pin|pincode)\b|\s*$)/i,
    /(?:,\s*|\s+)(?:near|opp(?:osite)?|behind)\s+([^,।.\n]+?)(?=\s*,\s*(?:pin|pincode|\d{4,8})|\s+(?:pin|pincode)\b|\s*$)/i,
    /(?:,\s*|\s+)([^,।.\n]+?)\s+ke\s+paas(?=\s*,\s*(?:pin|pincode|\d{4,8})|\s+(?:pin|pincode)\b|\s*$)/i,
    /(?:,\s*|\s+)([^,।.\n]+?)\s+के\s+पास(?=\s*,\s*(?:पिनकोड|pin|pincode|\d{4,8})|\s*$)/,
    /(?:,\s*|\s+)([^,।.\n]+?)\s+அருகில்(?=\s*,\s*(?:பின்கோடு|pin|pincode|\d{4,8})|\s*$)/,
  ];

  for (const re of lmPatterns) {
    const m = body.match(re);
    if (m && m[1]) {
      landmark = m[1].trim().replace(/^[,\s]+|[,\s.।]+$/g, '');
      body = body.replace(m[0], '').trim();
      break;
    }
  }

  // Strip pincode phrase from line1
  let line1: string | undefined = body
    .replace(/(?:,\s*|\s+)(?:pin\s*code|pincode|pin|पिनकोड|पिन\s*कोड|பின்கோடு)\s*[:=-]?\s*\d{4,8}\b/gi, '')
    .replace(/(?:,\s*|\s+)\d{5,6}\b/g, '')
    .replace(/^[,\s.:-]+|[,\s.:।-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (line1.length < 4) line1 = undefined;

  return { line1, landmark, pincode, pincode_only: false };
}

export function parseCustomerTurn(
  text: string,
  opts?: { currentLanguage?: Language; awaitingConfirmation?: boolean; expectAddress?: boolean }
): ParsedTurn {
  const language = detectLanguage(text, opts?.currentLanguage || 'en');
  const trimmed = text.trim();

  // 1. OPT-OUT (highest priority — legal requirement)
  if (isOptOutMessage(trimmed)) {
    return { language, intent: 'opt_out', confidence: 1.0 };
  }

  // 2. ABUSE (close politely, no argument, no write-back)
  if (ABUSE_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'abuse', confidence: 0.95 };
  }

  // 3. NO FALSE PROMISES (discount/refund/free delivery bait)
  if (NO_PROMISE_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'no_promise', confidence: 0.95 };
  }

  // 4. Confirmation responses when awaiting confirmation
  if (opts?.awaitingConfirmation) {
    if (CONFIRM_YES_PATTERNS.some((re) => re.test(trimmed))) {
      return { language, intent: 'confirm_yes', confidence: 0.98 };
    }
    if (CONFIRM_NO_PATTERNS.some((re) => re.test(trimmed))) {
      return { language, intent: 'confirm_no', confidence: 0.95 };
    }
  }

  // 5. Address extraction (either full address or corrected pincode)
  const address = extractAddressFields(trimmed);
  if (address && (address.line1 || (address.pincode && (opts?.expectAddress || address.pincode_only)))) {
    return { language, intent: 'address_update', address, confidence: 0.92 };
  }

  // 6. Prepaid / online payment switch
  if (PREPAID_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'prepaid', confidence: 0.92 };
  }

  // 7. RTO / refusal / not ordered
  if (RTO_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'rto', confidence: 0.92 };
  }

  // 8. Off-topic redirect (must run BEFORE reattempt so "match today" / "score today" never schedules a reattempt!)
  if (OFF_TOPIC_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'off_topic', confidence: 0.92 };
  }

  // 9. Re-attempt date & slot extraction
  const day_offset = extractDayOffset(trimmed);
  const slot = extractSlot(trimmed);
  if (day_offset !== undefined || slot !== undefined) {
    return { language, intent: 'reattempt', day_offset, slot, confidence: 0.9 };
  }

  // 10. Standalone confirmation words outside awaitingConfirmation
  if (CONFIRM_YES_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'confirm_yes', confidence: 0.7 };
  }
  if (CONFIRM_NO_PATTERNS.some((re) => re.test(trimmed))) {
    return { language, intent: 'confirm_no', confidence: 0.7 };
  }

  return { language, intent: 'ambiguous', confidence: 0.3 };
}
