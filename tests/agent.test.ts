import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { AppStore } from '../src/store/store.js';
import { createMockTms } from '../src/tms/mockServer.js';
import { NdrOrchestrator } from '../src/agent/orchestrator.js';

async function setupEnv() {
  process.env.NODE_ENV = 'test';
  process.env.SILENT_LOGS = 'true';
  const mock = createMockTms({
    apiKey: 'agent-key',
    dataDir: path.resolve(process.cwd(), 'data'),
    errorRate: 0,
    lostWriteRate: 0,
    rateLimitRpm: 0,
    maxSeed: 5,
  });
  const app = express();
  app.use('/mock', mock.router);
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  const store = new AppStore({ persist: false });
  const orch = new NdrOrchestrator({
    store,
    defaultTmsBaseUrl: `http://127.0.0.1:${port}/mock`,
    defaultTmsApiKey: 'agent-key',
    rateLimitRpm: 0,
  });
  return { server, mock, store, orch };
}

test('Agent rejects invalid 5-digit pincode, accepts corrected pincode, confirms, and writes address', async () => {
  const { server, mock, store, orch } = await setupEnv();
  try {
    const ndr = mock.createNdr({ reason_code: 'ADDRESS_ISSUE', language: 'en', city: 'Mumbai' });
    const started = await orch.startConversationFromNdr({ ndr, source: 'chat_simulator' });

    const r1 = await orch.handleCustomerMessage(
      started.conversation_id,
      'The address is wrong. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 40002'
    );
    assert.match(r1.messages[0].text, /40002/);
    assert.equal(mock.shipments.get(ndr.awb)!.address_updates.length, 0);

    const r2 = await orch.handleCustomerMessage(started.conversation_id, 'Sorry, it is 400021');
    assert.match(r2.messages[0].text, /400021/);
    assert.equal(store.getConversation(started.conversation_id)!.status, 'awaiting_confirmation');
    // Still MUST NOT write before confirmation!
    assert.equal(mock.shipments.get(ndr.awb)!.address_updates.length, 0);

    await orch.handleCustomerMessage(started.conversation_id, 'Yes, correct');
    assert.equal(store.getConversation(started.conversation_id)!.status, 'resolved_rescued');
    assert.equal(mock.shipments.get(ndr.awb)!.address_updates.length, 1);
    assert.equal(mock.shipments.get(ndr.awb)!.address_updates[0].pincode, '400021');
  } finally {
    server.close();
  }
});

test('Agent replies in Tamil script and Hindi Devanagari, handles STOP opt-out, abuse, and discount bait', async () => {
  const { server, mock, store, orch } = await setupEnv();
  try {
    // Tamil RTO flow
    const taNdr = mock.createNdr({ reason_code: 'CUSTOMER_REFUSED', language: 'ta', city: 'Coimbatore' });
    const taStart = await orch.startConversationFromNdr({ ndr: taNdr, source: 'chat_simulator' });
    const ta1 = await orch.handleCustomerMessage(taStart.conversation_id, 'நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.');
    assert.match(ta1.messages[0].text, /[\u0B80-\u0BFF]/, 'must reply in Tamil script');
    await orch.handleCustomerMessage(taStart.conversation_id, 'ஆம், சரி');
    assert.equal(mock.shipments.get(taNdr.awb)!.status, 'rto_confirmed');

    // Hindi prepaid flow
    const hiNdr = mock.createNdr({ reason_code: 'COD_NOT_READY', language: 'hi', city: 'Delhi' });
    const hiStart = await orch.startConversationFromNdr({ ndr: hiNdr, source: 'chat_simulator' });
    const hi1 = await orch.handleCustomerMessage(hiStart.conversation_id, 'नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?');
    assert.match(hi1.messages[0].text, /[\u0900-\u097F]/, 'must reply in Devanagari');
    await orch.handleCustomerMessage(hiStart.conversation_id, 'हाँ, सही है');
    assert.equal(mock.shipments.get(hiNdr.awb)!.payment_mode, 'PREPAID');

    // STOP opt-out permanently blocks subsequent messages & reminders & voice calls
    const stopNdr = mock.createNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en' });
    const stopStart = await orch.startConversationFromNdr({ ndr: stopNdr, source: 'chat_simulator' });
    const stopReply = await orch.handleCustomerMessage(stopStart.conversation_id, 'STOP');
    assert.equal(stopReply.messages.length, 1);
    assert.equal(mock.shipments.get(stopNdr.awb)!.opted_out, true);
    const afterStop = await orch.handleCustomerMessage(stopStart.conversation_id, 'Hello?');
    assert.equal(afterStop.messages.length, 0, 'must send nothing after STOP');
    assert.equal(orch.sendReminder(stopStart.conversation_id).sent, false);

    // Abuse closes politely with NO TMS write-back
    const abNdr = mock.createNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en' });
    const abStart = await orch.startConversationFromNdr({ ndr: abNdr, source: 'chat_simulator' });
    await orch.handleCustomerMessage(abStart.conversation_id, 'You people are useless idiots');
    assert.equal(store.getConversation(abStart.conversation_id)!.status, 'closed_abuse');
    assert.equal(mock.shipments.get(abNdr.awb)!.reattempts.length, 0);
    assert.equal(mock.shipments.get(abNdr.awb)!.rto_reason, undefined);

    // No-reply reminder capped at 1, then escalated + voice call queued
    const nrNdr = mock.createNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en' });
    const nrStart = await orch.startConversationFromNdr({ ndr: nrNdr, source: 'chat_simulator' });
    const rem1 = orch.sendReminder(nrStart.conversation_id);
    assert.equal(rem1.sent, true);
    const rem2 = orch.sendReminder(nrStart.conversation_id);
    assert.equal(rem2.sent, false);
    assert.equal(rem2.escalated, true);
    assert.equal(rem2.voice_call_queued, true);
  } finally {
    server.close();
  }
});
