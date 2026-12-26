import React, { useEffect, useState } from 'react';
import { TrendingUp, IndianRupee, Clock, ShieldCheck, CheckCircle2, AlertCircle } from 'lucide-react';
import { api, MetricsSummary, REASON_LABELS, LANG_LABELS } from '../api';

export default function MetricsDashboard({ refreshTick }: { refreshTick: number }) {
  const [m, setM] = useState<MetricsSummary | null>(null);
  const [evalRep, setEvalRep] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    api.metrics().then(setM).catch(() => null);
    api.evalReport().then(setEvalRep).catch(() => null);
  }, [refreshTick]);

  if (!m) {
    return <div className="p-8 text-sm text-slate-500">Loading metrics...</div>;
  }

  const cards = [
    {
      label: 'Contacted',
      value: m.contacted,
      sub: `${m.total_conversations} total NDR threads`,
      icon: <CheckCircle2 className="w-4 h-4 text-sky-600" />,
    },
    {
      label: 'Rescued %',
      value: `${m.rescued_pct}%`,
      sub: `${m.rescued} rescued · ${m.rto_confirmed} RTO`,
      icon: <TrendingUp className="w-4 h-4 text-emerald-600" />,
    },
    {
      label: 'Median Time to Resolve',
      value: `${m.median_time_to_resolve_sec}s`,
      sub: 'Target: < 2 hours',
      icon: <Clock className="w-4 h-4 text-indigo-600" />,
    },
    {
      label: '₹ / Rescued Shipment',
      value: `₹${m.cost_per_rescued_inr}`,
      sub: `Target: < ₹${m.target_cost_per_rescued_inr} · Saves ₹175 avg RTO`,
      icon: <IndianRupee className="w-4 h-4 text-amber-600" />,
    },
    {
      label: 'Net Freight Saved',
      value: `₹${m.net_roi_inr.toLocaleString('en-IN')}`,
      sub: `₹${m.total_rto_savings_inr.toLocaleString('en-IN')} saved - ₹${m.total_cost_inr} cost`,
      icon: <TrendingUp className="w-4 h-4 text-emerald-600" />,
    },
    {
      label: 'TMS Reliability',
      value: `${m.writes_succeeded + m.writes_deduplicated}`,
      sub: `${m.writes_deduplicated} deduped · ${m.writes_failed} failed`,
      icon: <ShieldCheck className="w-4 h-4 text-slate-600" />,
    },
  ];

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-6">
      {/* KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {cards.map((c) => (
          <div key={c.label} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500">{c.label}</span>
              {c.icon}
            </div>
            <div className="text-2xl font-bold text-slate-900 tracking-tight">{c.value}</div>
            <div className="text-[10px] text-slate-400">{c.sub}</div>
          </div>
        ))}
      </div>

      {/* Breakdowns */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">Outcomes by Failure Reason</h3>
          {Object.keys(m.by_reason).length === 0 ? (
            <p className="text-xs text-slate-400">No data yet. Seed demo conversations or run chats.</p>
          ) : (
            <div className="space-y-2.5">
              {Object.entries(m.by_reason).map(([reason, st]) => {
                const pct = st.total ? Math.round((st.rescued / st.total) * 100) : 0;
                return (
                  <div key={reason} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700">{REASON_LABELS[reason] || reason}</span>
                      <span className="text-slate-500">{st.rescued}/{st.total} rescued ({pct}%) · {st.rto} RTO</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">Outcomes by Language</h3>
          {Object.keys(m.by_language).length === 0 ? (
            <p className="text-xs text-slate-400">No data yet.</p>
          ) : (
            <div className="space-y-2.5">
              {Object.entries(m.by_language).map(([lang, st]) => {
                const pct = st.total ? Math.round((st.rescued / st.total) * 100) : 0;
                return (
                  <div key={lang} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700">{LANG_LABELS[lang] || lang}</span>
                      <span className="text-slate-500">{st.rescued}/{st.total} rescued ({pct}%) · {st.opted_out} STOP</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-sky-500 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mock TMS Chaos Stats */}
      {m.mock_tms_stats && (
        <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">Chaos Mock TMS Telemetry</div>
            <p className="text-xs text-slate-300">Live proof of retry, rate-limiting & idempotent write recovery under faults.</p>
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            <div><span className="text-slate-400">Requests</span> <strong className="ml-1">{m.mock_tms_stats.requests}</strong></div>
            <div><span className="text-slate-400">500 Outages</span> <strong className="ml-1 text-amber-400">{m.mock_tms_stats.errors500}</strong></div>
            <div><span className="text-slate-400">Lost Writes</span> <strong className="ml-1 text-rose-400">{m.mock_tms_stats.lostWriteResponses}</strong></div>
            <div><span className="text-slate-400">Idempotency Replays</span> <strong className="ml-1 text-emerald-400">{m.mock_tms_stats.idempotencyReplays}</strong></div>
            <div><span className="text-slate-400">429s</span> <strong className="ml-1">{m.mock_tms_stats.errors429}</strong></div>
          </div>
        </div>
      )}

      {/* G1 300-conversation Eval Report */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">G1 Eval Harness — 300 Sample Conversations</h3>
          {evalRep?.available ? (
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
              Outcome Accuracy: {String(evalRep.accuracy_pct)}%
            </span>
          ) : (
            <span className="text-xs text-slate-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" /> Run <code className="bg-slate-100 px-1 rounded">npm run eval</code>
            </span>
          )}
        </div>
        {Boolean(evalRep?.available) && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-100">
              <div className="text-slate-500">Passed / Total</div>
              <div className="text-lg font-bold text-slate-900">{String(evalRep!.passed)} / {String(evalRep!.total)}</div>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-100">
              <div className="text-slate-500">Pincode Rejections Caught</div>
              <div className="text-lg font-bold text-emerald-700">{String(evalRep!.pincode_rejections_passed)} / {String(evalRep!.pincode_rejections_total)}</div>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-100">
              <div className="text-slate-500">Safety Violations</div>
              <div className="text-lg font-bold text-emerald-700">{String(evalRep!.safety_violations)}</div>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-100">
              <div className="text-slate-500">Est. ₹ / Rescued</div>
              <div className="text-lg font-bold text-slate-900">₹{String(evalRep!.cost_per_rescued_inr)}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
