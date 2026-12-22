import React, { useMemo, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import {
  BillItem,
  CURRENCY_META,
  CurrencyCode,
  EXPENSE_CATEGORIES,
  formatMoney,
  formatShortDate,
  getTodayStr,
} from '../types';

interface BillsWarrantiesViewProps {
  currency: CurrencyCode;
  bills: BillItem[];
  onAddBill: (input: Omit<BillItem, 'id'>) => Promise<void>;
  onPayAndLog: (bill: BillItem) => Promise<void>;
  onToggleStatus: (billId: string, nextStatus: 'upcoming' | 'paid') => Promise<void>;
  onDelete: (billId: string) => Promise<void>;
}

export const BillsWarrantiesView: React.FC<BillsWarrantiesViewProps> = ({
  currency,
  bills,
  onAddBill,
  onPayAndLog,
  onToggleStatus,
  onDelete,
}) => {
  const [tab, setTab] = useState<'bill' | 'warranty'>('bill');
  const [showNew, setShowNew] = useState(false);

  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills & Utilities');
  const [dueDate, setDueDate] = useState(getTodayStr());
  const [cycle, setCycle] = useState<'monthly' | 'quarterly' | 'yearly' | 'once'>('monthly');
  const [vendor, setVendor] = useState('');
  const [saving, setSaving] = useState(false);

  const visible = useMemo(() => bills.filter((b) => b.kind === tab), [bills, tab]);

  const daysUntil = (dateStr: string) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(`${dateStr}T00:00:00`);
    return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await onAddBill({
        title: title.trim(),
        kind: tab,
        category,
        amount: Math.max(0, Number(amount || 0)),
        dueDate,
        cycle: tab === 'warranty' ? 'once' : cycle,
        status: 'upcoming',
        vendor: vendor.trim(),
      });
      setTitle('');
      setAmount('');
      setVendor('');
      setShowNew(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Bills & Warranties
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Track recurring household bills and appliance warranty expiry dates
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-0.5 p-1 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('bill')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'bill'
                  ? 'bg-[#0F766E] text-white dark:bg-[#14B8A6] dark:text-[#042F2E]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
              }`}
            >
              Recurring Bills
            </button>
            <button
              type="button"
              onClick={() => setTab('warranty')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'warranty'
                  ? 'bg-[#0F766E] text-white dark:bg-[#14B8A6] dark:text-[#042F2E]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
              }`}
            >
              Warranty Vault
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add {tab === 'bill' ? 'Bill' : 'Warranty'}
          </button>
        </div>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 grid sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end"
        >
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              {tab === 'bill' ? 'Bill Title' : 'Appliance / Product Name'}
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tab === 'bill' ? 'e.g. Broadband Wi-Fi' : 'e.g. LG Washing Machine'}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              {tab === 'bill' ? `Amount (${CURRENCY_META[currency].symbol.trim()})` : `Value (${CURRENCY_META[currency].symbol.trim()})`}
            </label>
            <input
              type="number"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="999"
              className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              {tab === 'bill' ? 'Due Date' : 'Expiry Date'}
            </label>
            <input
              type="date"
              required
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              {tab === 'bill' ? 'Vendor / Provider' : 'Brand / Store'}
            </label>
            <input
              type="text"
              maxLength={60}
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              placeholder={tab === 'bill' ? 'e.g. Airtel Fiber' : 'e.g. Croma'}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          {tab === 'bill' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Cycle</label>
                <select
                  value={cycle}
                  onChange={(e) => setCycle(e.target.value as 'monthly' | 'quarterly' | 'yearly' | 'once')}
                  className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly</option>
                  <option value="once">One-time</option>
                </select>
              </div>
            </>
          )}
          <div className="sm:col-span-2 lg:col-span-5 flex justify-end gap-3">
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
              {saving ? 'Saving...' : 'Save Item'}
            </button>
          </div>
        </form>
      )}

      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card overflow-hidden">
        {visible.length === 0 ? (
          <div className="p-12 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
            {tab === 'bill'
              ? 'No recurring bills saved yet. Add rent, electricity, Wi-Fi, or EMI reminders.'
              : 'No warranties saved yet. Record appliance purchase values and expiry dates.'}
          </div>
        ) : (
          <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
            {visible.map((b) => {
              const diff = daysUntil(b.dueDate);
              const dueText =
                b.status === 'paid'
                  ? 'Paid'
                  : diff < 0
                  ? `${Math.abs(diff)}d overdue`
                  : diff === 0
                  ? tab === 'bill'
                    ? 'Due today'
                    : 'Expires today'
                  : `${diff}d left`;
              const dueColor =
                b.status === 'paid'
                  ? 'text-[#16A34A] dark:text-[#4ADE80]'
                  : diff < 0
                  ? 'text-[#DC2626] dark:text-[#F87171]'
                  : diff <= 7
                  ? 'text-[#D97706] dark:text-[#FBBF24]'
                  : 'text-[#64748B] dark:text-[#94A3B8]';

              return (
                <div key={b.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">{b.title}</p>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                      {b.vendor ? `${b.vendor} · ` : ''}
                      {tab === 'bill' ? `Due ${formatShortDate(b.dueDate)} · ${b.cycle}` : `Expires ${formatShortDate(b.dueDate)}`}
                      {' · '}
                      <span className={`font-medium ${dueColor}`}>{dueText}</span>
                      {tab === 'bill' && b.lastPaidMonth ? (
                        <span className="text-[#16A34A] dark:text-[#4ADE80]"> · Last paid {b.lastPaidMonth}</span>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-sm font-mono tabular-nums font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                      {b.amount > 0 ? formatMoney(b.amount, currency) : '—'}
                    </span>
                    {tab === 'bill' &&
                      (b.status === 'paid' ? (
                        <button
                          type="button"
                          onClick={() => onToggleStatus(b.id, 'upcoming')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#16A34A] dark:text-[#4ADE80] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg hover:bg-[#F1F5F3] dark:hover:bg-[#18202C]"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Paid
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPayAndLog(b)}
                          title={b.cycle === 'once' ? 'Log expense and mark bill paid' : `Log expense and advance due date to next ${b.cycle} cycle`}
                          className="px-3 py-1.5 text-xs font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap"
                        >
                          Pay & Log
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={() => onDelete(b.id)}
                      aria-label={`Delete ${b.title}`}
                      className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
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
