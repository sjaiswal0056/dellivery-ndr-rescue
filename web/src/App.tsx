import React, { useEffect, useState } from 'react';
import { BarChart3, Headphones, MessageCircle, Settings2, Sparkles, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from './api';
import OpsConsole from './components/OpsConsole';
import WhatsAppChat from './components/WhatsAppChat';
import MetricsDashboard from './components/MetricsDashboard';
import BrandConfigPanel from './components/BrandConfigPanel';

type Tab = 'ops' | 'chat' | 'metrics' | 'brands';

export default function App() {
  const [tab, setTab] = useState<Tab>('ops');
  const [health, setHealth] = useState<{ mode?: string; eval_hooks_enabled?: boolean; seeded_mock_ndrs?: number } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    api.health().then(setHealth).catch(() => null);
  }, [refreshTick]);

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      await api.seedDemo();
      setRefreshTick((t) => t + 1);
    } finally {
      setSeeding(false);
    }
  };

  const handlePoll = async () => {
    setSeeding(true);
    try {
      await api.pollTms(5);
      setRefreshTick((t) => t + 1);
    } finally {
      setSeeding(false);
    }
  };

  const navItems: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'ops', label: 'Ops Console', icon: <Headphones className="w-4 h-4" /> },
    { id: 'chat', label: 'Customer WhatsApp', icon: <MessageCircle className="w-4 h-4" /> },
    { id: 'metrics', label: 'Metrics & Eval', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'brands', label: 'Brand Config', icon: <Settings2 className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold text-sm shadow-sm">
            D
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-900 tracking-tight text-sm">Dellivery NDR Rescue</span>
              <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3 h-3" /> PII-Masked · Idempotent
              </span>
            </div>
            <p className="text-[11px] text-slate-500 hidden md:block">
              {health?.mode === 'local_mock_tms' ? `Chaos Mock TMS (${health.seeded_mock_ndrs} seeded)` : 'Live TMS Sandbox'}
              {health?.eval_hooks_enabled ? ' · Eval Hooks ON' : ''}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
                tab === item.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.icon}
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          ))}
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={handlePoll}
            disabled={seeding}
            title="Poll 5 open NDRs from TMS"
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${seeding ? 'animate-spin' : ''}`} />
            Poll TMS
          </button>
          <button
            onClick={handleSeedDemo}
            disabled={seeding}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Seed Demo</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden">
        {tab === 'ops' && <OpsConsole refreshTick={refreshTick} onDataChanged={() => setRefreshTick((t) => t + 1)} />}
        {tab === 'chat' && <WhatsAppChat onDataChanged={() => setRefreshTick((t) => t + 1)} />}
        {tab === 'metrics' && <MetricsDashboard refreshTick={refreshTick} />}
        {tab === 'brands' && <BrandConfigPanel />}
      </main>
    </div>
  );
}
