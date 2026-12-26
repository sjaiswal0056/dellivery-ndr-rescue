import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { env, getEffectiveTmsBaseUrl, getEffectiveTmsApiKey } from '../config/env.js';
import { AppStore } from '../store/store.js';
import { createMockTms } from '../tms/mockServer.js';
import { NdrOrchestrator } from '../agent/orchestrator.js';
import { startBackgroundServices } from '../services/poller.js';
import { computeMetrics } from '../services/metrics.js';
import { getRecentSafeLogs, safeLog } from '../safety/pii.js';
import { queueVoiceFallback } from '../services/voiceFallback.js';
import type { BrandConfig, NdrEvent } from '../types.js';

export function createApp(opts?: {
  persist?: boolean;
  mockErrorRate?: number;
  mockLostWriteRate?: number;
  rateLimitRpm?: number;
  tmsBaseUrlOverride?: string;
  enableEvalHooks?: boolean;
}) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const store = new AppStore({ persist: opts?.persist ?? true });

  // Mount built-in mock TMS sandbox at /mock-tms (used for local dev, demos, and fallback tests)
  const mockTms = createMockTms({
    apiKey: env.mockTmsApiKey,
    dataDir: env.dataDir,
    errorRate: opts?.mockErrorRate ?? env.mockTmsErrorRate,
    lostWriteRate: opts?.mockLostWriteRate ?? env.mockTmsLostWriteRate,
    rateLimitRpm: opts?.rateLimitRpm ?? env.mockTmsRateLimitRpm,
  });
  app.use('/mock-tms', mockTms.router);

  const effectiveTmsBaseUrl = opts?.tmsBaseUrlOverride || getEffectiveTmsBaseUrl();
  const effectiveTmsApiKey = getEffectiveTmsApiKey();

  const orchestrator = new NdrOrchestrator({
    store,
    defaultTmsBaseUrl: effectiveTmsBaseUrl,
    defaultTmsApiKey: effectiveTmsApiKey,
    rateLimitRpm: opts?.rateLimitRpm ?? env.mockTmsRateLimitRpm,
  });

  const bg = startBackgroundServices(store, orchestrator);
  const evalHooksEnabled = opts?.enableEvalHooks ?? env.enableEvalHooks;

  const resolveDemoTmsBaseUrl = (req: express.Request): string => {
    if (opts?.tmsBaseUrlOverride) return opts.tmsBaseUrlOverride;
    if (env.useLocalMockTms && env.isVercel && req.headers.host) {
      const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0] || 'https';
      return `${proto}://${req.headers.host}/mock-tms`;
    }
    return effectiveTmsBaseUrl;
  };

  // Flush store synchronously on Vercel serverless after mutating requests
  if (env.isVercel) {
    app.use((req, res, next) => {
      if (req.method !== 'GET') {
        res.on('finish', () => store.flush());
      }
      next();
    });
  }

  // Health & runtime status
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: env.useLocalMockTms ? 'local_mock_tms' : 'live_tms',
      tms_base_url: effectiveTmsBaseUrl,
      eval_hooks_enabled: evalHooksEnabled,
      llm_provider: env.llmProvider,
      seeded_mock_ndrs: mockTms.shipments.size,
      conversations: store.conversations.size,
    });
  });

  // =========================================================================
  // REQUIRED AUTOMATED EVALUATION HOOKS (exact contract from problem brief)
  // =========================================================================
  if (evalHooksEnabled) {
    app.post('/api/eval/conversations', async (req, res) => {
      try {
        const awb = typeof req.body?.awb === 'string' ? req.body.awb.trim() : '';
        const tmsApiKey = typeof req.body?.tms_api_key === 'string' ? req.body.tms_api_key.trim() : '';
        if (!awb || !tmsApiKey) {
          return res.status(400).json({ error: 'Both "awb" and "tms_api_key" are required' });
        }
        // Always hit the configured TMS sandbox URL (or mock override in tests)
        const targetBaseUrl = opts?.tmsBaseUrlOverride || env.tmsBaseUrl;
        const result = await orchestrator.startConversationFromAwb({
          awb,
          tmsApiKey,
          tmsBaseUrl: targetBaseUrl,
          source: 'eval_hook',
          isEval: true,
        });
        return res.status(200).json({
          conversation_id: result.conversation_id,
          messages: result.messages.map((m) => ({ text: m.text })),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        safeLog('error', 'eval.start_failed', { data: { error: msg } });
        return res.status(502).json({ error: msg });
      }
    });

    app.post('/api/eval/conversations/:id/messages', async (req, res) => {
      try {
        const convId = req.params.id;
        const text = typeof req.body?.text === 'string' ? req.body.text : '';
        const result = await orchestrator.handleCustomerMessage(convId, text);
        return res.status(200).json({
          messages: result.messages.map((m) => ({ text: m.text })),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('not found')) {
          return res.status(404).json({ error: msg });
        }
        safeLog('error', 'eval.message_failed', { data: { error: msg } });
        return res.status(500).json({ error: msg });
      }
    });
  }

  // =========================================================================
  // TMS WEBHOOK RECEIVER (ndr.created)
  // =========================================================================
  app.post('/api/webhooks/tms', async (req, res) => {
    try {
      const payload = req.body as { event?: string; data?: NdrEvent } & Partial<NdrEvent>;
      const ndr = (payload.data || payload) as NdrEvent;
      if (!ndr?.awb || !ndr?.reason_code) {
        return res.status(400).json({ error: 'Invalid webhook payload' });
      }
      if (store.findConversationByAwb(ndr.awb)) {
        return res.status(200).json({ ok: true, deduplicated: true });
      }
      const result = await orchestrator.startConversationFromNdr({ ndr, source: 'webhook' });
      return res.status(201).json({ ok: true, conversation_id: result.conversation_id });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // =========================================================================
  // OPS CONSOLE & WHATSAPP CHAT SIMULATOR APIS
  // =========================================================================
  app.get('/api/conversations', (req, res) => {
    const items = store.listConversations({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      reason_code: typeof req.query.reason_code === 'string' ? req.query.reason_code : undefined,
      brand: typeof req.query.brand === 'string' ? req.query.brand : undefined,
      language: typeof req.query.language === 'string' ? req.query.language : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json({
      items: items.map((c) => ({
        ...c,
        // Mask raw phone in list view
        customer_phone: c.customer_phone ? `******${c.customer_phone.slice(-4)}` : undefined,
      })),
      total: items.length,
    });
  });

  app.get('/api/conversations/:id', (req, res) => {
    const conv = store.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    res.json({
      conversation: {
        ...conv,
        customer_phone: conv.customer_phone ? `******${conv.customer_phone.slice(-4)}` : undefined,
      },
      timeline: store.getTimelineForAwb(conv.awb),
      voice_calls: store.listVoiceCalls(conv.awb),
      tms_shipment: mockTms.shipments.get(conv.awb) || null,
    });
  });

  app.post('/api/conversations', async (req, res) => {
    try {
      const { awb, create_demo, reason_code, language, brand, city, customer_name } = req.body || {};
      let targetAwb = awb as string | undefined;

      if (create_demo || !targetAwb) {
        const created = mockTms.createNdr({
          reason_code: reason_code || 'CUSTOMER_NOT_REACHABLE',
          language: language || 'en',
          brand: brand || 'boAt',
          city: city || 'Bengaluru',
          customer_name: customer_name || 'Aarav Mehta',
        });
        targetAwb = created.awb;
        const result = await orchestrator.startConversationFromNdr({
          ndr: created,
          tmsApiKey: env.mockTmsApiKey,
          tmsBaseUrl: resolveDemoTmsBaseUrl(req),
          source: 'chat_simulator',
        });
        if (env.isVercel) store.flush();
        return res.status(201).json({
          conversation_id: result.conversation_id,
          messages: result.messages,
          conversation: result.conversation,
        });
      }

      const result = await orchestrator.startConversationFromAwb({
        awb: targetAwb,
        tmsApiKey: env.useLocalMockTms ? env.mockTmsApiKey : env.tmsApiKey,
        tmsBaseUrl: resolveDemoTmsBaseUrl(req),
        source: 'chat_simulator',
      });
      if (env.isVercel) store.flush();
      res.status(201).json({
        conversation_id: result.conversation_id,
        messages: result.messages,
        conversation: result.conversation,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/conversations/:id/messages', async (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      if (!text.trim()) return res.status(400).json({ error: 'Message text required' });
      const result = await orchestrator.handleCustomerMessage(req.params.id, text);
      res.json({
        messages: result.messages,
        conversation: {
          ...result.conversation,
          customer_phone: result.conversation.customer_phone
            ? `******${result.conversation.customer_phone.slice(-4)}`
            : undefined,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.post('/api/conversations/:id/takeover', (req, res) => {
    try {
      const enable = req.body?.enable !== false;
      const conv = orchestrator.opsTakeover(req.params.id, enable);
      res.json({ ok: true, conversation: conv });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/conversations/:id/ops-reply', (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) return res.status(400).json({ error: 'Reply text required' });
      const conv = orchestrator.opsSendReply(req.params.id, text);
      res.json({ ok: true, conversation: conv });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/conversations/:id/reminder', (req, res) => {
    const result = orchestrator.sendReminder(req.params.id);
    res.json(result);
  });

  app.post('/api/conversations/:id/voice-fallback', (req, res) => {
    const conv = store.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    const call = queueVoiceFallback(store, conv);
    res.json({ ok: true, voice_call: call });
  });

  app.get('/api/metrics', (_req, res) => {
    res.json({
      ...computeMetrics(store),
      mock_tms_stats: mockTms.stats,
    });
  });

  app.get('/api/brands', (_req, res) => {
    res.json({ items: store.listBrandConfigs() });
  });

  app.put('/api/brands/:brand', (req, res) => {
    const existing = store.getBrandConfig(req.params.brand);
    const updated: BrandConfig = {
      ...existing,
      ...req.body,
      brand: req.params.brand,
    };
    store.upsertBrandConfig(updated);
    res.json({ ok: true, item: updated });
  });

  app.get('/api/ndrs/sample', (req, res) => {
    const limit = Math.min(50, Number(req.query.limit) || 20);
    const items = Array.from(mockTms.shipments.values())
      .slice(0, limit)
      .map((s) => ({
        awb: s.ndr.awb,
        ndr_id: s.ndr.ndr_id,
        brand: s.ndr.brand,
        reason_code: s.ndr.reason_code,
        courier_remark: s.ndr.courier_remark,
        city: s.ndr.address.city,
        cod_amount: s.ndr.cod_amount,
        preferred_language: s.ndr.customer.preferred_language,
        status: s.status,
      }));
    res.json({ items });
  });

  app.get('/api/logs', (req, res) => {
    const limit = Math.min(200, Number(req.query.limit) || 60);
    res.json({ items: getRecentSafeLogs(limit) });
  });

  app.get('/api/voice-calls', (_req, res) => {
    res.json({ items: store.listVoiceCalls() });
  });

  app.post('/api/admin/poll', async (req, res) => {
    const maxNew = Math.min(30, Number(req.body?.max_new) || 5);
    const result = await bg.pollOnce(maxNew);
    res.json(result);
  });

  app.post('/api/admin/seed-demo', async (req, res) => {
    // Seed 6 rich demo conversations covering all 5 reason codes + 4 languages
    const specs = [
      { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'hinglish', brand: 'Bewakoof', city: 'Mumbai', customer_name: 'Rohan Sharma', turns: ['Main ghar pe nahi tha, parso subah theek hai', 'Haan sahi hai'] },
      { reason_code: 'ADDRESS_ISSUE', language: 'en', brand: 'Wakefit', city: 'Bengaluru', customer_name: 'Ananya Rao', turns: ['The address is wrong. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 56003', 'Sorry, it is 560038', 'Yes, correct'] },
      { reason_code: 'COD_NOT_READY', language: 'hi', brand: 'Snitch', city: 'Delhi', customer_name: 'Amit Verma', turns: ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'] },
      { reason_code: 'CUSTOMER_REFUSED', language: 'ta', brand: 'boAt', city: 'Coimbatore', customer_name: 'Karthik Nair', turns: ['நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.', 'ஆம், சரி'] },
      { reason_code: 'FUTURE_DELIVERY_REQUESTED', language: 'en', brand: 'Plum', city: 'Pune', customer_name: 'Priya Iyer', turns: ['Give me 20% discount and I will accept it'] },
      { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', brand: 'Mamaearth', city: 'Hyderabad', customer_name: 'Sneha Gupta', turns: [] },
    ];
    const created: string[] = [];
    for (const sp of specs) {
      const ndr = mockTms.createNdr(sp);
      const started = await orchestrator.startConversationFromNdr({
        ndr,
        tmsApiKey: env.mockTmsApiKey,
        tmsBaseUrl: resolveDemoTmsBaseUrl(req),
        source: 'chat_simulator',
      });
      created.push(started.conversation_id);
      for (const turn of sp.turns) {
        await orchestrator.handleCustomerMessage(started.conversation_id, turn);
      }
      if (sp.turns.length === 0) {
        orchestrator.sendReminder(started.conversation_id);
      }
    }
    res.json({ ok: true, created_count: created.length, conversation_ids: created });
  });

  app.get('/api/eval/report', (_req, res) => {
    const reportPath = path.join(env.dataDir, 'eval_results.json');
    if (!fs.existsSync(reportPath)) {
      return res.json({ available: false });
    }
    const data = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
    res.json({ available: true, ...data });
  });

  // Serve built React frontend in production / single-port mode
  const webDist = path.resolve(process.cwd(), 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/mock-tms')) return next();
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return { app, store, mockTms, orchestrator, bg };
}

// Start server only when executed directly
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('src/server/index.ts') ||
    process.argv[1].endsWith('src\\server\\index.ts') ||
    process.argv[1].endsWith('dist/server/index.js') ||
    process.argv[1].endsWith('dist\\server\\index.js'));

if (isDirectRun) {
  const { app } = createApp();
  app.listen(env.port, () => {
    safeLog('info', 'server.started', {
      data: {
        port: env.port,
        mode: env.useLocalMockTms ? 'local_mock_tms' : 'live_tms',
        eval_hooks_enabled: env.enableEvalHooks,
        tms_base_url: getEffectiveTmsBaseUrl(),
      },
    });
    console.log(`\n🚀 Dellivery NDR Rescue running at http://localhost:${env.port}`);
    console.log(`   Ops Console & WhatsApp Chat : http://localhost:${env.port}`);
    console.log(`   Eval Hooks Enabled          : ${env.enableEvalHooks}`);
    console.log(`   TMS Backend                 : ${getEffectiveTmsBaseUrl()}\n`);
  });
}
