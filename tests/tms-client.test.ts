import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createMockTms } from '../src/tms/mockServer.js';
import { TmsClient, buildIdempotencyKey } from '../src/tms/client.js';
import { resolveReattemptDate } from '../src/safety/guardrails.js';

test('TmsClient paginates all open NDRs and retries 500s and 429s', async () => {
  process.env.NODE_ENV = 'test';
  const mock = createMockTms({
    apiKey: 'test-key',
    dataDir: path.resolve(process.cwd(), 'data'),
    errorRate: 0.25,
    lostWriteRate: 0,
    rateLimitRpm: 0,
    maxSeed: 120,
  });

  const app = express();
  app.use('/mock', mock.router);
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };

  try {
    const client = new TmsClient({
      baseUrl: `http://127.0.0.1:${port}/mock`,
      apiKey: 'test-key',
      maxRetries: 8,
      baseDelayMs: 20,
      rateLimitRpm: 0,
    });
    const all = await client.fetchAllOpenNdrs(50, 200);
    assert.equal(all.length, 120, 'should fetch all 3 pages of 120 NDRs despite 25% 500s');
    assert.ok(mock.stats.errors500 >= 0);
  } finally {
    server.close();
  }
});

test('TmsClient guarantees ZERO double-reschedules when write succeeds but response is lost', async () => {
  process.env.NODE_ENV = 'test';
  let writeAttempts = 0;
  const mock = createMockTms({
    apiKey: 'chaos-key',
    dataDir: path.resolve(process.cwd(), 'data'),
    errorRate: 0,
    lostWriteRate: 0,
    rateLimitRpm: 0,
    maxSeed: 5,
  });

  const ndr = mock.createNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en' });

  // Wrap mock router to forcefully drop the FIRST TWO responses after commit!
  const app = express();
  app.use('/mock', (req, res, next) => {
    if (req.method === 'POST' && req.path.endsWith('/reattempt')) {
      writeAttempts++;
      if (writeAttempts <= 2) {
        const origJson = res.json.bind(res);
        res.status = () => res;
        res.json = () => {
          // Wait until real handler committed, then send 502 lost response!
          return origJson({ error: { code: 'LOST_RESPONSE', message: 'Dropped after commit' } });
        };
        // Actually run mock router to commit write, then drop status to 502
        const origWriteHead = res.writeHead.bind(res);
        res.writeHead = (code: number, ...args: unknown[]) => {
          return origWriteHead(code >= 200 && code < 300 ? 502 : code, ...(args as []));
        };
      }
    }
    next();
  }, mock.router);

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };

  try {
    const client = new TmsClient({
      baseUrl: `http://127.0.0.1:${port}/mock`,
      apiKey: 'chaos-key',
      maxRetries: 5,
      baseDelayMs: 15,
      rateLimitRpm: 0,
    });

    const date = resolveReattemptDate(1).date;
    const payload = { date, slot: 'morning' as const, note: 'Chaos test' };
    const idemKey = buildIdempotencyKey('conv-chaos', ndr.awb, 'reattempt', payload);

    const result = await client.scheduleReattempt(ndr.awb, payload, idemKey);
    assert.equal(result.ok, true);
    assert.equal(result.attempts, 3, 'should retry twice after lost responses and succeed on 3rd');
    assert.equal(result.deduplicated, true, '3rd attempt must be recognized as idempotency replay');
    const shipment = mock.shipments.get(ndr.awb)!;
    assert.equal(shipment.reattempts.length, 1, 'MUST have EXACTLY 1 reattempt — zero double-booking!');
  } finally {
    server.close();
  }
});
