import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  Car,
  ChevronLeft,
  ChevronRight,
  FileText,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Milk,
  Pencil,
  Plus,
  Repeat,
  ShoppingBag,
  ShoppingBasket,
  Sparkles,
  Trash2,
  TrendingUp,
  Users,
  Utensils,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  AppView,
  BillItem,
  BudgetItem,
  CATEGORY_COLORS,
  CurrencyCode,
  formatMoney,
  formatMonthLabel,
  formatRelativeDateLabel,
  formatShortDate,
  getTodayStr,
  GOAL_IMAGES,
  SavingsGoal,
  shiftMonthKey,
  TransactionItem,
} from '../types';
import { BudgetAssistantCard } from './BudgetAssistantCard';

interface OverviewViewProps {
  monthKey: string;
  onChangeMonth: (next: string) => void;
  currency: CurrencyCode;
  monthlyBudget: number;
  transactions: TransactionItem[];
  budgets: BudgetItem[];
  goals: SavingsGoal[];
  bills: BillItem[];
  onNavigate: (view: AppView) => void;
  onAddEntry: () => void;
  onEditTx: (tx: TransactionItem) => void;
  onDeleteTx: (txId: string) => Promise<void>;
  onSeedDemo: () => Promise<void>;
  onClearDemo: () => Promise<void>;
  onOpenReport?: () => void;
  seeding: boolean;
}

