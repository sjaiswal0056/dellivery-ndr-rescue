import type { AppStore } from '../store/store.js';
import type { NdrOrchestrator } from '../agent/orchestrator.js';
import { env } from '../config/env.js';
import { safeLog } from '../safety/pii.js';

/**
 * Background NDR feed poller + no-reply reminder / voice fallback sweeper.
 * Handles Karan's warning: "the webhook drops events sometimes, so poll anyway."
 */
export function startBackgroundServices(store: AppStore, orchestrator: NdrOrchestrator): {
  stop: () => void;
  pollOnce: (maxNew?: number) => Promise<{ fetched: number; started: number }>;
  sweepRemindersOnce: () => { reminded: number; escalated: number };
} {
  let stopped = false;

  async function pollOnce(maxNew = 20): Promise<{ fetched: number; started: number }> {
    try {
      const client = orchestrator.getClientForKey(
        env.useLocalMockTms ? env.mockTmsApiKey : env.tmsApiKey
      );
      const ndrs = await client.fetchAllOpenNdrs(50, maxNew * 2);
      let started = 0;
      for (const ndr of ndrs) {
        if (started >= maxNew) break;
        if (store.seenNdrIds.has(ndr.ndr_id) || store.findConversationByAwb(ndr.awb)) continue;
        await orchestrator.startConversationFromNdr({ ndr, source: 'poller' });
        started++;
      }
      safeLog('info', 'poller.completed', { data: { fetched: ndrs.length, started } });
      return { fetched: ndrs.length, started };
    } catch (err) {
      safeLog('error', 'poller.failed', {
        data: { error: err instanceof Error ? err.message : String(err) },
      });
      return { fetched: 0, started: 0 };
    }
  }

  function sweepRemindersOnce(): { reminded: number; escalated: number } {
    const now = Date.now();
    let reminded = 0;
    let escalated = 0;

    for (const conv of store.conversations.values()) {
      if (conv.opted_out || conv.human_takeover || conv.is_eval) continue;
      if (!['active', 'awaiting_confirmation', 'reminder_sent'].includes(conv.status)) continue;
      if (conv.last_customer_reply_at) continue; // Only remind silent customers

      const elapsedSec = (now - new Date(conv.last_agent_message_at).getTime()) / 1000;
      if (conv.reminder_count === 0 && elapsedSec >= env.reminderAfterSeconds) {
        const res = orchestrator.sendReminder(conv.id);
        if (res.sent) reminded++;
      } else if (conv.reminder_count >= 1 && elapsedSec >= env.voiceFallbackAfterSeconds) {
        const res = orchestrator.sendReminder(conv.id);
        if (res.escalated) escalated++;
      }
    }

    return { reminded, escalated };
  }

  let pollTimer: NodeJS.Timeout | null = null;
  let sweepTimer: NodeJS.Timeout | null = null;

  if (env.enablePoller && !stopped) {
    pollTimer = setInterval(() => {
      if (!stopped) void pollOnce(10);
    }, env.pollIntervalMs);
    if (typeof pollTimer.unref === 'function') pollTimer.unref();

    sweepTimer = setInterval(() => {
      if (!stopped) sweepRemindersOnce();
    }, 15_000);
    if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
  }

  return {
    stop: () => {
      stopped = true;
      if (pollTimer) clearInterval(pollTimer);
      if (sweepTimer) clearInterval(sweepTimer);
    },
    pollOnce,
    sweepRemindersOnce,
  };
}
