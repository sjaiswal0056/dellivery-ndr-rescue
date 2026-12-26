import path from 'node:path';
import fs from 'node:fs';

// Lightweight .env loader (no extra dependency needed)
function loadDotEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function bool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(val.toLowerCase());
}

function num(val: string | undefined, fallback: number): number {
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const port = num(process.env.PORT, 3000);
const useLocalMock = bool(process.env.USE_LOCAL_MOCK_TMS, !process.env.TMS_API_KEY);
const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

export const env = {
  port,
  isVercel,
  nodeEnv: process.env.NODE_ENV || 'development',
  enableEvalHooks: bool(process.env.ENABLE_EVAL_HOOKS, true),
  tmsBaseUrl: (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/+$/, ''),
  tmsApiKey: process.env.TMS_API_KEY || '',
  useLocalMockTms: useLocalMock,
  mockTmsApiKey: process.env.MOCK_TMS_API_KEY || 'mock_demo_key_dellivery',
  mockTmsErrorRate: num(process.env.MOCK_TMS_ERROR_RATE, 0.15),
  mockTmsLostWriteRate: num(process.env.MOCK_TMS_LOST_WRITE_RATE, 0.15),
  mockTmsRateLimitRpm: num(process.env.MOCK_TMS_RATE_LIMIT_RPM, 30),
  enablePoller: bool(process.env.ENABLE_POLLER, false),
  pollIntervalMs: num(process.env.POLL_INTERVAL_MS, 60_000),
  reminderAfterSeconds: num(process.env.REMINDER_AFTER_SECONDS, 120),
  voiceFallbackAfterSeconds: num(process.env.VOICE_FALLBACK_AFTER_SECONDS, 120),
  llmProvider: (process.env.LLM_PROVIDER || 'none').toLowerCase() as 'none' | 'gemini' | 'openai',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  dataDir: path.resolve(process.cwd(), 'data'),
  storePath: isVercel ? '/tmp/dellivery-store.json' : path.resolve(process.cwd(), 'data', 'store.json'),
};

export function getEffectiveTmsBaseUrl(): string {
  if (env.useLocalMockTms) {
    return `http://127.0.0.1:${env.port}/mock-tms`;
  }
  return env.tmsBaseUrl;
}

export function getEffectiveTmsApiKey(): string {
  if (env.useLocalMockTms) {
    return env.mockTmsApiKey;
  }
  return env.tmsApiKey;
}
