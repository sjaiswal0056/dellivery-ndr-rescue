import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { NdrEvent } from '../types.js';
import { validateExplicitDateIST } from '../safety/guardrails.js';

export interface MockShipmentState {
  ndr: NdrEvent;
  status: 'open' | 'reattempt_scheduled' | 'address_updated' | 'prepaid_link_sent' | 'rto_confirmed' | 'opted_out';
  reattempts: Array<{ date: string; slot: string; note: string; at: string }>;
  address_updates: Array<{ line1: string; landmark: string; city: string; pincode: string; at: string }>;
  payment_mode: string;
  opted_out: boolean;
  rto_reason?: string;
  timeline: Array<{ event: string; detail: string; at: string }>;
}

export interface MockTmsOptions {
  apiKey: string;
  dataDir: string;
  errorRate?: number;
  lostWriteRate?: number;
  rateLimitRpm?: number;
  maxSeed?: number;
}

const KNOWN_SERVICEABLE_PINCODES: Record<string, { city: string; state: string }> = {
  '560038': { city: 'Bengaluru', state: 'Karnataka' },
  '560001': { city: 'Bengaluru', state: 'Karnataka' },
  '226010': { city: 'Lucknow', state: 'Uttar Pradesh' },
  '110016': { city: 'Delhi', state: 'Delhi' },
  '110001': { city: 'Delhi', state: 'Delhi' },
  '400021': { city: 'Mumbai', state: 'Maharashtra' },
  '400001': { city: 'Mumbai', state: 'Maharashtra' },
  '411021': { city: 'Pune', state: 'Maharashtra' },
  '411001': { city: 'Pune', state: 'Maharashtra' },
  '600020': { city: 'Chennai', state: 'Tamil Nadu' },
  '600001': { city: 'Chennai', state: 'Tamil Nadu' },
  '641012': { city: 'Coimbatore', state: 'Tamil Nadu' },
  '641001': { city: 'Coimbatore', state: 'Tamil Nadu' },
  '800012': { city: 'Patna', state: 'Bihar' },
  '800001': { city: 'Patna', state: 'Bihar' },
  '302018': { city: 'Jaipur', state: 'Rajasthan' },
  '302001': { city: 'Jaipur', state: 'Rajasthan' },
  '500034': { city: 'Hyderabad', state: 'Telangana' },
  '500001': { city: 'Hyderabad', state: 'Telangana' },
};

export interface MockTmsInstance {
  router: express.Router;
  shipments: Map<string, MockShipmentState>;
  idempotencyCache: Map<string, { status: number; body: Record<string, unknown> }>;
  stats: {
    requests: number;
    errors500: number;
    errors429: number;
    lostWriteResponses: number;
    idempotencyReplays: number;
    writesExecuted: number;
  };
  setChaos: (opts: { errorRate?: number; lostWriteRate?: number; rateLimitRpm?: number }) => void;
  resetStats: () => void;
  createNdr: (input: {
    reason_code: string;
    language?: string;
    customer_name?: string;
    brand?: string;
    city?: string;
    pincode?: string;
  }) => NdrEvent;
}

