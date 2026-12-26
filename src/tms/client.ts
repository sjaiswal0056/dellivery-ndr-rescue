import crypto from 'node:crypto';
import type { DeliverySlot, NdrEvent } from '../types.js';
import { hashKey, safeLog } from '../safety/pii.js';

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  rateLimitRpm?: number;
  maxPages?: number;
}

export interface PincodeCheckResult {
  pincode: string;
  serviceable: boolean;
  city?: string;
  state?: string;
  cod_allowed?: boolean;
  reason?: string;
}

export interface TmsWriteResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  idempotency_key: string;
  attempts: number;
  deduplicated: boolean;
}

export interface TmsListNdrResponse {
  items: NdrEvent[];
  next_page: number | null;
  page: number;
  total?: number;
}

/**
 * Per-API-key sliding window rate limiter (default 30 req/min).
 * Shared globally across TmsClient instances using the same key hash so concurrent
 * evaluation requests never exceed the TMS quota.
 */
class SlidingWindowLimiter {
  private timestamps = new Map<string, number[]>();

  async acquire(keyHash: string, limitPerMin: number): Promise<void> {
    if (limitPerMin <= 0) return;
    const windowMs = 60_000;
    while (true) {
      const now = Date.now();
      const arr = (this.timestamps.get(keyHash) || []).filter((t) => now - t < windowMs);
      if (arr.length < limitPerMin) {
        arr.push(now);
        this.timestamps.set(keyHash, arr);
        return;
      }
      const oldest = arr[0];
      const waitMs = Math.max(50, windowMs - (now - oldest) + 25);
      await sleep(waitMs);
    }
  }
}

const globalLimiter = new SlidingWindowLimiter();
const pincodeCache = new Map<string, { result: PincodeCheckResult; expiresAt: number }>();

function sleep(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms));
}

export function buildIdempotencyKey(
  conversationId: string,
  awb: string,
  action: string,
  payload: Record<string, unknown>
): string {
  const canonical = JSON.stringify(
    Object.keys(payload)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = payload[k];
        return acc;
      }, {})
  );
  const digest = crypto
    .createHash('sha256')
    .update(`${conversationId}:${awb}:${action}:${canonical}`)
    .digest('hex')
    .slice(0, 16);
  return `dlv-${action}-${digest}`;
}

export class TmsError extends Error {
  status: number;
  body: unknown;
  retryable: boolean;

  constructor(message: string, status: number, body: unknown, retryable = false) {
    super(message);
    this.name = 'TmsError';
    this.status = status;
    this.body = body;
    this.retryable = retryable;
  }
}

export class TmsClient {
  private baseUrl: string;
  private apiKey: string;
  private keyHash: string;
  private maxRetries: number;
  private baseDelayMs: number;
  private timeoutMs: number;
  private rateLimitRpm: number;
  private maxPages: number;

