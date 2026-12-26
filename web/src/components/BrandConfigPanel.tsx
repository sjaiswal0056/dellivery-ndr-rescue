import React, { useEffect, useState } from 'react';
import { Save, Check } from 'lucide-react';
import { api, BrandConfig } from '../api';

const ALL_ACTIONS: Array<'reattempt' | 'address_update' | 'prepaid' | 'rto'> = [
  'reattempt',
  'address_update',
  'prepaid',
  'rto',
];
const ALL_LANGS: Array<'en' | 'hinglish' | 'hi' | 'ta'> = ['en', 'hinglish', 'hi', 'ta'];

export default function BrandConfigPanel() {
  const [brands, setBrands] = useState<BrandConfig[]>([]);
  const [savedBrand, setSavedBrand] = useState<string | null>(null);

  useEffect(() => {
    api.brands().then((res) => setBrands(res.items));
  }, []);

  const updateField = (idx: number, patch: Partial<BrandConfig>) => {
    setBrands((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  };

  const toggleItem = <T extends string>(arr: T[], item: T): T[] =>
    arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];

  const handleSave = async (bc: BrandConfig) => {
    await api.saveBrand(bc);
    setSavedBrand(bc.brand);
    setTimeout(() => setSavedBrand(null), 1800);
  };

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Per-Brand Agent Configuration (G2)</h2>
        <p className="text-xs text-slate-500">
          Control tone, allowed TMS write actions, enabled languages, reminder caps, and voice fallback per D2C brand. Changes take effect immediately for new turns.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {brands.map((bc, idx) => (
          <div key={bc.brand} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm text-slate-900">{bc.brand}</h3>
              <button
                onClick={() => handleSave(bc)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 font-medium"
              >
                {savedBrand === bc.brand ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                {savedBrand === bc.brand ? 'Saved' : 'Save'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-500 font-medium">Tone</span>
                <select
                  value={bc.tone}
                  onChange={(e) => updateField(idx, { tone: e.target.value as BrandConfig['tone'] })}
                  className="w-full border border-slate-200 rounded px-2 py-1.5"
                >
                  <option value="friendly">Friendly</option>
                  <option value="formal">Formal</option>
                  <option value="concise">Concise</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-500 font-medium">Ops Helpline</span>
                <input
                  value={bc.ops_contact_number}
                  onChange={(e) => updateField(idx, { ops_contact_number: e.target.value })}
                  className="w-full border border-slate-200 rounded px-2 py-1.5"
                />
              </label>
            </div>

            <div className="space-y-1">
              <span className="text-slate-500 font-medium">Allowed Actions</span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ACTIONS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => updateField(idx, { allowed_actions: toggleItem(bc.allowed_actions, a) })}
                    className={`px-2 py-1 rounded border text-[11px] font-medium ${
                      bc.allowed_actions.includes(a)
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-slate-50 border-slate-200 text-slate-400'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="space-y-1">
                <span className="text-slate-500 font-medium block">Languages</span>
                <div className="flex gap-1.5">
                  {ALL_LANGS.map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => updateField(idx, { enabled_languages: toggleItem(bc.enabled_languages, l) })}
                      className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                        bc.enabled_languages.includes(l)
                          ? 'bg-sky-50 border-sky-300 text-sky-800'
                          : 'bg-slate-50 border-slate-200 text-slate-400'
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer mt-4">
                <input
                  type="checkbox"
                  checked={bc.voice_fallback_enabled}
                  onChange={(e) => updateField(idx, { voice_fallback_enabled: e.target.checked })}
                />
                Voice fallback
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
