import React, { useMemo, useState } from 'react';
import { Download, FileText, Lock, Pencil, Search, Trash2 } from 'lucide-react';
import {
  CurrencyCode,
  exportTransactionsCsv,
  formatMoney,
  formatShortDate,
  HouseholdMember,
  PAYMENT_MODES,
  TransactionItem,
} from '../types';

interface TransactionsViewProps {
  transactions: TransactionItem[];
  householdName: string;
  currency: CurrencyCode;
  members: HouseholdMember[];
  onEdit: (tx: TransactionItem) => void;
  onDelete: (txId: string) => Promise<void>;
  onAddEntry: () => void;
  onOpenReport?: () => void;
}

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  householdName,
  currency,
  members,
  onEdit,
  onDelete,
  onAddEntry,
  onOpenReport,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'expense' | 'income'>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'shared' | 'private'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [modeFilter, setModeFilter] = useState('all');
  const [memberFilter, setMemberFilter] = useState('all');

  const categories = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.category))).sort(),
    [transactions]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      const vis = t.visibility === 'private' ? 'private' : 'shared';
      if (visibilityFilter !== 'all' && vis !== visibilityFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (modeFilter !== 'all' && t.paymentMode !== modeFilter) return false;
      if (memberFilter !== 'all' && t.memberId !== memberFilter) return false;
      if (q) {
        const hay = `${t.note} ${t.category} ${t.memberName} ${t.receiptRef || ''} ${t.paymentMode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, typeFilter, visibilityFilter, categoryFilter, modeFilter, memberFilter]);

  const summary = useMemo(() => {
    let inc = 0;
    let exp = 0;
    filtered.forEach((t) => {
      if (t.type === 'income') inc += t.amount;
      else exp += t.amount;
    });
    return { inc, exp, net: inc - exp };
  }, [filtered]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Family Ledger
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            {filtered.length} entries · In {formatMoney(summary.inc, currency)} · Out {formatMoney(summary.exp, currency)}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              PDF & WhatsApp
            </button>
          )}
          <button
            type="button"
            onClick={() => exportTransactionsCsv(filtered, householdName)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-4 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes, category, receipt, or member..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#F1F5F3] dark:bg-[#18202C] rounded-lg">
            {(['all', 'expense', 'income'] as const).map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setTypeFilter(val)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  typeFilter === val
                    ? 'bg-white dark:bg-[#121821] text-[#0F172A] dark:text-[#F1F5F9] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                }`}
              >
                {val}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#F1F5F3] dark:bg-[#18202C] rounded-lg">
            {(['all', 'shared', 'private'] as const).map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setVisibilityFilter(val)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  visibilityFilter === val
                    ? 'bg-[#0F172A] text-[#5EEAD4] dark:bg-[#14B8A6] dark:text-[#042F2E] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                }`}
              >
                {val}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
          >
            <option value="all">All Modes</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {members.length > 1 && (
            <select
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              <option value="all">All Members</option>
              {members.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.displayName}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Ledger table */}
      <div className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm text-[#475569] dark:text-[#CBD5E1]">
              {transactions.length === 0 ? 'No transactions recorded yet.' : 'No entries match your active filters.'}
            </p>
            {transactions.length === 0 && (
              <button
                type="button"
                onClick={onAddEntry}
                className="mt-4 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors"
              >
                Add First Entry
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#F8FAFC] dark:bg-[#18202C] border-b border-[#E4EBE7] dark:border-[#232D3B] text-left text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Entry & Details</th>
                  <th className="px-5 py-3 hidden md:table-cell">Category</th>
                  <th className="px-5 py-3 hidden sm:table-cell">Member</th>
                  <th className="px-5 py-3 text-right">Amount</th>
                  <th className="px-5 py-3 text-right w-24">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                {filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#18202C]/60 transition-colors">
                    <td className="px-5 py-3.5 text-xs font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8] whitespace-nowrap">
                      {formatShortDate(t.date)}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {t.note || t.category}
                        </p>
                        {t.visibility === 'private' && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-[#0F172A] dark:bg-[#1E293B] text-[#5EEAD4]">
                            <Lock className="w-2.5 h-2.5" />
                            Private
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                        {t.type === 'income' ? 'Income' : 'Expense'} · {t.paymentMode}
                        {t.receiptRef ? ` · Ref: ${t.receiptRef}` : ''}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-[#475569] dark:text-[#CBD5E1] hidden md:table-cell whitespace-nowrap">
                      {t.category}
                    </td>
                    <td className="px-5 py-3.5 text-[#475569] dark:text-[#CBD5E1] hidden sm:table-cell whitespace-nowrap">
                      {t.memberName}
                    </td>
                    <td
                      className={`px-5 py-3.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        t.type === 'income'
                          ? 'text-[#16A34A] dark:text-[#4ADE80]'
                          : 'text-[#0F172A] dark:text-[#F1F5F9]'
                      }`}
                    >
                      {t.type === 'income' ? '+' : '-'}
                      {formatMoney(t.amount, currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEdit(t)}
                          aria-label="Edit entry"
                          className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F766E] dark:hover:text-[#5EEAD4] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(t.id)}
                          aria-label="Delete entry"
                          className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
