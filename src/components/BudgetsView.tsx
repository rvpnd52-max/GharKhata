import React, { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  BudgetItem,
  CURRENCY_META,
  CurrencyCode,
  EXPENSE_CATEGORIES,
  formatMoney,
  formatMonthLabel,
  getDaysInMonth,
  TransactionItem,
} from '../types';

interface BudgetsViewProps {
  monthKey: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  budgets: BudgetItem[];
  transactions: TransactionItem[];
  onSaveOverallBudget: (amount: number) => Promise<void>;
  onUpsertCategoryBudget: (category: string, limit: number) => Promise<void>;
  onDeleteBudget: (budgetId: string) => Promise<void>;
}

export const BudgetsView: React.FC<BudgetsViewProps> = ({
  monthKey,
  currency,
  monthlyBudget,
  budgets,
  transactions,
  onSaveOverallBudget,
  onUpsertCategoryBudget,
  onDeleteBudget,
}) => {
  const [overallInput, setOverallInput] = useState(String(monthlyBudget || ''));
  const [savingOverall, setSavingOverall] = useState(false);

  useEffect(() => {
    setOverallInput(String(monthlyBudget || ''));
  }, [monthlyBudget]);

  const [newCategory, setNewCategory] = useState('Groceries');
  const [customCategory, setCustomCategory] = useState('');
  const [newLimit, setNewLimit] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  const spentByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    transactions.forEach((t) => {
      if (t.monthKey === monthKey && t.type === 'expense') {
        map[t.category] = (map[t.category] || 0) + t.amount;
      }
    });
    return map;
  }, [transactions, monthKey]);

  const totalSpent = useMemo(
    () => Object.values(spentByCategory).reduce((a, b) => a + b, 0),
    [spentByCategory]
  );

  const overallPct = monthlyBudget > 0 ? Math.min(100, Math.round((totalSpent / monthlyBudget) * 100)) : 0;
  const remaining = monthlyBudget - totalSpent;
  const daysTotal = getDaysInMonth(monthKey);
  const todayDay = Math.min(new Date().getDate(), daysTotal);
  const daysLeft = Math.max(1, daysTotal - todayDay + 1);
  const safePerDay = remaining > 0 ? remaining / daysLeft : 0;

  const handleOverallSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(overallInput);
    if (!Number.isFinite(val) || val < 0) return;
    setSavingOverall(true);
    try {
      await onSaveOverallBudget(val);
    } finally {
      setSavingOverall(false);
    }
  };

  const handleCategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cat = (newCategory === '__custom__' ? customCategory : newCategory).trim();
    const val = Number(newLimit);
    if (!cat || !Number.isFinite(val) || val <= 0) return;
    setSavingCat(true);
    try {
      await onUpsertCategoryBudget(cat, val);
      setNewLimit('');
      setCustomCategory('');
    } finally {
      setSavingCat(false);
    }
  };

  const statusMeta = (spent: number, limit: number) => {
    if (limit <= 0) return { label: 'No limit', cls: 'text-[#64748B]', bar: 'bg-[#64748B]' };
    const ratio = spent / limit;
    if (ratio >= 0.95) return { label: ratio > 1 ? 'Over budget' : 'Critical limit', cls: 'text-[#DC2626] dark:text-[#F87171]', bar: 'bg-[#DC2626]' };
    if (ratio >= 0.75) return { label: 'Near limit', cls: 'text-[#D97706] dark:text-[#FBBF24]', bar: 'bg-[#D97706]' };
    return { label: 'On track', cls: 'text-[#0F766E] dark:text-[#5EEAD4]', bar: 'bg-[#0F766E] dark:bg-[#14B8A6]' };
  };

  const overallStatus = statusMeta(totalSpent, monthlyBudget);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
          Monthly Budgets
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
          {formatMonthLabel(monthKey)} · Track overall household cap and category limits
        </p>
      </div>

      {/* Overall household budget */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 grid lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Overall Household Cap
            </h2>
            <span className={`text-xs font-medium ${overallStatus.cls}`}>
              {overallStatus.label}
            </span>
          </div>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
            {formatMoney(totalSpent, currency)}
            <span className="text-sm font-normal text-[#64748B] dark:text-[#94A3B8]">
              {' '}of {monthlyBudget > 0 ? formatMoney(monthlyBudget, currency) : 'unset'}
            </span>
          </p>
          <div className="h-2 w-full bg-[#E4EBE7] dark:bg-[#232D3B] rounded-full overflow-hidden">
            <div className={`h-full rounded-full ${overallStatus.bar}`} style={{ width: `${overallPct}%` }} />
          </div>
          {monthlyBudget > 0 && (
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] font-mono tabular-nums">
              {remaining >= 0
                ? `${formatMoney(remaining, currency)} remaining · ~${formatMoney(safePerDay, currency)}/day safe spend`
                : `Exceeded by ${formatMoney(Math.abs(remaining), currency)}`}
            </p>
          )}
        </div>

        <form onSubmit={handleOverallSubmit} className="lg:col-span-5 flex flex-col sm:flex-row gap-2.5 lg:justify-end">
          <input
            type="number"
            min="0"
            step="100"
            value={overallInput}
            onChange={(e) => setOverallInput(e.target.value)}
            placeholder={`Monthly cap (${CURRENCY_META[currency].symbol.trim()})`}
            className="flex-1 sm:max-w-[200px] px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
          />
          <button
            type="submit"
            disabled={savingOverall}
            className="px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {savingOverall ? 'Saving...' : 'Update Cap'}
          </button>
        </form>
      </section>

      {/* Add/update category budget form */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6">
        <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9] mb-4">
          Set Category Budget
        </h2>
        <form onSubmit={handleCategorySubmit} className="grid sm:grid-cols-12 gap-3 items-end">
          <div className={newCategory === '__custom__' ? 'sm:col-span-4' : 'sm:col-span-6'}>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              Category
            </label>
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="__custom__">+ Custom Category</option>
            </select>
          </div>
          {newCategory === '__custom__' && (
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Custom Name
              </label>
              <input
                type="text"
                maxLength={40}
                required
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="e.g. Pet Care"
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
          )}
          <div className={newCategory === '__custom__' ? 'sm:col-span-3' : 'sm:col-span-4'}>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              Monthly Limit ({CURRENCY_META[currency].symbol.trim()})
            </label>
            <input
              type="number"
              min="1"
              required
              value={newLimit}
              onChange={(e) => setNewLimit(e.target.value)}
              placeholder="10000"
              className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={savingCat}
              className="w-full px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {savingCat ? 'Saving...' : 'Save Limit'}
            </button>
          </div>
        </form>
      </section>

      {/* Active Category Budgets list */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E4EBE7] dark:border-[#232D3B]">
          <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
            Category Limits ({budgets.length})
          </h2>
        </div>
        {budgets.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
            No category limits added yet. Use the form above to cap groceries, bills, or dining out.
          </div>
        ) : (
          <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
            {budgets.map((b) => {
              const spent = spentByCategory[b.category] || 0;
              const pct = b.limit > 0 ? Math.min(100, Math.round((spent / b.limit) * 100)) : 0;
              const st = statusMeta(spent, b.limit);
              return (
                <div key={b.id} className="p-6 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-baseline gap-3 min-w-0">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9] truncate">{b.category}</span>
                      <span className={`text-xs font-medium whitespace-nowrap ${st.cls}`}>
                        {st.label} · {b.limit > 0 ? `${Math.round((spent / b.limit) * 100)}%` : '0%'}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
                        {formatMoney(spent, currency)} / {formatMoney(b.limit, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteBudget(b.id)}
                        aria-label={`Remove ${b.category} budget`}
                        className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-[#E4EBE7] dark:bg-[#232D3B] rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${st.bar}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