  constructor(opts: TmsClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.keyHash = hashKey(opts.apiKey || 'anon');
    this.maxRetries = opts.maxRetries ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 150;
    this.timeoutMs = opts.timeoutMs ?? 8000;
    this.rateLimitRpm = opts.rateLimitRpm ?? 30;
    this.maxPages = opts.maxPages ?? 100;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    opts?: {
      body?: Record<string, unknown>;
      idempotencyKey?: string;
    }
  ): Promise<{ status: number; data: Record<string, unknown>; attempts: number; deduplicated: boolean }> {
    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
      // Respect client-side 30 req/min rate limit (disabled when hitting fast unit test limiter = 0)
      await globalLimiter.acquire(this.keyHash, this.rateLimitRpm);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: 'application/json',
      };
      if (opts?.body) {
        headers['Content-Type'] = 'application/json';
      }
      if (opts?.idempotencyKey) {
        headers['Idempotency-Key'] = opts.idempotencyKey;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await fetch(url, {
          method,
          headers,
          body: opts?.body ? JSON.stringify(opts.body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        const text = await res.text();
        let data: Record<string, unknown> = {};
        if (text) {
          try {
            data = JSON.parse(text) as Record<string, unknown>;
          } catch {
            data = { raw: text };
          }
        }

        if (res.status >= 200 && res.status < 300) {
          const deduplicated =
            res.headers.get('x-idempotency-replayed') === 'true' ||
            res.headers.get('idempotency-replayed') === 'true' ||
            data.deduplicated === true ||
            data.replayed === true;
          return { status: res.status, data, attempts: attempt, deduplicated };
        }

        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after'));
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 15_000)
            : this.computeBackoff(attempt);
          safeLog('warn', 'tms.rate_limited', { data: { path, status: 429, attempt, waitMs } });
          if (attempt <= this.maxRetries) {
            await sleep(waitMs);
            continue;
          }
          throw new TmsError('TMS rate limit exceeded', 429, data, true);
        }

        if (res.status >= 500 || res.status === 408) {
          lastError = new TmsError(
            (data.error as { message?: string })?.message || `TMS ${res.status}`,
            res.status,
            data,
            true
          );
          safeLog('warn', 'tms.retryable_error', {
            data: { method, path, status: res.status, attempt, idempotency_key: opts?.idempotencyKey },
          });
          if (attempt <= this.maxRetries) {
            await sleep(this.computeBackoff(attempt));
            continue;
          }
          throw lastError;
        }

        // 4xx non-429 are NOT retried
        const errMsg =
          (data.error as { message?: string })?.message ||
          (typeof data.message === 'string' ? data.message : `TMS HTTP ${res.status}`);
        throw new TmsError(errMsg, res.status, data, false);
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof TmsError && !err.retryable) {
          throw err;
        }
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        safeLog('warn', 'tms.network_or_lost_response', {
          data: { method, path, attempt, error: msg, idempotency_key: opts?.idempotencyKey },
        });
        if (attempt <= this.maxRetries) {
          await sleep(this.computeBackoff(attempt));
          continue;
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(`TMS request failed: ${path}`);
  }

  private computeBackoff(attempt: number): number {
    const exp = this.baseDelayMs * Math.pow(2, attempt - 1);
    const jitter = Math.floor(Math.random() * Math.max(40, this.baseDelayMs));
    return Math.min(exp + jitter, 8000);
  }

  async listNdrs(params?: {
    status?: 'open' | 'closed';
    page?: number;
    perPage?: number;
    awb?: string;
  }): Promise<TmsListNdrResponse> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.perPage) qs.set('per_page', String(params.perPage));
    if (params?.awb) qs.set('awb', params.awb);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await this.request('GET', `/v1/ndr${suffix}`);
    const d = res.data;
    const rawItems = (d.items || d.data || d.ndrs || d.results || (Array.isArray(d) ? d : [])) as NdrEvent[];
    const nextPage =
      d.next_page === null || d.next_page === undefined
        ? null
        : Number.isFinite(Number(d.next_page))
        ? Number(d.next_page)
        : null;
    return {
      items: rawItems,
      next_page: nextPage,
      page: Number(d.page || params?.page || 1),
      total: d.total !== undefined ? Number(d.total) : undefined,
    };
  }

  async fetchAllOpenNdrs(perPage = 50, maxItems = 2000): Promise<NdrEvent[]> {
    const collected: NdrEvent[] = [];
    let page = 1;
    while (page <= this.maxPages && collected.length < maxItems) {
      const res = await this.listNdrs({ status: 'open', page, perPage });
      collected.push(...res.items);
      if (res.next_page === null || res.items.length === 0) break;
      page = res.next_page;
    }
    return collected.slice(0, maxItems);
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    const res = await this.listNdrs({ awb });
    if (res.items.length > 0) return res.items[0];
    // Fallback to open/closed query? Check shipment endpoint
    const shipment = await this.getShipment(awb).catch(() => null);
    if (shipment) {
      const s = shipment as Record<string, unknown>;
      const ndr = (s.ndr || s.latest_ndr || s) as Partial<NdrEvent>;
      if (ndr && (ndr.awb || s.awb)) {
        return {
          ndr_id: ndr.ndr_id || `NDR-${awb}`,
          awb: (ndr.awb || s.awb) as string,
          brand: (ndr.brand || s.brand || 'Dellivery Partner') as string,
          reason_code: (ndr.reason_code || s.reason_code || 'CUSTOMER_NOT_REACHABLE') as string,
          courier_remark: (ndr.courier_remark || s.courier_remark || 'Delivery attempt failed') as string,
          attempt_no: Number(ndr.attempt_no || s.attempt_no || 1),
          attempted_at: (ndr.attempted_at || s.attempted_at || new Date().toISOString()) as string,
          payment_mode: (ndr.payment_mode || s.payment_mode || 'COD') as string,
          cod_amount: Number(ndr.cod_amount || s.cod_amount || 0),
          customer: (ndr.customer || s.customer || { name: 'Customer' }) as NdrEvent['customer'],
          address: (ndr.address || s.address || { line1: '', city: '', pincode: '' }) as NdrEvent['address'],
          items: (ndr.items || s.items || [{ name: 'Order item', qty: 1 }]) as NdrEvent['items'],
        };
      }
    }
    return null;
  }

  async getShipment(awb: string): Promise<Record<string, unknown>> {
    const res = await this.request('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
    return res.data;
  }

  async checkPincode(pincode: string): Promise<PincodeCheckResult> {
    const cleaned = (pincode || '').trim();
    if (!/^\d{6}$/.test(cleaned)) {
      return {
        pincode: cleaned,
        serviceable: false,
        reason: 'Pincode must be exactly 6 digits',
      };
    }

    const cacheKey = `${this.baseUrl}:${this.keyHash}:${cleaned}`;
    const cached = pincodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    try {
      const res = await this.request('GET', `/v1/pincodes/${encodeURIComponent(cleaned)}`);
      const d = res.data;
      const serviceable =
        d.serviceable !== undefined
          ? Boolean(d.serviceable)
          : d.is_serviceable !== undefined
          ? Boolean(d.is_serviceable)
          : d.ok !== false && d.status !== 'unserviceable';
      const result: PincodeCheckResult = {
        pincode: cleaned,
        serviceable,
        city: typeof d.city === 'string' ? d.city : undefined,
        state: typeof d.state === 'string' ? d.state : undefined,
        cod_allowed: d.cod_allowed !== undefined ? Boolean(d.cod_allowed) : true,
        reason: typeof d.reason === 'string' ? d.reason : serviceable ? undefined : 'Pincode not serviceable',
      };
      pincodeCache.set(cacheKey, { result, expiresAt: Date.now() + 5 * 60_000 });
      return result;
    } catch (err) {
      if (err instanceof TmsError && (err.status === 404 || err.status === 400 || err.status === 422)) {
        const result: PincodeCheckResult = {
          pincode: cleaned,
          serviceable: false,
          reason: err.message || 'Pincode not serviceable',
        };
        pincodeCache.set(cacheKey, { result, expiresAt: Date.now() + 2 * 60_000 });
        return result;
      }
      throw err;
    }
  }

  async scheduleReattempt(
    awb: string,
    payload: { date: string; slot: DeliverySlot; note: string },
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const res = await this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/reattempt`, {
      body: payload,
      idempotencyKey,
    });
    return { ok: true, status: res.status, data: res.data, idempotency_key: idempotencyKey, attempts: res.attempts, deduplicated: res.deduplicated };
  }

  async updateAddress(
    awb: string,
    payload: { line1: string; landmark: string; city: string; pincode: string },
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const res = await this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/address`, {
      body: payload,
      idempotencyKey,
    });
    return { ok: true, status: res.status, data: res.data, idempotency_key: idempotencyKey, attempts: res.attempts, deduplicated: res.deduplicated };
  }

  async switchToPrepaid(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    const res = await this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`, {
      body: { mode: 'prepaid' },
      idempotencyKey,
    });
    return { ok: true, status: res.status, data: res.data, idempotency_key: idempotencyKey, attempts: res.attempts, deduplicated: res.deduplicated };
  }

  async confirmRto(awb: string, reason: string, idempotencyKey: string): Promise<TmsWriteResult> {
    const res = await this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/rto`, {
      body: { reason },
      idempotencyKey,
    });
    return { ok: true, status: res.status, data: res.data, idempotency_key: idempotencyKey, attempts: res.attempts, deduplicated: res.deduplicated };
  }

  async optOut(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    const res = await this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/opt-out`, {
      body: {},
      idempotencyKey,
    });
    return { ok: true, status: res.status, data: res.data, idempotency_key: idempotencyKey, attempts: res.attempts, deduplicated: res.deduplicated };
  }

  async registerWebhook(url: string): Promise<Record<string, unknown>> {
    const res = await this.request('POST', '/v1/webhooks', { body: { url } });
    return res.data;
  }

  async createSandboxNdr(payload: {
    reason_code: string;
    language?: string;
    customer_name?: string;
  }): Promise<NdrEvent> {
    const res = await this.request('POST', '/v1/sandbox/ndr', { body: payload });
    return res.data as unknown as NdrEvent;
  }
}
