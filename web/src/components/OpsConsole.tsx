import React, { useEffect, useState } from 'react';
import {
  Search,
  UserCheck,
  Bot,
  Send,
  Bell,
  PhoneCall,
  Clock,
  CheckCircle2,
  Shield,
  AlertTriangle,
  Database,
  Eye,
  EyeOff,
  MapPin,
} from 'lucide-react';
import {
  api,
  Conversation,
  TimelineEvent,
  VoiceCallRecord,
  STATUS_META,
  REASON_LABELS,
  LANG_LABELS,
} from '../api';

export default function OpsConsole({
  refreshTick,
  onDataChanged,
}: {
  refreshTick: number;
  onDataChanged: () => void;
}) {
  const [list, setList] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    conversation: Conversation;
    timeline: TimelineEvent[];
    voice_calls: VoiceCallRecord[];
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [reasonFilter, setReasonFilter] = useState('all');
  const [langFilter, setLangFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [opsText, setOpsText] = useState('');
  const [showMasked, setShowMasked] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadList = async () => {
    const res = await api.listConversations({
      status: statusFilter,
      reason_code: reasonFilter,
      language: langFilter,
      search,
    });
    setList(res.items);
    if (!selectedId && res.items.length > 0) {
      setSelectedId(res.items[0].id);
    }
  };

  const loadDetail = async (id: string) => {
    const res = await api.getConversation(id);
    setDetail(res);
  };

  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick, statusFilter, reasonFilter, langFilter, search]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, refreshTick]);

  const handleTakeoverToggle = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await api.takeover(detail.conversation.id, !detail.conversation.human_takeover);
      await loadDetail(detail.conversation.id);
      await loadList();
      onDataChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleOpsReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !opsText.trim()) return;
    setBusy(true);
    try {
      await api.opsReply(detail.conversation.id, opsText.trim());
      setOpsText('');
      await loadDetail(detail.conversation.id);
      await loadList();
    } finally {
      setBusy(false);
    }
  };

  const handleReminder = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await api.sendReminder(detail.conversation.id);
      await loadDetail(detail.conversation.id);
      await loadList();
    } finally {
      setBusy(false);
    }
  };

  const handleVoiceFallback = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await api.triggerVoiceFallback(detail.conversation.id);
      await loadDetail(detail.conversation.id);
      await loadList();
    } finally {
      setBusy(false);
    }
  };

  const conv = detail?.conversation;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 h-[calc(100vh-3.5rem)] bg-white">
      {/* Left Queue Column */}
      <div className="lg:col-span-3 border-r border-slate-200 flex flex-col overflow-hidden">
        <div className="p-3 border-b border-slate-200 space-y-2 bg-slate-50">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search AWB, brand, city..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-[11px] bg-white border border-slate-200 rounded px-1.5 py-1"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="awaiting_confirmation">Awaiting</option>
              <option value="reminder_sent">Reminder</option>
              <option value="resolved_rescued">Rescued</option>
              <option value="resolved_rto">RTO</option>
              <option value="escalated_ops">Escalated</option>
              <option value="human_takeover">Takeover</option>
              <option value="opted_out">Opted Out</option>
              <option value="closed_abuse">Abuse</option>
            </select>
            <select
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
              className="text-[11px] bg-white border border-slate-200 rounded px-1.5 py-1"
            >
              <option value="all">All Reasons</option>
              <option value="CUSTOMER_NOT_REACHABLE">Unreachable</option>
              <option value="ADDRESS_ISSUE">Address</option>
              <option value="FUTURE_DELIVERY_REQUESTED">Future</option>
              <option value="CUSTOMER_REFUSED">Refused</option>
              <option value="COD_NOT_READY">COD</option>
            </select>
            <select
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              className="text-[11px] bg-white border border-slate-200 rounded px-1.5 py-1"
            >
              <option value="all">All Lang</option>
              <option value="en">EN</option>
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi</option>
              <option value="ta">Tamil</option>
            </select>
          </div>
          <div className="text-[11px] text-slate-500 font-medium">{list.length} conversation(s)</div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {list.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No conversations yet. Click <strong>Seed Demo</strong> or <strong>Poll TMS</strong> above to start rescuing NDRs!
            </div>
          ) : (
            list.map((c) => {
              const st = STATUS_META[c.status] || { label: c.status, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
              const active = c.id === selectedId;
              return (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full text-left p-3 hover:bg-slate-50 transition-colors ${
                    active ? 'bg-emerald-50/70 border-l-2 border-emerald-600' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-mono text-[11px] font-semibold text-slate-900 truncate">{c.awb}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium whitespace-nowrap ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-0.5">
                    <span className="font-medium truncate">{c.brand} · {c.city}</span>
                    <span className="text-[10px] px-1.5 rounded bg-slate-100 text-slate-600">{LANG_LABELS[c.language] || c.language}</span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span className="truncate">{REASON_LABELS[c.reason_code] || c.reason_code}</span>
                    <span>₹{c.cod_amount}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Center Thread Column */}
      <div className="lg:col-span-5 flex flex-col overflow-hidden border-r border-slate-200">
        {!conv ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
            Select a conversation to inspect the thread
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-slate-900">{conv.customer_name_masked}</span>
                  <span className="font-mono text-[11px] text-slate-500">{conv.awb}</span>
                  {conv.human_takeover && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-medium">AI Paused</span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  {conv.brand} · {REASON_LABELS[conv.reason_code] || conv.reason_code} · Attempt #{conv.attempt_no} · {conv.items_summary}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowMasked(!showMasked)}
                  title="Toggle PII-masked view"
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border ${
                    showMasked ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  {showMasked ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  PII Mask
                </button>
                <button
                  onClick={handleReminder}
                  disabled={busy || conv.opted_out}
                  title="Send single reminder (or escalate to ops + voice call if already reminded)"
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Bell className="w-3 h-3" />
                  {conv.reminder_count >= 1 ? 'Escalate' : 'Remind'}
                </button>
                <button
                  onClick={handleVoiceFallback}
                  disabled={busy || conv.opted_out}
                  title="Queue automated outbound AI voice call fallback"
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <PhoneCall className="w-3 h-3" />
                  Voice
                </button>
                <button
                  onClick={handleTakeoverToggle}
                  disabled={busy}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                    conv.human_takeover
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'bg-indigo-600 text-white hover:bg-indigo-700'
                  }`}
                >
                  {conv.human_takeover ? <Bot className="w-3 h-3" /> : <UserCheck className="w-3 h-3" />}
                  {conv.human_takeover ? 'Hand Back AI' : 'Take Over'}
                </button>
              </div>
            </div>

            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto wa-wallpaper p-4 space-y-2.5">
              {conv.messages.map((m) => {
                const isCustomer = m.role === 'customer';
                const isOps = m.role === 'ops';
                const display = showMasked && isCustomer && m.masked_text ? m.masked_text : m.text;
                return (
                  <div key={m.id} className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}>
                    <div
                      className={`max-w-[82%] rounded-xl px-3 py-2 text-xs shadow-sm whitespace-pre-line ${
                        isCustomer
                          ? 'bg-white text-slate-800 rounded-tl-none'
                          : isOps
                          ? 'bg-indigo-600 text-white rounded-tr-none'
                          : 'bg-[#dcf8c6] text-slate-900 rounded-tr-none'
                      }`}
                    >
                      <div className={`text-[9px] font-semibold uppercase mb-0.5 ${isOps ? 'text-indigo-200' : 'text-slate-400'}`}>
                        {isCustomer ? 'Customer' : isOps ? 'Ops Human Agent' : 'AI Rescue Agent'}
                        {m.language ? ` · ${m.language}` : ''}
                      </div>
                      <div className="leading-relaxed">{display}</div>
                      <div className={`text-[9px] text-right mt-1 ${isOps ? 'text-indigo-200' : 'text-slate-400'}`}>
                        {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Ops Reply Composer */}
            <form onSubmit={handleOpsReply} className="p-3 bg-white border-t border-slate-200 flex items-center gap-2">
              <input
                value={opsText}
                onChange={(e) => setOpsText(e.target.value)}
                disabled={conv.opted_out}
                placeholder={
                  conv.opted_out
                    ? 'Customer opted out (STOP) — messaging permanently disabled'
                    : 'Send manual reply as Ops Desk (auto-pauses AI)...'
                }
                className="flex-1 text-xs border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100"
              />
              <button
                type="submit"
                disabled={busy || !opsText.trim() || conv.opted_out}
                className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-40 flex items-center gap-1"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </>
        )}
      </div>

      {/* Right Inspector Column */}
      <div className="lg:col-span-4 overflow-y-auto p-4 bg-slate-50 space-y-4">
        {!conv ? null : (
          <>
            {/* Outcome Card */}
            <section className="bg-white rounded-lg border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Structured Outcome
                </h3>
                <span className={`text-[10px] px-2 py-0.5 rounded border font-medium ${STATUS_META[conv.status]?.cls || ''}`}>
                  {STATUS_META[conv.status]?.label || conv.status}
                </span>
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <div className="flex justify-between"><span className="text-slate-400">Payment Mode</span><span className="font-medium">{conv.payment_mode}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">COD Amount</span><span className="font-medium">₹{conv.cod_amount}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Reminders Sent</span><span className="font-medium">{conv.reminder_count} / 1 max</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Customer Phone</span><span className="font-mono text-[11px]">{conv.customer_phone || 'Redacted'}</span></div>
              </div>
              {conv.rejected_pincodes.length > 0 && (
                <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded px-2 py-1 flex items-center gap-1.5">
                  <MapPin className="w-3 h-3" />
                  Rejected pincode(s): <span className="font-mono font-semibold">{conv.rejected_pincodes.join(', ')}</span>
                </div>
              )}
              {(conv.final_outcome || conv.pending_outcome) && (
                <pre className="text-[10px] bg-slate-900 text-emerald-300 p-2 rounded overflow-x-auto">
                  {JSON.stringify(conv.final_outcome || conv.pending_outcome, null, 2)}
                </pre>
              )}
            </section>

            {/* TMS Write-backs & Idempotency */}
            <section className="bg-white rounded-lg border border-slate-200 p-3 space-y-2">
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-sky-600" />
                TMS Write-Backs ({conv.writes.length})
              </h3>
              {conv.writes.length === 0 ? (
                <p className="text-[11px] text-slate-400">No TMS writes yet.</p>
              ) : (
                <div className="space-y-2">
                  {conv.writes.map((w, i) => (
                    <div key={i} className="text-[11px] border border-slate-100 rounded p-2 bg-slate-50 space-y-0.5">
                      <div className="flex justify-between items-center">
                        <span className="font-mono font-semibold text-slate-800 truncate">{w.endpoint}</span>
                        <span className={`text-[10px] px-1.5 rounded font-medium ${
                          w.status === 'succeeded' ? 'bg-emerald-100 text-emerald-700' :
                          w.status === 'deduplicated' ? 'bg-sky-100 text-sky-700' :
                          'bg-rose-100 text-rose-700'
                        }`}>
                          {w.status} ({w.attempts}x)
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">Idem-Key: {w.idempotency_key}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Voice Fallback Calls */}
            {detail.voice_calls.length > 0 && (
              <section className="bg-white rounded-lg border border-slate-200 p-3 space-y-2">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <PhoneCall className="w-3.5 h-3.5 text-violet-600" />
                  Outbound Voice Fallback
                </h3>
                {detail.voice_calls.map((vc) => (
                  <div key={vc.id} className="text-[11px] bg-violet-50 border border-violet-200 rounded p-2 space-y-1">
                    <div className="flex justify-between font-medium text-violet-900">
                      <span>{vc.provider.toUpperCase()} · {vc.language}</span>
                      <span className="text-[10px] uppercase">{vc.status}</span>
                    </div>
                    {vc.script && <p className="text-[10px] text-violet-800 italic">"{vc.script}"</p>}
                  </div>
                ))}
              </section>
            )}

            {/* PII-Masked LLM Prompt Preview */}
            <section className="bg-white rounded-lg border border-slate-200 p-3 space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-600" />
                Latest PII-Masked Prompt / Log
              </h3>
              <div className="text-[10px] font-mono bg-slate-50 border border-slate-200 rounded p-2 text-slate-700 whitespace-pre-wrap break-all">
                {conv.last_masked_prompt || 'No customer turns yet.'}
              </div>
            </section>

            {/* Shipment Timeline */}
            <section className="bg-white rounded-lg border border-slate-200 p-3 space-y-2">
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-600" />
                Per-Shipment Timeline ({detail.timeline.length})
              </h3>
              <div className="space-y-2 relative before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                {detail.timeline.map((ev) => (
                  <div key={ev.id} className="pl-4 relative text-[11px]">
                    <span className={`w-2.5 h-2.5 rounded-full absolute left-0 top-1 border-2 border-white ${
                      ev.type.includes('blocked') || ev.type.includes('failed')
                        ? 'bg-rose-500'
                        : ev.type.includes('succeeded') || ev.type.includes('deduplicated')
                        ? 'bg-emerald-500'
                        : ev.type.includes('opt_out')
                        ? 'bg-slate-700'
                        : 'bg-sky-500'
                    }`} />
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-slate-500">{ev.type}</span>
                      <span className="text-[9px] text-slate-400">
                        {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-slate-700 leading-snug">{ev.summary}</p>
                  </div>
                ))}
              </div>
            </section>

            {conv.opted_out && (
              <div className="bg-slate-900 text-white rounded-lg p-3 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Opted out via STOP. All WhatsApp messages, reminders, and voice fallbacks are permanently blocked.</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
