import React, { useState } from 'react';
import { Check, Copy, Home, Moon, Plus, Sun, UserPlus } from 'lucide-react';
import {
  CURRENCY_META,
  CurrencyCode,
  Household,
  HouseholdMember,
  HouseholdRef,
  LanguageCode,
} from '../types';

interface FamilyViewProps {
  household: Household;
  householdRefs: HouseholdRef[];
  members: HouseholdMember[];
  currency: CurrencyCode;
  language: LanguageCode;
  darkMode: boolean;
  onSelectHousehold: (householdId: string) => Promise<void>;
  onCreateHousehold: (name: string, currency: CurrencyCode, monthlyBudget: number) => Promise<void>;
  onJoinHousehold: (inviteCode: string) => Promise<void>;
  onUpdatePrefs: (prefs: { currency?: CurrencyCode; language?: LanguageCode }) => Promise<void>;
  onToggleDark: () => void;
}

export const FamilyView: React.FC<FamilyViewProps> = ({
  household,
  householdRefs,
  members,
  currency,
  language,
  darkMode,
  onSelectHousehold,
  onCreateHousehold,
  onJoinHousehold,
  onUpdatePrefs,
  onToggleDark,
}) => {
  const [copied, setCopied] = useState(false);
  const [newHomeName, setNewHomeName] = useState('');
  const [newHomeBudget, setNewHomeBudget] = useState('50000');
  const [creating, setCreating] = useState(false);

  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinMsg, setJoinMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(household.inviteCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleCreateHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHomeName.trim()) return;
    setCreating(true);
    try {
      await onCreateHousehold(newHomeName.trim(), currency, Number(newHomeBudget || 0));
      setNewHomeName('');
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setJoining(true);
    setJoinMsg(null);
    try {
      await onJoinHousehold(joinCode.trim());
      setJoinCode('');
      setJoinMsg({ type: 'ok', text: 'Joined household successfully.' });
    } catch (err) {
      setJoinMsg({ type: 'err', text: err instanceof Error ? err.message : 'Could not join household.' });
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
          Family & Multi-Home Settings
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
          Invite family members, switch between homes, and customize currency or language
        </p>
      </div>

      {/* Invite & Members */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Share Household Invite Code
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1">
              Share this code with spouse, parents, or roommates to sync {household.name} in real time.
            </p>
          </div>
          <div className="flex items-center justify-between gap-4 p-4 bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg">
            <span className="text-2xl font-bold font-mono tracking-[0.2em] text-[#0F766E] dark:text-[#5EEAD4]">
              {household.inviteCode}
            </span>
            <button
              type="button"
              onClick={copyCode}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E]"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Code'}
            </button>
          </div>

          <div className="pt-2 border-t border-[#E4EBE7] dark:border-[#232D3B]">
            <h3 className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8] mb-3">
              Members in {household.name} ({members.length})
            </h3>
            <ul className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
              {members.map((m) => (
                <li key={m.uid} className="py-2.5 flex items-center justify-between text-sm">
                  <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">{m.displayName}</span>
                  <span className="text-xs text-[#64748B] dark:text-[#94A3B8] capitalize">{m.role}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Join via code + Create new home */}
        <div className="lg:col-span-6 space-y-6">
          <form
            onSubmit={handleJoin}
            className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4]" />
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Join a Family Household
              </h2>
            </div>
            <div className="flex gap-2.5">
              <input
                type="text"
                maxLength={12}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Enter 6-char code"
                className="flex-1 px-3.5 py-2 text-sm font-mono uppercase tracking-wider bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
              <button
                type="submit"
                disabled={joining}
                className="px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap disabled:opacity-60"
              >
                {joining ? 'Joining...' : 'Join Home'}
              </button>
            </div>
            {joinMsg && (
              <p className={`text-xs ${joinMsg.type === 'ok' ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                {joinMsg.text}
              </p>
            )}
          </form>

          <form
            onSubmit={handleCreateHome}
            className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Home className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4]" />
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Add Another Home
              </h2>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                maxLength={60}
                value={newHomeName}
                onChange={(e) => setNewHomeName(e.target.value)}
                placeholder="e.g. Parents Home"
                className="px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
              <input
                type="number"
                min="0"
                value={newHomeBudget}
                onChange={(e) => setNewHomeBudget(e.target.value)}
                placeholder="Monthly budget"
                className="px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {creating ? 'Creating...' : 'Create Home'}
            </button>
          </form>
        </div>
      </section>

      {/* Switch Homes & Preferences */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6">
          <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9] mb-4">
            Your Homes ({householdRefs.length})
          </h2>
          <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
            {householdRefs.map((ref) => {
              const active = ref.householdId === household.id;
              return (
                <button
                  key={ref.householdId}
                  type="button"
                  onClick={() => onSelectHousehold(ref.householdId)}
                  className="w-full py-3 flex items-center justify-between text-left hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors"
                >
                  <div>
                    <p className="text-sm font-semibold">{ref.name}</p>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] capitalize">{ref.role}</p>
                  </div>
                  <span className={`text-xs font-medium ${active ? 'text-[#0F766E] dark:text-[#5EEAD4]' : 'text-[#64748B]'}`}>
                    {active ? 'Active' : 'Switch'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-5">
          <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
            Display Preferences
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Currency</label>
              <select
                value={currency}
                onChange={(e) => onUpdatePrefs({ currency: e.target.value as CurrencyCode })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              >
                {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => (
                  <option key={code} value={code}>
                    {CURRENCY_META[code].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Language</label>
              <select
                value={language}
                onChange={(e) => onUpdatePrefs({ language: e.target.value as LanguageCode })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              >
                <option value="en">English</option>
                <option value="hi">Hinglish</option>
              </select>
            </div>
          </div>
          <div className="pt-2 flex items-center justify-between border-t border-[#E4EBE7] dark:border-[#232D3B]">
            <span className="text-sm text-[#475569] dark:text-[#CBD5E1]">Appearance</span>
            <button
              type="button"
              onClick={onToggleDark}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
