import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  CURRENCY_META,
  CurrencyCode,
  formatMoney,
  formatShortDate,
  GOAL_IMAGES,
  GoalTheme,
  SavingsGoal,
} from '../types';
import { resolveGoalImage } from '../utils/goalImage';

interface GoalsViewProps {
  currency: CurrencyCode;
  goals: SavingsGoal[];
  onAddGoal: (input: { name: string; targetAmount: number; savedAmount: number; targetDate: string; theme: GoalTheme }) => Promise<void>;
  onContribute: (goal: SavingsGoal, addAmount: number, logAsExpense: boolean) => Promise<void>;
  onDeleteGoal: (goalId: string) => Promise<void>;
}

const THEME_LABELS: Record<GoalTheme, string> = {
  travel: 'Family Travel',
  home: 'Home & Interior',
  emergency: 'Emergency Reserve',
  education: 'Education',
  festival: 'Festival & Gifts',
};

const GoalCardImage: React.FC<{ name: string; theme: GoalTheme; className?: string }> = ({
  name,
  theme,
  className = 'aspect-[4/3] w-full bg-[#E8ECEF] dark:bg-[#18202C] overflow-hidden',
}) => {
  const fallback = GOAL_IMAGES[theme] || GOAL_IMAGES.travel;
  const [src, setSrc] = useState<string>(fallback);

  useEffect(() => {
    let active = true;
    setSrc(fallback);
    const trimmed = name.trim();
    if (!trimmed) return;
    const timer = window.setTimeout(() => {
      resolveGoalImage(trimmed, theme).then((resolved) => {
        if (active && resolved) {
          setSrc(resolved);
        }
      });
    }, trimmed.length > 0 ? 120 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [name, theme, fallback]);

  return (
    <div className={className}>
      <img
        src={src}
        alt={name || THEME_LABELS[theme]}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => {
          if (src !== fallback) {
            setSrc(fallback);
          }
        }}
        className="w-full h-full object-cover transition-opacity duration-300"
      />
    </div>
  );
};

export const GoalsView: React.FC<GoalsViewProps> = ({
  currency,
  goals,
  onAddGoal,
  onContribute,
  onDeleteGoal,
}) => {
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [savedAmount, setSavedAmount] = useState('0');
  const [targetDate, setTargetDate] = useState(`${new Date().getFullYear() + 1}-06-30`);
  const [theme, setTheme] = useState<GoalTheme>('travel');
  const [saving, setSaving] = useState(false);

  const [contribGoal, setContribGoal] = useState<SavingsGoal | null>(null);
  const [contribAmt, setContribAmt] = useState('');
  const [logExpense, setLogExpense] = useState(false);

  const totalSaved = goals.reduce((s, g) => s + g.savedAmount, 0);
  const totalTarget = goals.reduce((s, g) => s + g.targetAmount, 0);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const tgt = Number(targetAmount);
    const svd = Number(savedAmount || 0);
    if (!name.trim() || !Number.isFinite(tgt) || tgt <= 0) return;
    setSaving(true);
    try {
      await onAddGoal({
        name: name.trim(),
        targetAmount: tgt,
        savedAmount: Math.max(0, svd),
        targetDate,
        theme,
      });
      setName('');
      setTargetAmount('');
      setSavedAmount('0');
      setShowNew(false);
    } finally {
      setSaving(false);
    }
  };

  const handleContribute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoal) return;
    const amt = Number(contribAmt);
    if (!Number.isFinite(amt) || amt <= 0) return;
    setSaving(true);
    try {
      await onContribute(contribGoal, amt, logExpense);
      setContribGoal(null);
      setContribAmt('');
      setLogExpense(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Savings Goals
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            {formatMoney(totalSaved, currency)} saved across {goals.length} family targets
            {totalTarget > 0 ? ` (${Math.round((totalSaved / totalTarget) * 100)}%)` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          New Goal
        </button>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 grid sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end"
        >
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Goal Name</label>
            <input
              type="text"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Goa Family Trip"
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              Target ({CURRENCY_META[currency].symbol.trim()})
            </label>
            <input
              type="number"
              min="1"
              required
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              placeholder="50000"
              className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Category Theme</label>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as GoalTheme)}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              {(Object.keys(THEME_LABELS) as GoalTheme[]).map((k) => (
                <option key={k} value={k}>
                  {THEME_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Target Date</label>
            <input
              type="date"
              required
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex items-center gap-3">
              <GoalCardImage
                name={name}
                theme={theme}
                className="w-16 h-12 rounded-lg bg-[#E8ECEF] dark:bg-[#18202C] overflow-hidden shrink-0 border border-[#E4EBE7] dark:border-[#232D3B]"
              />
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {name.trim()
                  ? `Photo matches "${name.trim()}"`
                  : 'Enter a place or item (e.g. Goa, Dubai, Car) for a matching photo.'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="px-4 py-2 text-sm font-medium text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg disabled:opacity-60"
              >
                {saving ? 'Creating...' : 'Create Goal'}
              </button>
            </div>
          </div>
        </form>
      )}

      {goals.length === 0 ? (
        <div className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-12 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
          No savings goals yet. Start a shared piggy bank for a vacation, emergency fund, or home renovation.
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {goals.map((g) => {
            const pct = Math.min(100, Math.round((g.savedAmount / Math.max(g.targetAmount, 1)) * 100));
            const complete = g.savedAmount >= g.targetAmount;
            return (
              <article
                key={g.id}
                className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card overflow-hidden flex flex-col"
              >
                <GoalCardImage name={g.name} theme={g.theme} />

                <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {THEME_LABELS[g.theme]} · Target {formatShortDate(g.targetDate)}
                    </p>
                    <h2 className="mt-1 text-lg font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                      {g.name}
                    </h2>
                    <div className="mt-4 h-2 w-full bg-[#E4EBE7] dark:bg-[#232D3B] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0F766E] dark:bg-[#14B8A6] rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between text-xs font-mono tabular-nums">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {formatMoney(g.savedAmount, currency)}
                      </span>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">
                        of {formatMoney(g.targetAmount, currency)} · {complete ? 'Goal reached' : `${pct}%`}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E4EBE7] dark:border-[#232D3B]">
                    <button
                      type="button"
                      onClick={() => {
                        setContribGoal(g);
                        setContribAmt('');
                      }}
                      className="text-sm font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline whitespace-nowrap"
                    >
                      + Add Money
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteGoal(g.id)}
                      aria-label={`Delete ${g.name}`}
                      className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Contribution Modal */}
      {contribGoal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleContribute}
            className="w-full max-w-md bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-4"
          >
            <h3 className="text-lg font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Add to {contribGoal.name}
            </h3>
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Contribution Amount ({CURRENCY_META[currency].symbol.trim()})
              </label>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={contribAmt}
                onChange={(e) => setContribAmt(e.target.value)}
                placeholder="5000"
                className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
            <label className="flex items-center gap-2.5 text-sm text-[#475569] dark:text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={logExpense}
                onChange={(e) => setLogExpense(e.target.checked)}
                className="rounded border-[#CBD5E1]"
              />
              Also record this transfer in the monthly ledger
            </label>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setContribGoal(null)}
                className="px-4 py-2 text-sm font-medium text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Add Funds'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
