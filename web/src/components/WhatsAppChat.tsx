import React, { useState, useRef, useEffect } from 'react';
import { Send, CheckCheck, PlusCircle, Smartphone } from 'lucide-react';
import { api, ChatMessage, STATUS_META } from '../api';

const QUICK_REPLIES = [
  'Tomorrow morning works',
  'Parso shaam mein aa jao bhaiya',
  'Yes, correct',
  'Haan sahi hai',
  'The address is wrong. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 40002',
  'Sorry, it is 400021',
  'I did not have cash. Can I pay online instead?',
  'Give me 20% discount and I will accept it',
  'STOP',
  'आज मैच कौन जीता?',
  'நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.',
];

export default function WhatsAppChat({ onDataChanged }: { onDataChanged: () => void }) {
  const [reason, setReason] = useState('CUSTOMER_NOT_REACHABLE');
  const [language, setLanguage] = useState('en');
  const [brand, setBrand] = useState('boAt');
  const [city, setCity] = useState('Mumbai');
  const [customerName, setCustomerName] = useState('Rohan Verma');

  const [convId, setConvId] = useState<string | null>(null);
  const [awb, setAwb] = useState<string>('');
  const [status, setStatus] = useState<string>('active');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const startChat = async () => {
    setBusy(true);
    try {
      const res = await api.startDemoConversation({
        reason_code: reason,
        language,
        brand,
        city,
        customer_name: customerName,
      });
      setConvId(res.conversation_id);
      setAwb(res.conversation?.awb || '');
      setStatus(res.conversation?.status || 'active');
      setMessages(res.conversation?.messages || []);
      onDataChanged();
    } finally {
      setBusy(false);
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!convId || !text) return;
    setInput('');
    setBusy(true);
    try {
      const res = await api.sendCustomerMessage(convId, text);
      if (res.conversation) {
        setMessages(res.conversation.messages);
        setStatus(res.conversation.status);
      }
      onDataChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Launcher Panel */}
      <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 space-y-4 h-fit shadow-sm">
        <div className="flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-emerald-600" />
          <h2 className="font-semibold text-slate-900">Launch Customer Simulation</h2>
        </div>
        <p className="text-xs text-slate-500">
          Creates a fresh NDR in the mock TMS sandbox and starts a live WhatsApp-style rescue chat. Switch tabs to watch the Ops Console, Timeline, and TMS write-backs update in real time.
        </p>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1 col-span-2">
            <span className="font-medium text-slate-700">NDR Failure Reason</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)} className="w-full border border-slate-200 rounded-md px-2.5 py-2">
              <option value="CUSTOMER_NOT_REACHABLE">CUSTOMER_NOT_REACHABLE</option>
              <option value="ADDRESS_ISSUE">ADDRESS_ISSUE</option>
              <option value="FUTURE_DELIVERY_REQUESTED">FUTURE_DELIVERY_REQUESTED</option>
              <option value="COD_NOT_READY">COD_NOT_READY</option>
              <option value="CUSTOMER_REFUSED">CUSTOMER_REFUSED (not ordered / refused)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Preferred Language</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value)} className="w-full border border-slate-200 rounded-md px-2.5 py-2">
              <option value="en">English</option>
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi (देवनागरी)</option>
              <option value="ta">Tamil (தமிழ்)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Brand</span>
            <select value={brand} onChange={(e) => setBrand(e.target.value)} className="w-full border border-slate-200 rounded-md px-2.5 py-2">
              {['boAt', 'Wakefit', 'Plum', 'Bewakoof', 'Snitch', 'Mamaearth', 'Sugar Cosmetics', 'Lenskart Lite', 'Bombay Shaving Co', 'The Souled Store'].map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">City</span>
            <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full border border-slate-200 rounded-md px-2.5 py-2">
              {['Mumbai', 'Bengaluru', 'Delhi', 'Pune', 'Lucknow', 'Chennai', 'Coimbatore', 'Patna', 'Jaipur', 'Hyderabad'].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Customer Name</span>
            <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full border border-slate-200 rounded-md px-2.5 py-2" />
          </label>
        </div>

        <button
          onClick={startChat}
          disabled={busy}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#075E54] text-white rounded-lg text-sm font-medium hover:bg-[#054c44] transition-colors disabled:opacity-50"
        >
          <PlusCircle className="w-4 h-4" />
          {convId ? 'Start New NDR Chat' : 'Start NDR Chat'}
        </button>

        {convId && (
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <p className="text-[11px] font-medium text-slate-500 uppercase">One-tap test scenarios:</p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REPLIES.map((qr) => (
                <button
                  key={qr}
                  onClick={() => sendMessage(qr)}
                  disabled={busy}
                  className="text-[11px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 px-2 py-1 rounded-full transition-colors text-left"
                >
                  {qr.length > 36 ? qr.slice(0, 36) + '…' : qr}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* WhatsApp Phone Frame */}
      <div className="lg:col-span-7 flex justify-center">
        <div className="w-full max-w-md h-[640px] rounded-[28px] border-[8px] border-slate-900 shadow-2xl overflow-hidden flex flex-col bg-[#EFEAE2]">
          {/* WA Top Bar */}
          <div className="bg-[#075E54] text-white px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-emerald-400 text-[#075E54] font-bold flex items-center justify-center text-sm">
                D
              </div>
              <div>
                <div className="font-semibold text-sm flex items-center gap-1.5">
                  Dellivery Support
                  <span className="w-2 h-2 rounded-full bg-[#25D366]" />
                </div>
                <div className="text-[11px] text-emerald-100 font-mono">
                  {awb ? `${awb} · ${brand}` : 'Verified Business Account'}
                </div>
              </div>
            </div>
            {convId && (
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${STATUS_META[status]?.cls || 'bg-white text-slate-800'}`}>
                {STATUS_META[status]?.label || status}
              </span>
            )}
          </div>

          {/* WA Chat Body */}
          <div className="flex-1 overflow-y-auto wa-wallpaper p-3 space-y-2">
            {messages.length === 0 ? (
              <div className="h-full flex items-center justify-center">
                <div className="bg-amber-50/95 border border-amber-200 text-amber-900 text-xs rounded-lg px-4 py-2.5 text-center shadow-sm max-w-xs">
                  Click <strong>Start NDR Chat</strong> on the left to simulate an automated WhatsApp outreach message.
                </div>
              </div>
            ) : (
              messages.map((m) => {
                const isCustomer = m.role === 'customer';
                return (
                  <div key={m.id} className={`flex ${isCustomer ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-lg px-3 py-2 text-[13px] shadow-sm whitespace-pre-line ${
                        isCustomer ? 'bg-[#DCF8C6] text-slate-900 rounded-tr-none' : 'bg-white text-slate-900 rounded-tl-none'
                      }`}
                    >
                      {m.role === 'ops' && (
                        <div className="text-[10px] font-semibold text-indigo-600 mb-0.5">Ops Specialist</div>
                      )}
                      <div className="leading-snug">{m.text}</div>
                      <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-slate-400">
                        <span>{new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {isCustomer && <CheckCheck className="w-3.5 h-3.5 text-sky-500" />}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          {/* WA Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="bg-[#F0F2F5] px-3 py-2.5 flex items-center gap-2"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={!convId || busy}
              placeholder={convId ? 'Type a message in EN, Hinglish, हिन्दी, தமிழ்...' : 'Start a chat first...'}
              className="flex-1 bg-white rounded-full px-4 py-2 text-xs focus:outline-none shadow-sm disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!convId || busy || !input.trim()}
              className="w-9 h-9 rounded-full bg-[#075E54] text-white flex items-center justify-center hover:bg-[#128C7E] disabled:opacity-40 shadow-sm"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
