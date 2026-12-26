import fs from 'node:fs';
import path from 'node:path';
import type {
  BrandConfig,
  Conversation,
  TimelineEvent,
  VoiceCallRecord,
} from '../types.js';
import { DEFAULT_BRAND_CONFIG, INITIAL_BRAND_CONFIGS } from '../config/brands.js';
import { env } from '../config/env.js';

interface PersistedShape {
  conversations: Record<string, Conversation>;
  timeline: TimelineEvent[];
  opt_out_awbs: string[];
  opt_out_phones: string[];
  brands: Record<string, BrandConfig>;
  voice_calls: VoiceCallRecord[];
  seen_ndr_ids: string[];
}

export class AppStore {
  conversations = new Map<string, Conversation>();
  timeline: TimelineEvent[] = [];
  optOutAwbs = new Set<string>();
  optOutPhones = new Set<string>();
  brands = new Map<string, BrandConfig>();
  voiceCalls: VoiceCallRecord[] = [];
  seenNdrIds = new Set<string>();
  private persistTimer: NodeJS.Timeout | null = null;
  private persistEnabled: boolean;
  private storePath: string;

  constructor(opts?: { persist?: boolean; storePath?: string }) {
    this.persistEnabled = opts?.persist ?? false;
    this.storePath = opts?.storePath ?? env.storePath;

    for (const bc of INITIAL_BRAND_CONFIGS) {
      this.brands.set(bc.brand.toLowerCase(), { ...bc });
    }
    if (this.persistEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, 'utf-8');
      const data = JSON.parse(raw) as Partial<PersistedShape>;
      if (data.conversations) {
        for (const [k, v] of Object.entries(data.conversations)) {
          this.conversations.set(k, v);
        }
      }
      if (Array.isArray(data.timeline)) this.timeline = data.timeline;
      if (Array.isArray(data.opt_out_awbs)) data.opt_out_awbs.forEach((a) => this.optOutAwbs.add(a));
      if (Array.isArray(data.opt_out_phones)) data.opt_out_phones.forEach((p) => this.optOutPhones.add(p));
      if (data.brands) {
        for (const [k, v] of Object.entries(data.brands)) {
          this.brands.set(k.toLowerCase(), v);
        }
      }
      if (Array.isArray(data.voice_calls)) this.voiceCalls = data.voice_calls;
      if (Array.isArray(data.seen_ndr_ids)) data.seen_ndr_ids.forEach((id) => this.seenNdrIds.add(id));
    } catch {
      // Ignore corrupt store on startup
    }
  }

  schedulePersist(): void {
    if (!this.persistEnabled) return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flush();
    }, 300);
    if (typeof this.persistTimer.unref === 'function') this.persistTimer.unref();
  }

  flush(): void {
    if (!this.persistEnabled) return;
    try {
      const dir = path.dirname(this.storePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedShape = {
        conversations: Object.fromEntries(this.conversations.entries()),
        timeline: this.timeline.slice(-5000),
        opt_out_awbs: Array.from(this.optOutAwbs),
        opt_out_phones: Array.from(this.optOutPhones),
        brands: Object.fromEntries(this.brands.entries()),
        voice_calls: this.voiceCalls.slice(-500),
        seen_ndr_ids: Array.from(this.seenNdrIds),
      };
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Best-effort persistence
    }
  }

  saveConversation(conv: Conversation): void {
    conv.updated_at = new Date().toISOString();
    this.conversations.set(conv.id, conv);
    this.schedulePersist();
  }

  getConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
  }

  findConversationByAwb(awb: string): Conversation | undefined {
    let latest: Conversation | undefined;
    for (const c of this.conversations.values()) {
      if (c.awb === awb) {
        if (!latest || c.created_at > latest.created_at) latest = c;
      }
    }
    return latest;
  }

  listConversations(filters?: {
    status?: string;
    reason_code?: string;
    brand?: string;
    language?: string;
    search?: string;
  }): Conversation[] {
    let list = Array.from(this.conversations.values());
    if (filters?.status && filters.status !== 'all') {
      list = list.filter((c) => c.status === filters.status);
    }
    if (filters?.reason_code && filters.reason_code !== 'all') {
      list = list.filter((c) => c.reason_code === filters.reason_code);
    }
    if (filters?.brand && filters.brand !== 'all') {
      list = list.filter((c) => c.brand.toLowerCase() === filters.brand!.toLowerCase());
    }
    if (filters?.language && filters.language !== 'all') {
      list = list.filter((c) => c.language === filters.language);
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.awb.toLowerCase().includes(q) ||
          c.ndr_id.toLowerCase().includes(q) ||
          c.brand.toLowerCase().includes(q) ||
          c.city.toLowerCase().includes(q) ||
          c.customer_name_masked.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q)
      );
    }
    return list.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  }

  addTimeline(event: Omit<TimelineEvent, 'id' | 'timestamp'>): TimelineEvent {
    const entry: TimelineEvent = {
      ...event,
      id: `tl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
    };
    this.timeline.push(entry);
    this.schedulePersist();
    return entry;
  }

  getTimelineForAwb(awb: string): TimelineEvent[] {
    return this.timeline
      .filter((e) => e.awb === awb)
      .sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
  }

  markOptedOut(awb: string, phone?: string): void {
    this.optOutAwbs.add(awb);
    if (phone) {
      const norm = phone.replace(/\D/g, '').slice(-10);
      if (norm.length === 10) this.optOutPhones.add(norm);
    }
    this.schedulePersist();
  }

  isOptedOut(awb: string, phone?: string): boolean {
    if (this.optOutAwbs.has(awb)) return true;
    if (phone) {
      const norm = phone.replace(/\D/g, '').slice(-10);
      if (norm.length === 10 && this.optOutPhones.has(norm)) return true;
    }
    return false;
  }

  getBrandConfig(brand: string): BrandConfig {
    return (
      this.brands.get((brand || '').toLowerCase()) || {
        ...DEFAULT_BRAND_CONFIG,
        brand: brand || 'Default',
      }
    );
  }

  listBrandConfigs(): BrandConfig[] {
    return Array.from(this.brands.values()).sort((a, b) => a.brand.localeCompare(b.brand));
  }

  upsertBrandConfig(config: BrandConfig): BrandConfig {
    this.brands.set(config.brand.toLowerCase(), config);
    this.schedulePersist();
    return config;
  }

  addVoiceCall(call: VoiceCallRecord): void {
    this.voiceCalls.push(call);
    this.schedulePersist();
  }

  listVoiceCalls(awb?: string): VoiceCallRecord[] {
    const list = awb ? this.voiceCalls.filter((v) => v.awb === awb) : this.voiceCalls;
    return [...list].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }

  clearAll(): void {
    this.conversations.clear();
    this.timeline = [];
    this.optOutAwbs.clear();
    this.optOutPhones.clear();
    this.voiceCalls = [];
    this.seenNdrIds.clear();
    this.schedulePersist();
  }
}