function getCategoryIcon(category: string, type: 'expense' | 'income') {
  if (type === 'income') return TrendingUp;
  switch (category) {
    case 'Milk & Dairy':
      return Milk;
    case 'Groceries':
    case 'Vegetables & Milk':
      return ShoppingBasket;
    case 'Bills':
    case 'Utilities':
    case 'Bills & Utilities':
      return Zap;
    case 'Rent':
    case 'Rent & Maintenance':
    case 'Household':
      return Home;
    case 'Domestic Help':
      return Users;
    case 'Transport':
    case 'Transport & Fuel':
    case 'Travel & Outing':
      return Car;
    case 'Dining':
    case 'Dining Out':
      return Utensils;
    case 'Medical':
    case 'Health & Medical':
      return HeartPulse;
    case 'Subscriptions':
      return Repeat;
    case 'Education':
      return GraduationCap;
    case 'Shopping':
      return ShoppingBag;
    case 'Festivals & Gifts':
      return Gift;
    default:
      return Wallet;
  }
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  monthKey,
  onChangeMonth,
  currency,
  monthlyBudget,
  transactions,
  budgets,
  goals,
  bills,
  onNavigate,
  onAddEntry,
  onEditTx,
  onDeleteTx,
  onSeedDemo,
  onClearDemo,
  onOpenReport,
  seeding,
}) => {
  const hasSampleData = useMemo(
    () => transactions.some((t) => t.id.startsWith('gk-')),
    [transactions]
  );
  const monthTx = useMemo(
    () => transactions.filter((t) => t.monthKey === monthKey),
    [transactions, monthKey]
  );

  const todayStr = getTodayStr();

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    let todaySpend = 0;
    const byCat: Record<string, number> = {};
    monthTx.forEach((t) => {
      if (t.type === 'income') {
        income += t.amount;
      } else {
        expense += t.amount;
        if (t.date === todayStr) todaySpend += t.amount;
        byCat[t.category] = (byCat[t.category] || 0) + t.amount;
      }
    });
    const balance = income - expense;
    const savingsRate = income > 0 ? Math.round(((income - expense) / income) * 100) : 0;
    const catList = Object.entries(byCat)
      .map(([name, value]) => ({
        name,
        value,
        pct: expense > 0 ? Math.round((value / expense) * 100) : 0,
        color: CATEGORY_COLORS[name] || '#64748B',
        limit: budgets.find((b) => b.category === name)?.limit || 0,
      }))
      .sort((a, b) => b.value - a.value);
    const topCategory = catList[0] || null;
    return { income, expense, todaySpend, balance, savingsRate, catList, topCategory };
  }, [monthTx, budgets, todayStr]);

  const sixMonthData = useMemo(() => {
    return [-5, -4, -3, -2, -1, 0].map((offset) => {
      const mk = shiftMonthKey(monthKey, offset);
      const [y, m] = mk.split('-').map(Number);
      const label = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
      let income = 0;
      let expense = 0;
      transactions.forEach((t) => {
        if (t.monthKey === mk) {
          if (t.type === 'income') income += t.amount;
          else expense += t.amount;
        }
      });
      return { month: label, income, expense };
    });
  }, [transactions, monthKey]);

  const upcomingBills = useMemo(
    () => bills.filter((b) => b.kind === 'bill' && b.status === 'upcoming').slice(0, 4),
    [bills]
  );

  // Budget hero calculations (turns amber at 75%+, red at 95%+)
  const effectiveBudget = monthlyBudget > 0 ? monthlyBudget : totals.income > 0 ? totals.income : 0;
  const remainingBudget = effectiveBudget - totals.expense;
  const rawPct = effectiveBudget > 0 ? Math.round((totals.expense / effectiveBudget) * 100) : 0;
  const clampedPct = Math.min(100, Math.max(0, rawPct));

  const barState =
    rawPct >= 95
      ? {
          label: rawPct > 100 ? 'Budget exceeded' : 'Critical limit',
          bar: 'bg-[#DC2626] dark:bg-[#EF4444]',
          text: 'text-[#DC2626] dark:text-[#F87171]',
          badgeBg: 'bg-[#FEF2F2] dark:bg-[#DC2626]/15',
        }
      : rawPct >= 75
      ? {
          label: 'Budget warning',
          bar: 'bg-[#D97706] dark:bg-[#F59E0B]',
          text: 'text-[#B45309] dark:text-[#FBBF24]',
          badgeBg: 'bg-[#FFFBEB] dark:bg-[#D97706]/15',
        }
      : {
          label: 'Healthy pace',
          bar: 'bg-[#0F766E] dark:bg-[#14B8A6]',
          text: 'text-[#0F766E] dark:text-[#5EEAD4]',
          badgeBg: 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15',
        };

  const hasExpenses = monthTx.some((t) => t.type === 'expense');

  return (
    <div className="space-y-6 md:space-y-8">
      {/* Header row with Month Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Household Overview
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            {formatMonthLabel(monthKey)} · {monthTx.length} entries synced
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] rounded-2xl fintech-card transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
              PDF & WhatsApp
            </button>
          )}
          <div className="inline-flex items-center gap-1 p-1 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card">
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(monthKey, -1))}
              aria-label="Previous month"
              className="p-2 rounded-xl text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap">
              {formatMonthLabel(monthKey)}
            </span>
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(monthKey, 1))}
              aria-label="Next month"
              className="p-2 rounded-xl text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Subtle Sample Ledger Notice when gk-* demo entries are loaded */}
      {hasSampleData && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#FFFBEB] dark:bg-[#D97706]/10 border border-[#FDE68A] dark:border-[#D97706]/30 text-xs text-[#92400E] dark:text-[#FCD34D]">
          <span>Sample family ledger for preview. Clear or replace with your own entries.</span>
          <button
            type="button"
            disabled={seeding}
            onClick={onClearDemo}
            className="font-semibold underline underline-offset-2 hover:opacity-80 whitespace-nowrap disabled:opacity-50"
          >
            {seeding ? 'Clearing...' : 'Clear Sample Data'}
          </button>
        </div>
      )}

      {/* Portfolio-grade Fintech Hero Summary Card */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 md:p-8 fintech-card space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-end">
          <div className="md:col-span-6 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                Total Spent This Month
              </p>
              {effectiveBudget > 0 && (
                <span className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-full ${barState.badgeBg} ${barState.text}`}>
                  {barState.label} · {rawPct}%
                </span>
              )}
            </div>
            <p className="text-3xl md:text-4xl font-bold font-mono tabular-nums tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
              {formatMoney(totals.expense, currency)}
            </p>
          </div>

          <div className="md:col-span-6 md:text-right space-y-1">
            <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              Remaining Budget
            </p>
            <p
              className={`text-2xl md:text-3xl font-semibold font-mono tabular-nums ${
                remainingBudget < 0
                  ? 'text-[#DC2626] dark:text-[#F87171]'
                  : 'text-[#0F766E] dark:text-[#5EEAD4]'
              }`}
            >
              {effectiveBudget > 0 ? formatMoney(remainingBudget, currency) : 'Set cap'}
            </p>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] font-mono tabular-nums">
              {monthlyBudget > 0
                ? `of ${formatMoney(monthlyBudget, currency)} monthly cap`
                : totals.income > 0
                ? `based on ${formatMoney(totals.income, currency)} income`
                : 'No monthly cap configured yet'}
            </p>
          </div>
        </div>

        {/* Smooth Animated Progress Bar (Emerald -> Amber 75%+ -> Red 95%+) */}
        <div className="space-y-2">
          <div className="h-3 w-full bg-[#EDF2EF] dark:bg-[#1E2733] rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-700 ease-out ${barState.bar}`}
              style={{ width: `${effectiveBudget > 0 ? clampedPct : 0}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
            <span>0%</span>
            <span>75% Warning</span>
            <span>95% Critical</span>
          </div>
        </div>

        {/* Quick-Stat Pills: Top Category, Today's Spend, Savings Rate */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#E4EBE7] dark:border-[#232D3B]">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F8FAF8] dark:bg-[#18202C] border border-[#E4EBE7] dark:border-[#232D3B] text-xs">
            <span className="text-[#64748B] dark:text-[#94A3B8]">Top Category</span>
            <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              {totals.topCategory ? `${totals.topCategory.name} (${totals.topCategory.pct}%)` : '—'}
            </span>
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F8FAF8] dark:bg-[#18202C] border border-[#E4EBE7] dark:border-[#232D3B] text-xs">
            <span className="text-[#64748B] dark:text-[#94A3B8]">Today&apos;s Spend</span>
            <span className="font-semibold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
              {formatMoney(totals.todaySpend, currency)}
            </span>
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#E6F4F2] dark:bg-[#14B8A6]/15 border border-[#0F766E]/15 dark:border-[#14B8A6]/25 text-xs">
            <span className="text-[#0F766E] dark:text-[#5EEAD4]">Savings Rate</span>
            <span className="font-semibold font-mono tabular-nums text-[#0F766E] dark:text-[#5EEAD4]">
              {totals.income > 0 ? `${totals.savingsRate}%` : '—'}
            </span>
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F8FAF8] dark:bg-[#18202C] border border-[#E4EBE7] dark:border-[#232D3B] text-xs ml-auto">
            <span className="text-[#64748B] dark:text-[#94A3B8]">Income</span>
            <span className="font-semibold font-mono tabular-nums text-[#16A34A] dark:text-[#4ADE80]">
              {formatMoney(totals.income, currency)}
            </span>
          </div>
        </div>
      </section>

      {/* Portfolio Empty State with Load Demo Data CTA */}
      {!hasExpenses && transactions.length === 0 && (
        <section className="bg-white dark:bg-[#121821] border border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-2xl p-8 md:p-10 text-center space-y-4 fintech-card">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[#E6F4F2] dark:bg-[#14B8A6]/15 flex items-center justify-center text-[#0F766E] dark:text-[#5EEAD4]">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="max-w-md mx-auto">
            <h2 className="text-lg font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Start tracking your family expenses
            </h2>
            <p className="text-sm text-[#475569] dark:text-[#CBD5E1] mt-1">
              Add your first ₹ entry in one tap, or load realistic Indian household demo data (Milk, Electricity, Metro, Groceries, Rent) to explore instantly.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="px-5 py-2.5 text-sm font-semibold rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#18202C] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {seeding ? 'Loading Demo...' : 'Load Demo Data'}
            </button>
            <button
              type="button"
              onClick={onAddEntry}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add First Expense
            </button>
          </div>
        </section>
      )}

      {/* GharKhata AI Monthly Budget Assistant */}
      <BudgetAssistantCard
        monthKey={monthKey}
        currency={currency}
        monthlyBudget={monthlyBudget}
        totalIncome={totals.income}
        expenses={monthTx.filter((t) => t.type === 'expense')}
      />

      {/* Visual Insights Row: Category Breakdown Donut + Horizontal Bars AND 6-Month Cashflow */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Category Breakdown
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Exact share & amount for {formatMonthLabel(monthKey)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('budgets')}
              className="text-xs font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline whitespace-nowrap"
            >
              Edit limits
            </button>
          </div>

          {totals.catList.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-10 gap-3">
              <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
                No expense categories to chart yet.
              </p>
              <button
                type="button"
                onClick={onAddEntry}
                className="text-xs font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
              >
                + Log an expense
              </button>
            </div>
          ) : (
            <div className="grid sm:grid-cols-12 gap-6 items-center flex-1">
              <div className="sm:col-span-5 h-[190px] w-full relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={totals.catList.slice(0, 6)}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={56}
                      outerRadius={80}
                      paddingAngle={3}
                      cornerRadius={4}
                    >
                      {totals.catList.slice(0, 6).map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown) => formatMoney(Number(val), currency)}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: 'none',
                        borderRadius: '10px',
                        color: '#F8FAFC',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">Spent</span>
                  <span className="text-sm font-bold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
                    {formatMoney(totals.expense, currency, true)}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-7 space-y-3.5">
                {totals.catList.slice(0, 5).map((cat) => (
                  <div key={cat.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="flex items-center gap-2 font-medium text-[#0F172A] dark:text-[#F1F5F9] truncate">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                        <span className="truncate">{cat.name}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap">
                        <strong className="text-[#0F172A] dark:text-[#F1F5F9]">
                          {formatMoney(cat.value, currency)}
                        </strong>{' '}
                        · {cat.pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-[#EDF2EF] dark:bg-[#1E2733] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(cat.pct, 2)}%`, backgroundColor: cat.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                6-Month Cashflow
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Monthly income vs household spending
              </p>
            </div>
            <div className="flex items-center gap-3.5 text-xs text-[#475569] dark:text-[#CBD5E1]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0F766E] dark:bg-[#14B8A6]" />
                Income
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#CBD5E1] dark:bg-[#475569]" />
                Expense
              </span>
            </div>
          </div>
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sixMonthData} margin={{ top: 8, right: 4, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(100,116,139,0.14)" vertical={false} />
                <XAxis
                  dataKey="month"
                  tick={{ fill: '#64748B', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => formatMoney(Number(v), currency, true)}
                />
                <Tooltip
                  formatter={(value: unknown) => formatMoney(Number(value), currency)}
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    border: 'none',
                    borderRadius: '10px',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="income" name="Income" fill="#0F766E" radius={[6, 6, 0, 0]} maxBarSize={26} />
                <Bar dataKey="expense" name="Expense" fill="#CBD5E1" radius={[6, 6, 0, 0]} maxBarSize={26} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Bottom Row: Recent Transactions with Category Icons, Today/Yesterday Labels & Quick Edit/Delete */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl overflow-hidden fintech-card">
          <div className="px-6 py-4 flex items-center justify-between border-b border-[#E4EBE7] dark:border-[#232D3B]">
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Recent Transactions
            </h2>
            <div className="flex items-center gap-4">
              {transactions.length === 0 && (
                <button
                  type="button"
                  onClick={onSeedDemo}
                  disabled={seeding}
                  className="text-xs font-medium text-[#D97706] dark:text-[#FBBF24] hover:underline whitespace-nowrap disabled:opacity-60"
                >
                  Load Demo Data
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('transactions')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline whitespace-nowrap"
              >
                View ledger
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {monthTx.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
                No entries recorded for {formatMonthLabel(monthKey)}.
              </p>
              <button
                type="button"
                onClick={onAddEntry}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[#0F766E] hover:bg-[#0D645E] text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Expense
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
              {monthTx.slice(0, 7).map((t) => {
                const Icon = getCategoryIcon(t.category, t.type);
                const iconColor = t.type === 'income' ? '#0F766E' : CATEGORY_COLORS[t.category] || '#64748B';
                return (
                  <div
                    key={t.id}
                    className="px-5 md:px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8FAF8] dark:hover:bg-[#18202C]/60 transition-colors"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${iconColor}18`, color: iconColor }}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] truncate">
                          {t.note || t.category}
                        </p>
                        <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5 truncate">
                          {formatRelativeDateLabel(t.date)} · {t.category} · {t.paymentMode}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-sm font-mono tabular-nums font-semibold whitespace-nowrap ${
                          t.type === 'income'
                            ? 'text-[#0F766E] dark:text-[#5EEAD4]'
                            : 'text-[#0F172A] dark:text-[#F1F5F9]'
                        }`}
                      >
                        {t.type === 'income' ? '+' : '-'}
                        {formatMoney(t.amount, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onEditTx(t)}
                        aria-label={`Edit ${t.note || t.category}`}
                        className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#0F766E] dark:hover:text-[#5EEAD4] hover:bg-[#E6F4F2] dark:hover:bg-[#14B8A6]/15 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTx(t.id)}
                        aria-label={`Delete ${t.note || t.category}`}
                        className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#DC2626]/15 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          {/* Savings Goals Spotlight */}
          <div className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl overflow-hidden fintech-card">
            <div className="px-6 py-4 flex items-center justify-between border-b border-[#E4EBE7] dark:border-[#232D3B]">
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Savings Goals
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-xs font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline whitespace-nowrap"
              >
                Open goals
              </button>
            </div>
            {goals.length === 0 ? (
              <div className="p-6 text-sm text-[#64748B] dark:text-[#94A3B8]">
                Create a family piggy bank target for trips, emergencies, or home upgrades.
              </div>
            ) : (
              <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                {goals.slice(0, 2).map((g) => {
                  const pct = Math.min(100, Math.round((g.savedAmount / Math.max(g.targetAmount, 1)) * 100));
                  const img = GOAL_IMAGES[g.theme];
                  return (
                    <div key={g.id} className="p-5 flex items-center gap-4">
                      {img ? (
                        <img
                          src={img}
                          alt={g.name}
                          referrerPolicy="no-referrer"
                          className="w-16 h-12 rounded-xl object-cover shrink-0 border border-[#E4EBE7] dark:border-[#232D3B]"
                        />
                      ) : (
                        <div className="w-16 h-12 rounded-xl shrink-0 bg-[#E6F4F2] dark:bg-[#14B8A6]/15 flex items-center justify-center text-xs font-semibold text-[#0F766E] dark:text-[#5EEAD4]">
                          {pct}%
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] truncate">
                            {g.name}
                          </p>
                          <span className="text-xs font-mono tabular-nums text-[#0F766E] dark:text-[#5EEAD4] shrink-0">
                            {pct}%
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full bg-[#EDF2EF] dark:bg-[#1E2733] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0F766E] dark:bg-[#14B8A6] rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-xs font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                          {formatMoney(g.savedAmount, currency)} of {formatMoney(g.targetAmount, currency)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Upcoming Bills */}
          <div className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl overflow-hidden fintech-card">
            <div className="px-6 py-4 flex items-center justify-between border-b border-[#E4EBE7] dark:border-[#232D3B]">
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Upcoming Bills
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('bills')}
                className="text-xs font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline whitespace-nowrap"
              >
                Manage
              </button>
            </div>
            {upcomingBills.length === 0 ? (
              <div className="p-6 text-sm text-[#64748B] dark:text-[#94A3B8]">
                All household bills are settled.
              </div>
            ) : (
              <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                {upcomingBills.map((b) => (
                  <div key={b.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9] truncate">{b.title}</p>
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                        Due {formatShortDate(b.dueDate)} · {b.cycle}
                      </p>
                    </div>
                    <span className="text-sm font-mono tabular-nums font-semibold text-[#0F172A] dark:text-[#F1F5F9] shrink-0">
                      {formatMoney(b.amount, currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
