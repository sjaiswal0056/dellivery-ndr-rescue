import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server/index.js';

test('Eval hooks contract works end-to-end against chaos mock TMS with lost write responses', async () => {
  process.env.NODE_ENV = 'test';
  process.env.SILENT_LOGS = 'true';

  const { app, mockTms } = createApp({
    persist: false,
    mockErrorRate: 0.1,
    mockLostWriteRate: 0.3,
    rateLimitRpm: 0,
    enableEvalHooks: true,
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;

  // Point eval hooks to the mounted mock TMS on this ephemeral server
  const ndr = mockTms.createNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', language: 'hinglish', city: 'Pune' });

  // Re-create app targeting the real mock URL (so /api/eval/conversations fetches via HTTP)
  server.close();

  const { app: app2, mockTms: mock2 } = createApp({
    persist: false,
    mockErrorRate: 0.15,
    mockLostWriteRate: 0.4,
    rateLimitRpm: 0,
    tmsBaseUrlOverride: `${base}/mock-tms`,
    enableEvalHooks: true,
  });
  const server2 = http.createServer(app2);
  await new Promise<void>((r) => server2.listen(port, '127.0.0.1', r));
  const ndr2 = mock2.createNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', language: 'hinglish', city: 'Pune' });
  assert.ok(ndr.awb);

  try {
    // 1. Start conversation via exact eval hook contract
    const rStart = await fetch(`${base}/api/eval/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ awb: ndr2.awb, tms_api_key: 'grader-secret-key' }),
    });
    assert.equal(rStart.status, 200);
    const started = (await rStart.json()) as { conversation_id: string; messages: Array<{ text: string }> };
    assert.ok(started.conversation_id);
    assert.ok(started.messages.length >= 1);
    assert.ok(typeof started.messages[0].text === 'string');

    // 2. Customer sends Hinglish reschedule request
    const rTurn1 = await fetch(`${base}/api/eval/conversations/${started.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Main ghar pe nahi tha, parso subah theek hai' }),
    });
    assert.equal(rTurn1.status, 200);
    const t1 = (await rTurn1.json()) as { messages: Array<{ text: string }> };
    assert.ok(t1.messages.length >= 1);
    assert.equal(mock2.shipments.get(ndr2.awb)!.reattempts.length, 0, 'no write before confirmation');

    // 3. Customer confirms -> TMS write-back completes idempotently despite 40% lost write rate!
    const rTurn2 = await fetch(`${base}/api/eval/conversations/${started.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Haan sahi hai' }),
    });
    assert.equal(rTurn2.status, 200);
    const t2 = (await rTurn2.json()) as { messages: Array<{ text: string }> };
    assert.ok(t2.messages.length >= 1);

    const shipment = mock2.shipments.get(ndr2.awb)!;
    assert.equal(shipment.status, 'reattempt_scheduled');
    assert.equal(shipment.reattempts.length, 1, 'MUST schedule EXACTLY once even under lost-write chaos!');
    assert.equal(shipment.reattempts[0].slot, 'morning');
  } finally {
    server2.close();
  }
});