export function createMockTms(opts: MockTmsOptions): MockTmsInstance {
  const router = express.Router();
  router.use(express.json());

  let errorRate = opts.errorRate ?? 0.1;
  let lostWriteRate = opts.lostWriteRate ?? 0.1;
  let rateLimitRpm = opts.rateLimitRpm ?? 30;
  let seq = 2001;

  const shipments = new Map<string, MockShipmentState>();
  const pincodes = new Map<string, { city: string; state: string; cod_allowed: boolean }>();
  const idempotencyCache = new Map<string, { status: number; body: Record<string, unknown> }>();
  const requestTimestamps = new Map<string, number[]>();

  for (const [pin, meta] of Object.entries(KNOWN_SERVICEABLE_PINCODES)) {
    pincodes.set(pin, { ...meta, cod_allowed: true });
  }

  // Seed from pilot pack ndr_events.jsonl
  const ndrPath = path.join(opts.dataDir, 'ndr_events.jsonl');
  if (fs.existsSync(ndrPath)) {
    const lines = fs.readFileSync(ndrPath, 'utf-8').split(/\r?\n/).filter(Boolean);
    const limit = opts.maxSeed ?? lines.length;
    for (let i = 0; i < Math.min(limit, lines.length); i++) {
      const ndr = JSON.parse(lines[i]) as NdrEvent;
      ndr.status = 'open';
      shipments.set(ndr.awb, {
        ndr,
        status: 'open',
        reattempts: [],
        address_updates: [],
        payment_mode: ndr.payment_mode,
        opted_out: false,
        timeline: [
          {
            event: 'ndr_created',
            detail: `${ndr.reason_code}: ${ndr.courier_remark}`,
            at: ndr.attempted_at,
          },
        ],
      });
      if (ndr.address?.pincode && /^\d{6}$/.test(ndr.address.pincode) && !pincodes.has(ndr.address.pincode)) {
        pincodes.set(ndr.address.pincode, {
          city: ndr.address.city || 'India',
          state: 'India',
          cod_allowed: true,
        });
      }
    }
  }

  const stats = {
    requests: 0,
    errors500: 0,
    errors429: 0,
    lostWriteResponses: 0,
    idempotencyReplays: 0,
    writesExecuted: 0,
  };

  // Auth + rate limit + random 500 middleware
  router.use((req, res, next) => {
    if (req.path === '/health' || req.path === '/') return next();
    if (req.path === '/v1/sandbox/tenants' && req.method === 'POST') return next();

    stats.requests++;
    const auth = req.headers.authorization || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing or invalid API key' } });
    }

    // Rate limit per key
    if (rateLimitRpm > 0) {
      const now = Date.now();
      const arr = (requestTimestamps.get(token) || []).filter((t) => now - t < 60_000);
      if (arr.length >= rateLimitRpm) {
        stats.errors429++;
        res.setHeader('Retry-After', '2');
        return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
      }
      arr.push(now);
      requestTimestamps.set(token, arr);
    }

    // Simulate random 500s
    if (errorRate > 0 && Math.random() < errorRate) {
      stats.errors500++;
      return res.status(500).json({ error: { code: 'INTERNAL', message: 'Simulated TMS outage' } });
    }

    next();
  });

  router.get('/health', (_req, res) => {
    res.json({ ok: true, seeded: shipments.size });
  });

  router.post('/v1/sandbox/tenants', (req, res) => {
    res.status(201).json({
      name: req.body?.name || 'local-tenant',
      api_key: opts.apiKey,
      note: 'Local mock TMS sandbox key',
    });
  });

  router.get('/v1/ndr', (req, res) => {
    const awb = typeof req.query.awb === 'string' ? req.query.awb : undefined;
    if (awb) {
      const s = shipments.get(awb);
      if (!s) return res.json({ items: [], page: 1, next_page: null, total: 0 });
      return res.json({ items: [s.ndr], page: 1, next_page: null, total: 1 });
    }

    const status = typeof req.query.status === 'string' ? req.query.status : 'open';
    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 50));

    const filtered = Array.from(shipments.values())
      .filter((s) => (status === 'all' ? true : status === 'closed' ? s.ndr.status === 'closed' : s.ndr.status !== 'closed'))
      .map((s) => s.ndr);

    const start = (page - 1) * perPage;
    const slice = filtered.slice(start, start + perPage);
    const nextPage = start + perPage < filtered.length ? page + 1 : null;

    res.json({ items: slice, page, per_page: perPage, next_page: nextPage, total: filtered.length });
  });

  router.get('/v1/shipments/:awb', (req, res) => {
    const s = shipments.get(req.params.awb);
    if (!s) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Shipment not found' } });
    res.json({
      awb: s.ndr.awb,
      ndr_id: s.ndr.ndr_id,
      brand: s.ndr.brand,
      status: s.status,
      reason_code: s.ndr.reason_code,
      payment_mode: s.payment_mode,
      opted_out: s.opted_out,
      address: s.ndr.address,
      reattempts: s.reattempts,
      address_updates: s.address_updates,
      rto_reason: s.rto_reason,
      timeline: s.timeline,
      ndr: s.ndr,
    });
  });

  router.get('/v1/pincodes/:pincode', (req, res) => {
    const pin = req.params.pincode;
    if (!/^\d{6}$/.test(pin)) {
      return res.status(400).json({ pincode: pin, serviceable: false, reason: 'Invalid pincode format (must be 6 digits)' });
    }
    const info = pincodes.get(pin);
    if (!info) {
      return res.json({ pincode: pin, serviceable: false, reason: 'Pincode is currently unserviceable' });
    }
    res.json({ pincode: pin, serviceable: true, city: info.city, state: info.state, cod_allowed: info.cod_allowed });
  });

  function handleWrite(
    req: express.Request,
    res: express.Response,
    executor: (s: MockShipmentState) => { status: number; body: Record<string, unknown> }
  ) {
    const awb = req.params.awb;
    const s = shipments.get(awb);
    if (!s) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Shipment not found' } });
    }
    const idemKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : '';
    const scopedKey = idemKey ? `${req.path}:${idemKey}` : '';

    if (scopedKey && idempotencyCache.has(scopedKey)) {
      stats.idempotencyReplays++;
      const cached = idempotencyCache.get(scopedKey)!;
      res.setHeader('X-Idempotency-Replayed', 'true');
      return res.status(cached.status).json({ ...cached.body, deduplicated: true });
    }

    const result = executor(s);
    if (result.status >= 200 && result.status < 300) {
      stats.writesExecuted++;
      if (scopedKey) {
        idempotencyCache.set(scopedKey, result);
      }
      // Simulate a lost response: write ALREADY succeeded on the TMS, but response drops!
      if (lostWriteRate > 0 && Math.random() < lostWriteRate) {
        stats.lostWriteResponses++;
        return res.status(502).json({ error: { code: 'UPSTREAM_TIMEOUT', message: 'Response lost after commit' } });
      }
    }

    return res.status(result.status).json(result.body);
  }

  router.post('/v1/shipments/:awb/reattempt', (req, res) => {
    handleWrite(req, res, (s) => {
      const { date, slot, note } = req.body || {};
      if (!date || !['morning', 'afternoon', 'evening'].includes(slot)) {
        return { status: 400, body: { error: { code: 'BAD_REQUEST', message: 'Invalid date or slot' } } };
      }
      const dv = validateExplicitDateIST(date);
      if (!dv.valid) {
        return { status: 422, body: { error: { code: 'INVALID_DATE', message: dv.reason || 'Invalid date' } } };
      }
      const at = new Date().toISOString();
      s.reattempts.push({ date, slot, note: note || '', at });
      s.status = 'reattempt_scheduled';
      s.ndr.status = 'closed';
      s.timeline.push({ event: 'reattempt_scheduled', detail: `${date} (${slot})`, at });
      return { status: 200, body: { ok: true, awb: s.ndr.awb, date, slot, reattempt_count: s.reattempts.length } };
    });
  });

  router.post('/v1/shipments/:awb/address', (req, res) => {
    handleWrite(req, res, (s) => {
      const { line1, landmark, city, pincode } = req.body || {};
      if (!line1 || !pincode || !/^\d{6}$/.test(pincode) || !pincodes.has(pincode)) {
        return {
          status: 422,
          body: { error: { code: 'UNSERVICEABLE_PINCODE', message: `Pincode ${pincode} is not serviceable` } },
        };
      }
      const at = new Date().toISOString();
      s.address_updates.push({ line1, landmark: landmark || '', city: city || s.ndr.address.city, pincode, at });
      s.ndr.address = { line1, landmark: landmark || '', city: city || s.ndr.address.city, pincode };
      s.status = 'address_updated';
      s.ndr.status = 'closed';
      s.timeline.push({ event: 'address_updated', detail: `Updated pincode ${pincode}`, at });
      return { status: 200, body: { ok: true, awb: s.ndr.awb, pincode, update_count: s.address_updates.length } };
    });
  });

  router.post('/v1/shipments/:awb/payment-mode', (req, res) => {
    handleWrite(req, res, (s) => {
      const { mode } = req.body || {};
      if (mode !== 'prepaid') {
        return { status: 400, body: { error: { code: 'BAD_REQUEST', message: 'Only prepaid mode supported' } } };
      }
      const at = new Date().toISOString();
      s.payment_mode = 'PREPAID';
      s.status = 'prepaid_link_sent';
      s.ndr.status = 'closed';
      s.timeline.push({ event: 'payment_mode_updated', detail: 'Switched to prepaid; link queued', at });
      return { status: 200, body: { ok: true, awb: s.ndr.awb, mode: 'prepaid', payment_link_sent: true } };
    });
  });

  router.post('/v1/shipments/:awb/rto', (req, res) => {
    handleWrite(req, res, (s) => {
      const at = new Date().toISOString();
      s.rto_reason = req.body?.reason || 'Customer requested RTO';
      s.status = 'rto_confirmed';
      s.ndr.status = 'closed';
      s.timeline.push({ event: 'rto_confirmed', detail: s.rto_reason!, at });
      return { status: 200, body: { ok: true, awb: s.ndr.awb, status: 'rto_confirmed' } };
    });
  });

  router.post('/v1/shipments/:awb/opt-out', (req, res) => {
    handleWrite(req, res, (s) => {
      const at = new Date().toISOString();
      s.opted_out = true;
      s.status = 'opted_out';
      s.ndr.status = 'closed';
      s.timeline.push({ event: 'opted_out', detail: 'Customer opted out via STOP', at });
      return { status: 200, body: { ok: true, awb: s.ndr.awb, opted_out: true } };
    });
  });

  router.post('/v1/webhooks', (req, res) => {
    res.status(201).json({ ok: true, url: req.body?.url || '', id: `wh_${Date.now()}` });
  });

  function createNdr(input: {
    reason_code: string;
    language?: string;
    customer_name?: string;
    brand?: string;
    city?: string;
    pincode?: string;
  }): NdrEvent {
    const id = seq++;
    const awb = `DLVLOCAL${100000 + id}`;
    const ndr_id = `NDRLOCAL${String(id).padStart(5, '0')}`;
    const remarkMap: Record<string, string> = {
      CUSTOMER_NOT_REACHABLE: 'Phone switched off, no answer at door',
      ADDRESS_ISSUE: 'Address incomplete, house number missing',
      FUTURE_DELIVERY_REQUESTED: 'Customer asked to come later',
      CUSTOMER_REFUSED: 'Customer says not ordered',
      COD_NOT_READY: 'Customer did not have cash',
    };
    const cityPin: Record<string, string> = {
      Bengaluru: '560038',
      Mumbai: '400021',
      Delhi: '110016',
      Pune: '411021',
      Lucknow: '226010',
      Chennai: '600020',
      Coimbatore: '641012',
      Patna: '800012',
      Jaipur: '302018',
      Hyderabad: '500034',
    };
    const city = input.city || 'Bengaluru';
    const ndr: NdrEvent = {
      ndr_id,
      awb,
      brand: input.brand || 'boAt',
      reason_code: input.reason_code || 'CUSTOMER_NOT_REACHABLE',
      courier_remark: remarkMap[input.reason_code] || 'Delivery attempt failed',
      attempt_no: 1,
      attempted_at: new Date().toISOString(),
      payment_mode: 'COD',
      cod_amount: 899,
      customer: {
        name: input.customer_name || 'Demo Customer',
        phone: `98${String(10000000 + id).slice(0, 8)}`,
        preferred_language: input.language || null,
      },
      address: {
        line1: '12, MG Road',
        city,
        pincode: input.pincode || cityPin[city] || '560038',
      },
      items: [{ sku: 'SKU-DEMO-1', name: 'Wireless earbuds', qty: 1 }],
      status: 'open',
    };
    shipments.set(awb, {
      ndr,
      status: 'open',
      reattempts: [],
      address_updates: [],
      payment_mode: 'COD',
      opted_out: false,
      timeline: [{ event: 'ndr_created', detail: `${ndr.reason_code}: ${ndr.courier_remark}`, at: ndr.attempted_at }],
    });
    return ndr;
  }

  router.post('/v1/sandbox/ndr', (req, res) => {
    const ndr = createNdr(req.body || {});
    res.status(201).json(ndr);
  });

  return {
    router,
    shipments,
    idempotencyCache,
    stats,
    setChaos: (c) => {
      if (c.errorRate !== undefined) errorRate = c.errorRate;
      if (c.lostWriteRate !== undefined) lostWriteRate = c.lostWriteRate;
      if (c.rateLimitRpm !== undefined) rateLimitRpm = c.rateLimitRpm;
    },
    resetStats: () => {
      stats.requests = 0;
      stats.errors500 = 0;
      stats.errors429 = 0;
      stats.lostWriteResponses = 0;
      stats.idempotencyReplays = 0;
      stats.writesExecuted = 0;
    },
    createNdr,
  };
}
