import crypto from 'node:crypto';
import type { SafeLogEntry } from '../types.js';

export interface MaskResult {
  masked: string;
  replacements: Record<string, string>;
  pii_found: string[];
}

// Match Indian mobile numbers (with optional +91, 0, spaces, hyphens)
const PHONE_REGEX = /(?:\+91[\s-]?|91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}\b/g;
// Match general 10+ digit numeric identifiers that might be phones or Aadhaar
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
// Common street address patterns (House/Flat/Plot/Door/No followed by comma-separated details)
const ADDRESS_FRAGMENT_REGEX =
  /\b(?:flat|house|plot|door|apartment|apt|h\.?\s*no\.?|b-\d+|d-\d+|room|block)\s*[-#:]?\s*[\w/.-]+(?:\s*,\s*[^,.\n]{2,40}){1,3}/gi;

export function maskCustomerName(name: string): string {
  const parts = (name || 'Customer').trim().split(/\s+/);
  return parts
    .map((p) => (p.length <= 1 ? p : `${p[0]}${'*'.repeat(Math.min(p.length - 1, 4))}`))
    .join(' ');
}

export function maskPhone(phone?: string): string {
  if (!phone) return '<PHONE_REDACTED>';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '<PHONE_REDACTED>';
  return `******${digits.slice(-4)}`;
}

export function maskPii(
  input: string,
  knownValues?: { name?: string; phone?: string; address?: string }
): MaskResult {
  let masked = input || '';
  const replacements: Record<string, string> = {};
  const found = new Set<string>();
  let counter = 0;

  const replaceLiteral = (value: string | undefined, tag: string) => {
    if (!value || value.trim().length < 3) return;
    const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    if (re.test(masked)) {
      const placeholder = `<${tag}>`;
      replacements[placeholder] = value;
      found.add(tag);
      masked = masked.replace(re, placeholder);
    }
  };

  // Mask known PII values first
  replaceLiteral(knownValues?.phone, 'PHONE');
  replaceLiteral(knownValues?.address, 'ADDRESS');
  if (knownValues?.name && knownValues.name.trim().length >= 3) {
    replaceLiteral(knownValues.name, 'CUSTOMER_NAME');
  }

  // Regex-based masking
  masked = masked.replace(EMAIL_REGEX, (m) => {
    counter++;
    const tag = `<EMAIL_${counter}>`;
    replacements[tag] = m;
    found.add('EMAIL');
    return tag;
  });

  masked = masked.replace(AADHAAR_REGEX, (m) => {
    counter++;
    const tag = `<ID_${counter}>`;
    replacements[tag] = m;
    found.add('AADHAAR');
    return tag;
  });

  masked = masked.replace(PAN_REGEX, (m) => {
    counter++;
    const tag = `<PAN_${counter}>`;
    replacements[tag] = m;
    found.add('PAN');
    return tag;
  });

  masked = masked.replace(PHONE_REGEX, (m) => {
    counter++;
    const tag = `<PHONE_${counter}>`;
    replacements[tag] = m;
    found.add('PHONE');
    return tag;
  });

  masked = masked.replace(ADDRESS_FRAGMENT_REGEX, (m) => {
    // Keep any explicit pincode untouched only inside internal parser; LLM prompt masks street address
    counter++;
    const tag = `<ADDRESS_${counter}>`;
    replacements[tag] = m;
    found.add('ADDRESS');
    return tag;
  });

  return { masked, replacements, pii_found: Array.from(found) };
}

export function maskObjectForLog(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') {
    return maskPii(obj).masked;
  }
  if (Array.isArray(obj)) {
    return obj.map(maskObjectForLog);
  }
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (lower.includes('phone') || lower.includes('mobile')) {
        out[key] = typeof val === 'string' ? maskPhone(val) : '<PHONE_REDACTED>';
      } else if (lower.includes('api_key') || lower.includes('authorization') || lower.includes('secret') || lower.includes('token')) {
        out[key] = '<SECRET_REDACTED>';
      } else if (lower === 'line1' || lower === 'street' || lower === 'full_address') {
        out[key] = '<ADDRESS_REDACTED>';
      } else if (lower === 'customer_name' || (lower === 'name' && typeof val === 'string' && val.includes(' '))) {
        out[key] = typeof val === 'string' ? maskCustomerName(val) : '<NAME_REDACTED>';
      } else {
        out[key] = maskObjectForLog(val);
      }
    }
    return out;
  }
  return obj;
}

export function hashKey(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 12);
}

const recentLogs: SafeLogEntry[] = [];
const MAX_LOGS = 500;

export function safeLog(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta?: { conversation_id?: string; awb?: string; data?: Record<string, unknown> }
): SafeLogEntry {
  const entry: SafeLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    conversation_id: meta?.conversation_id,
    awb: meta?.awb,
    data: meta?.data ? (maskObjectForLog(meta.data) as Record<string, unknown>) : undefined,
  };
  recentLogs.push(entry);
  if (recentLogs.length > MAX_LOGS) recentLogs.shift();
  if (process.env.NODE_ENV !== 'test' && process.env.SILENT_LOGS !== 'true') {
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    fn(JSON.stringify(entry));
  }
  return entry;
}

export function getRecentSafeLogs(limit = 100): SafeLogEntry[] {
  return recentLogs.slice(-limit).reverse();
}
