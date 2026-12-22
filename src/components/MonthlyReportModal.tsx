import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import {
  BillItem,
  CurrencyCode,
  exportTransactionsCsv,
  formatMoney,
  formatShortDate,
  TransactionItem,
} from '../types';
import {
  buildMonthlyReportData,
  buildWhatsAppSummaryText,
} from '../utils/monthlyReport';

interface MonthlyReportModalProps {
  open: boolean;
  onClose: () => void;
  householdName: string;
  monthKey: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  transactions: TransactionItem[];
  bills: BillItem[];
  onNotify?: (msg: string) => void;
}

export const MonthlyReportModal: React.FC<MonthlyReportModalProps> = ({
  open,
  onClose,
  householdName,
  monthKey,
  currency,
  monthlyBudget,
  transactions,
  bills,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  const report = useMemo(
    () =>
      buildMonthlyReportData({
        householdName,
        monthKey,
        currency,
        monthlyBudget,
        transactions,
        bills,
      }),
    [householdName, monthKey, currency, monthlyBudget, transactions, bills]
  );

  const whatsAppText = useMemo(() => buildWhatsAppSummaryText(report), [report]);
  const whatsAppHref = `https://wa.me/?text=${encodeURIComponent(whatsAppText)}`;

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(whatsAppText);
      setCopied(true);
      onNotify?.('WhatsApp summary copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.('Could not copy automatically. Select the text below.');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `GharKhata — ${report.monthLabel}`,
          text: whatsAppText,
        });
      } catch {
        // user canceled share sheet
      }
    } else {
      await handleCopy();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-3 sm:p-5 backdrop-blur-[3px] print-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="monthly-report-title"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl max-h-[92vh] flex flex-col overflow-hidden fintech-card print-sheet">
        {/* Action header (hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#0B0F14]">
          <div>
            <h2
              id="monthly-report-title"
              className="text-base sm:text-lg font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]"
            >
              Monthly Family Report
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              {householdName} · {report.monthLabel} · Print as PDF or share on WhatsApp
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <a
              href={whatsAppHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#16A34A] hover:bg-[#15803D] text-white rounded-lg whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5" />
              WhatsApp
            </a>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] rounded-lg whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Text'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report"
              className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] hover:bg-[#E4EBE7]/50 dark:hover:bg-[#18202C]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable printable report body */}
        <div className="overflow-y-auto p-6 sm:p-8 space-y-6 printable-report">
          {/* Statement heading */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E4EBE7] dark:border-[#232D3B] pb-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#5EEAD4]">
                GharKhata Monthly Statement
              </p>
              <h3 className="text-2xl font-bold font-display text-[#0F172A] dark:text-[#F1F5F9] mt-1">
                {householdName}
              </h3>
              <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                Period: {report.monthLabel} · {report.transactionCount} entries
              </p>
            </div>
            <div className="text-left sm:text-right text-xs text-[#64748B] dark:text-[#94A3B8]">
              <p>Generated {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
              {report.monthlyBudget > 0 && (
                <p className="mt-1 font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
                  Budget Cap: {formatMoney(report.monthlyBudget, currency)}
                </p>
              )}
            </div>
          </div>

          {/* Core summary metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">Total Spent</p>
              <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9] mt-1">
                {formatMoney(report.totalExpense, currency)}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">Total Income</p>
              <p className="text-lg font-bold font-mono tabular-nums text-[#16A34A] dark:text-[#4ADE80] mt-1">
                {formatMoney(report.totalIncome, currency)}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">Net Savings</p>
              <p
                className={`text-lg font-bold font-mono tabular-nums mt-1 ${
                  report.netBalance < 0
                    ? 'text-[#DC2626] dark:text-[#F87171]'
                    : 'text-[#0F766E] dark:text-[#5EEAD4]'
                }`}
              >
                {formatMoney(report.netBalance, currency)}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">Savings Rate</p>
              <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9] mt-1">
                {report.totalIncome > 0 ? `${report.savingsRate}%` : '—'}
              </p>
            </div>
          </div>

          {/* Categories + Family member breakdown */}
          <div className="grid sm:grid-cols-2 gap-6">
            <div>
              <h4 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] mb-3">
                Spending by Category
              </h4>
              {report.categories.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">No expenses logged this month.</p>
              ) : (
                <div className="border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                  {report.categories.slice(0, 8).map((cat) => (
                    <div key={cat.category} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[#0F172A] dark:text-[#F1F5F9] truncate">{cat.category}</p>
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {cat.count} {cat.count === 1 ? 'entry' : 'entries'} · {cat.pct}%
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {formatMoney(cat.amount, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] mb-3">
                Family Member Summary
              </h4>
              {report.members.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">No member entries yet.</p>
              ) : (
                <div className="border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                  {report.members.map((m) => (
                    <div key={m.memberName} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[#0F172A] dark:text-[#F1F5F9] truncate">{m.memberName}</p>
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {m.count} {m.count === 1 ? 'entry' : 'entries'}
                          {m.income > 0 ? ` · In ${formatMoney(m.income, currency)}` : ''}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {formatMoney(m.spent, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Upcoming Bills */}
          {report.upcomingBills.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] mb-3">
                Upcoming Bills
              </h4>
              <div className="border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                {report.upcomingBills.map((b) => (
                  <div key={b.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                      {b.title} <span className="text-[#64748B] font-normal">· Due {formatShortDate(b.dueDate)}</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                      {b.amount > 0 ? formatMoney(b.amount, currency) : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Ledger Entries */}
          {report.entries.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] mb-3">
                Monthly Ledger Entries ({report.entries.length})
              </h4>
              <div className="border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAF8] dark:bg-[#0B0F14] text-[#64748B] dark:text-[#94A3B8]">
                    <tr>
                      <th className="py-2 px-3 font-medium">Date</th>
                      <th className="py-2 px-3 font-medium">Category</th>
                      <th className="py-2 px-3 font-medium">Note</th>
                      <th className="py-2 px-3 font-medium">Member</th>
                      <th className="py-2 px-3 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                    {report.entries.slice(0, 60).map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2 px-3 whitespace-nowrap text-[#64748B] dark:text-[#94A3B8]">
                          {formatShortDate(tx.date)}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {tx.category}
                        </td>
                        <td className="py-2 px-3 text-[#475569] dark:text-[#CBD5E1] max-w-[200px] truncate">
                          {tx.note || '—'}
                        </td>
                        <td className="py-2 px-3 text-[#64748B] dark:text-[#94A3B8] whitespace-nowrap">
                          {tx.memberName}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            tx.type === 'income'
                              ? 'text-[#16A34A] dark:text-[#4ADE80]'
                              : 'text-[#0F172A] dark:text-[#F1F5F9]'
                          }`}
                        >
                          {tx.type === 'income' ? '+' : '-'}
                          {formatMoney(tx.amount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {report.entries.length > 60 && (
                  <p className="px-3 py-2 text-[11px] text-[#64748B] dark:text-[#94A3B8] bg-[#F8FAF8] dark:bg-[#0B0F14]">
                    Showing first 60 of {report.entries.length} entries. Export CSV for the full ledger.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* WhatsApp ready text preview (hidden on print) */}
          <div className="no-print pt-4 border-t border-[#E4EBE7] dark:border-[#232D3B] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                WhatsApp Share Message Preview
              </h4>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleNativeShare}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
                >
                  <Share2 className="w-3 h-3" />
                  Share sheet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportTransactionsCsv(report.entries, `${householdName}-${monthKey}`);
                    onNotify?.('Monthly CSV exported');
                  }}
                  disabled={report.entries.length === 0}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-[#475569] dark:text-[#CBD5E1] hover:underline disabled:opacity-50"
                >
                  <Download className="w-3 h-3" />
                  Download CSV
                </button>
              </div>
            </div>
            <pre className="p-3.5 text-xs leading-relaxed font-mono whitespace-pre-wrap rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#CBD5E1]">
              {whatsAppText}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
