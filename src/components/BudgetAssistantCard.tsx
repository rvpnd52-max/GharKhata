import React, { useMemo, useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { CurrencyCode, formatMonthLabel, TransactionItem } from '../types';
import { getAuthHeaders } from '../firebase';
import { apiUrl } from '../utils/api';

interface BudgetAssistantCardProps {
  monthKey: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  totalIncome: number;
  expenses: TransactionItem[];
}

export const BudgetAssistantCard: React.FC<BudgetAssistantCardProps> = ({
  monthKey,
  currency,
  monthlyBudget,
  totalIncome,
  expenses,
}) => {
  const [style, setStyle] = useState<'english' | 'hinglish'>('hinglish');
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [over30, setOver30] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const bulletLines = useMemo(() => {
    if (!analysis) return [];
    return analysis
      .split(/\n+/)
      .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 4);
  }, [analysis]);

  const handleAnalyze = async (overrideStyle?: 'english' | 'hinglish') => {
    const activeStyle = overrideStyle || style;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(apiUrl('/api/ai/analyze'), {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          monthLabel: formatMonthLabel(monthKey),
          currency,
          monthlyBudget,
          totalIncome,
          style: activeStyle,
          expenses: expenses.map((e) => ({
            category: e.category,
            amount: e.amount,
            note: e.note,
            date: e.date,
          })),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Could not analyze expenses right now.');
      }
      setAnalysis(String(data.analysis || ''));
      setOver30(Array.isArray(data.over30Categories) ? data.over30Categories : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach GharKhata AI.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#E6F4F2] dark:bg-[#14B8A6]/15 flex items-center justify-center text-[#0F766E] dark:text-[#5EEAD4] shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              GharKhata AI
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Practical monthly review · 30% category alerts · Indian household tips
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#F1F5F3] dark:bg-[#18202C] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setStyle('hinglish');
                if (analysis) void handleAnalyze('hinglish');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                style === 'hinglish'
                  ? 'bg-white dark:bg-[#121821] text-[#0F172A] dark:text-[#F1F5F9] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
              }`}
            >
              Hinglish
            </button>
            <button
              type="button"
              onClick={() => {
                setStyle('english');
                if (analysis) void handleAnalyze('english');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                style === 'english'
                  ? 'bg-white dark:bg-[#121821] text-[#0F172A] dark:text-[#F1F5F9] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
              }`}
            >
              English
            </button>
          </div>

          <button
            type="button"
            disabled={loading || expenses.length === 0}
            onClick={() => void handleAnalyze()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {loading ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Analyzing...
              </>
            ) : analysis ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Review
              </>
            ) : (
              'Analyze Month'
            )}
          </button>
        </div>
      </div>

      {error && (
        <p className="text-xs text-[#DC2626] dark:text-[#F87171] bg-[#FEF2F2] dark:bg-[#DC2626]/15 px-4 py-2.5 rounded-xl">
          {error}
        </p>
      )}

      {!analysis && !loading && !error && (
        <p className="text-sm text-[#475569] dark:text-[#CBD5E1] bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl px-4 py-3">
          {expenses.length === 0
            ? 'Add at least one expense (or load demo data) to get a quick monthly budget check.'
            : `Click "Analyze Month" to check your top category, any 30%+ budget warnings, and one practical money-saving tip for ${formatMonthLabel(monthKey)}.`}
        </p>
      )}

      {loading && !analysis && (
        <div className="space-y-2.5 py-2">
          <div className="h-3.5 w-3/4 rounded bg-[#E4EBE7] dark:bg-[#1E2733] animate-pulse" />
          <div className="h-3.5 w-5/6 rounded bg-[#E4EBE7] dark:bg-[#1E2733] animate-pulse" />
          <div className="h-3.5 w-2/3 rounded bg-[#E4EBE7] dark:bg-[#1E2733] animate-pulse" />
        </div>
      )}

      {bulletLines.length > 0 && (
        <div className="space-y-3 pt-1">
          {over30.length > 0 && (
            <p className="text-xs font-semibold text-[#B45309] dark:text-[#FBBF24]">
              30% budget alert: {over30.join(', ')}
            </p>
          )}
          <ul className="space-y-2 text-sm leading-relaxed text-[#0F172A] dark:text-[#E2E8F0]">
            {bulletLines.map((line, i) => (
              <li
                key={i}
                className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B]"
              >
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#0F766E] dark:bg-[#14B8A6] shrink-0" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
