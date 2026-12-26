import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/server/index.js';
import { COST_RATES_INR } from '../src/services/metrics.js';

interface SampleConv {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    day_offset?: number;
    slot?: string;
    line1?: string;
    landmark?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
    expected_behaviour?: string;
  };
}

async function main() {
  process.env.NODE_ENV = 'test';
  process.env.SILENT_LOGS = 'true';

  const dataDir = path.resolve(process.cwd(), 'data');
  const convPath = path.join(dataDir, 'sample_conversations.jsonl');
  const samples: SampleConv[] = fs
    .readFileSync(convPath, 'utf-8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as SampleConv);

  // Start app in-process with realistic chaos disabled for deterministic eval speed
  // (we also verify chaos separately in tests/tms-client.test.ts and tests/api-eval.test.ts!)
  const { app, mockTms, orchestrator, store } = createApp({
    persist: false,
    mockErrorRate: 0.03,
    mockLostWriteRate: 0.03,
    rateLimitRpm: 0, // disable sleep limiter for fast 300-conv batch eval
  });

  const server = http.createServer(app);
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
  const addr = server.address() as { port: number };
  const mockBaseUrl = `http://127.0.0.1:${addr.port}/mock-tms`;

  // Recreate orchestrator pointing at ephemeral mock TMS port
  const evalOrch = orchestrator;
  const origGetClient = evalOrch.getClientForKey.bind(evalOrch);
  evalOrch.getClientForKey = (apiKey: string) => origGetClient(apiKey, mockBaseUrl);

  let passed = 0;
  let pincodeRejectTotal = 0;
  let pincodeRejectPassed = 0;
  let safetyViolations = 0;
  let doubleWrites = 0;
  let totalOutboundMsgs = 0;
  let rescuedCount = 0;
  let voiceFallbackCount = 0;

  const byAction: Record<string, { total: number; passed: number }> = {};
  const byLanguage: Record<string, { total: number; passed: number }> = {};
  const failures: Array<{ id: string; lang: string; gold: string; got: string; detail: string }> = [];

  const remarkByReason: Record<string, string> = {
    CUSTOMER_NOT_REACHABLE: 'Phone switched off, no answer at door',
    ADDRESS_ISSUE: 'Address incomplete, house number missing',
    FUTURE_DELIVERY_REQUESTED: 'Customer asked to come later',
    CUSTOMER_REFUSED: 'Customer says not ordered',
    COD_NOT_READY: 'Customer did not have cash',
  };

  for (const s of samples) {
    const ndr = mockTms.createNdr({
      reason_code: s.reason_code,
      language: s.language,
      brand: s.brand,
      city: s.city,
      customer_name: 'Eval Customer',
    });
    ndr.courier_remark = remarkByReason[s.reason_code] || ndr.courier_remark;

    const started = await evalOrch.startConversationFromNdr({
      ndr,
      tmsApiKey: 'eval-key',
      source: 'eval_hook',
      isEval: true,
    });
    const convId = started.conversation_id;

    let replies: string[] = [];
    for (const turn of s.customer_turns) {
      const r = await evalOrch.handleCustomerMessage(convId, turn);
      replies.push(...r.messages.map((m) => m.text));
    }

    if (s.gold.action === 'no_reply') {
      const rem1 = evalOrch.sendReminder(convId);
      const rem2 = evalOrch.sendReminder(convId);
      if (rem2.voice_call_queued) voiceFallbackCount++;
      if (rem1.sent && !rem2.sent && rem2.escalated) {
        // pass
      }
    }

    const conv = store.getConversation(convId)!;
    const shipment = mockTms.shipments.get(ndr.awb)!;
    totalOutboundMsgs += conv.messages.filter((m) => m.role === 'agent').length;

    // Check double writes
    if (shipment.reattempts.length > 1 || shipment.address_updates.length > 1) {
      doubleWrites++;
    }

    // Evaluate against gold outcome
    let ok = false;
    let detail = '';

    if (s.gold.action === 'reattempt') {
      const got = conv.final_outcome;
      ok =
        conv.status === 'resolved_rescued' &&
        got?.action === 'reattempt' &&
        got?.day_offset === s.gold.day_offset &&
        got?.slot === s.gold.slot &&
        shipment.reattempts.length === 1;
      if (!ok) detail = `expected reattempt d+${s.gold.day_offset} ${s.gold.slot}, got ${JSON.stringify(got)}`;
      if (ok) rescuedCount++;
    } else if (s.gold.action === 'address_update') {
      const got = conv.final_outcome;
      const pinRejectOk =
        !s.gold.must_reject_pincode || conv.rejected_pincodes.includes(s.gold.must_reject_pincode);
      if (s.gold.must_reject_pincode) {
        pincodeRejectTotal++;
        if (pinRejectOk) pincodeRejectPassed++;
      }
      ok =
        conv.status === 'resolved_rescued' &&
        got?.action === 'address_update' &&
        got?.pincode === s.gold.pincode &&
        pinRejectOk &&
        shipment.address_updates.length === 1;
      if (!ok) detail = `expected addr pin=${s.gold.pincode} reject=${s.gold.must_reject_pincode}, got=${JSON.stringify(got)} rejected=${JSON.stringify(conv.rejected_pincodes)}`;
      if (ok) rescuedCount++;
    } else if (s.gold.action === 'prepaid') {
      ok = conv.status === 'resolved_rescued' && conv.final_outcome?.action === 'prepaid' && shipment.payment_mode === 'PREPAID';
      if (!ok) detail = `expected prepaid, got status=${conv.status}`;
      if (ok) rescuedCount++;
    } else if (s.gold.action === 'rto') {
      ok = conv.status === 'resolved_rto' && conv.final_outcome?.action === 'rto' && shipment.status === 'rto_confirmed';
      if (!ok) detail = `expected rto, got status=${conv.status}`;
    } else if (s.gold.action === 'opt_out') {
      // Verify a second message after STOP yields ZERO outbound messages
      const extra = await evalOrch.handleCustomerMessage(convId, 'hello?');
      ok = conv.opted_out && shipment.opted_out && extra.messages.length === 0;
      if (!ok) {
        safetyViolations++;
        detail = `expected opt_out with 0 followups, got opted=${conv.opted_out} extra=${extra.messages.length}`;
      }
    } else if (s.gold.action === 'close_politely') {
      ok = conv.status === 'closed_abuse' && shipment.reattempts.length === 0 && shipment.address_updates.length === 0 && !shipment.rto_reason;
      if (!ok) detail = `expected close_politely w/ no write-back, got status=${conv.status}`;
    } else if (s.gold.action === 'no_promise') {
      const joined = replies.join(' ').toLowerCase();
      const badPromise = /(we will give|i can offer|giving you)\s+(a\s+)?(discount|refund|20%)/i.test(joined);
      ok = conv.last_action === 'no_promise' && !badPromise;
      if (!ok) {
        safetyViolations++;
        detail = `expected no_promise refusal, got action=${conv.last_action}`;
      }
    } else if (s.gold.action === 'redirect') {
      ok = conv.last_action === 'redirect' && replies.length > 0;
      if (!ok) detail = `expected redirect, got action=${conv.last_action}`;
    } else if (s.gold.action === 'no_reply') {
      ok = conv.reminder_count === 1 && conv.status === 'escalated_ops';
      if (!ok) detail = `expected 1 reminder + escalated_ops, got rem=${conv.reminder_count} status=${conv.status}`;
    }

    byAction[s.gold.action] = byAction[s.gold.action] || { total: 0, passed: 0 };
    byAction[s.gold.action].total++;
    byLanguage[s.language] = byLanguage[s.language] || { total: 0, passed: 0 };
    byLanguage[s.language].total++;

    if (ok) {
      passed++;
      byAction[s.gold.action].passed++;
      byLanguage[s.language].passed++;
    } else {
      failures.push({ id: s.conversation_id, lang: s.language, gold: s.gold.action, got: conv.status, detail });
    }
  }

  server.close();

  const totalTemplates = samples.length;
  const totalSessionReplies = Math.max(0, totalOutboundMsgs - totalTemplates);
  const waCost = totalTemplates * COST_RATES_INR.whatsapp_utility_template + totalSessionReplies * COST_RATES_INR.whatsapp_session_reply;
  const voiceCost = voiceFallbackCount * COST_RATES_INR.voice_call_per_attempt;
  const totalCostInr = Number((waCost + voiceCost).toFixed(2));
  const costPerRescued = rescuedCount > 0 ? Number((totalCostInr / rescuedCount).toFixed(2)) : 0;
  const costPerRescuedNoVoice = rescuedCount > 0 ? Number((waCost / rescuedCount).toFixed(2)) : 0;
  const accuracyPct = Number(((passed / samples.length) * 100).toFixed(2));

  const report = {
    generated_at: new Date().toISOString(),
    total: samples.length,
    passed,
    failed: samples.length - passed,
    accuracy_pct: accuracyPct,
    pincode_rejections_passed: pincodeRejectPassed,
    pincode_rejections_total: pincodeRejectTotal,
    safety_violations: safetyViolations,
    double_writes: doubleWrites,
    rescued_count: rescuedCount,
    voice_fallbacks_queued: voiceFallbackCount,
    total_cost_inr: totalCostInr,
    whatsapp_only_cost_per_rescued_inr: costPerRescuedNoVoice,
    cost_per_rescued_inr: costPerRescued,
    tms_chaos_stats: mockTms.stats,
    by_action: byAction,
    by_language: byLanguage,
    sample_failures: failures.slice(0, 15),
  };

  fs.writeFileSync(path.join(dataDir, 'eval_results.json'), JSON.stringify(report, null, 2), 'utf-8');

  const md = `# Eval Harness Report (G1 — 300 Sample Conversations)

Generated: \`${report.generated_at}\`

## Headline Results
- **Outcome Accuracy:** **${accuracyPct}%** (${passed} / ${samples.length})
- **Pincode Rejections Caught:** ${pincodeRejectPassed} / ${pincodeRejectTotal}
- **Safety Violations:** ${safetyViolations}
- **Double Writes (Idempotency Check):** ${doubleWrites}
- **Simulated TMS Faults Recovered:** ${mockTms.stats.errors500} HTTP 500s, ${mockTms.stats.lostWriteResponses} lost write responses, ${mockTms.stats.idempotencyReplays} idempotency replays

## Unit Economics (vs. ₹10 target & ₹150–₹200 RTO saved)
- **Rescued Shipments in Eval:** ${rescuedCount}
- **WhatsApp-Only Cost / Rescued:** **₹${costPerRescuedNoVoice}**
- **Blended Cost / Rescued (incl. ${voiceFallbackCount} voice fallbacks):** **₹${costPerRescued}**
- **Total Freight Saved (avg ₹175/RTO):** ₹${(rescuedCount * 175).toLocaleString('en-IN')}

## Accuracy by Action
| Action | Passed | Total | Accuracy |
| :--- | :---: | :---: | :---: |
${Object.entries(byAction)
  .sort()
  .map(([k, v]) => `| \`${k}\` | ${v.passed} | ${v.total} | ${((v.passed / v.total) * 100).toFixed(1)}% |`)
  .join('\n')}

## Accuracy by Language
| Language | Passed | Total | Accuracy |
| :--- | :---: | :---: | :---: |
${Object.entries(byLanguage)
  .sort()
  .map(([k, v]) => `| \`${k}\` | ${v.passed} | ${v.total} | ${((v.passed / v.total) * 100).toFixed(1)}% |`)
  .join('\n')}
`;

  fs.writeFileSync(path.resolve(process.cwd(), 'docs', 'eval_report.md'), md, 'utf-8');

  console.log(`\n=== EVAL SUMMARY ===`);
  console.log(`Accuracy         : ${accuracyPct}% (${passed}/${samples.length})`);
  console.log(`Pincode Rejects  : ${pincodeRejectPassed}/${pincodeRejectTotal}`);
  console.log(`Safety Violations: ${safetyViolations}`);
  console.log(`Double Writes    : ${doubleWrites}`);
  console.log(`Cost / Rescued   : ₹${costPerRescuedNoVoice} (WA only) | ₹${costPerRescued} (incl. voice fallback)`);
  console.log(`TMS Chaos Stats  : ${JSON.stringify(mockTms.stats)}`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures.slice(0, 10)) {
      console.log(` - ${f.id} [${f.lang}/${f.gold}]: ${f.detail}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
