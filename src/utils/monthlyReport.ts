import {
  BillItem,
  CurrencyCode,
  formatMoney,
  formatMonthLabel,
  TransactionItem,
} from '../types';

export interface MonthlyCategorySummary {
  category: string;
  amount: number;
  pct: number;
  count: number;
}

export interface MonthlyMemberSummary {
  memberName: string;
  spent: number;
  income: number;
  count: number;
}

export interface MonthlyReportData {
  householdName: string;
  monthKey: string;
  monthLabel: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  totalIncome: number;
  totalExpense: number;
  netBalance: number;
  remainingBudget: number;
  savingsRate: number;
  transactionCount: number;
  categories: MonthlyCategorySummary[];
  members: MonthlyMemberSummary[];
  upcomingBills: BillItem[];
  entries: TransactionItem[];
}

export function buildMonthlyReportData(params: {
  householdName: string;
  monthKey: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  transactions: TransactionItem[];
  bills: BillItem[];
}): MonthlyReportData {
  const { householdName, monthKey, currency, monthlyBudget, transactions, bills } = params;
  const entries = transactions
    .filter((t) => t.monthKey === monthKey && t.visibility !== 'private')
    .sort((a, b) => b.date.localeCompare(a.date));

  let totalIncome = 0;
  let totalExpense = 0;
  const catMap = new Map<string, { amount: number; count: number }>();
  const memberMap = new Map<string, { spent: number; income: number; count: number }>();

  for (const tx of entries) {
    const memberKey = tx.memberName?.trim() || 'Family Member';
    const existingMember = memberMap.get(memberKey) || { spent: 0, income: 0, count: 0 };
    existingMember.count += 1;

    if (tx.type === 'income') {
      totalIncome += tx.amount;
      existingMember.income += tx.amount;
    } else {
      totalExpense += tx.amount;
      existingMember.spent += tx.amount;
      const existingCat = catMap.get(tx.category) || { amount: 0, count: 0 };
      existingCat.amount += tx.amount;
      existingCat.count += 1;
      catMap.set(tx.category, existingCat);
    }
    memberMap.set(memberKey, existingMember);
  }

  const effectiveBudget = monthlyBudget > 0 ? monthlyBudget : totalIncome;
  const remainingBudget = effectiveBudget - totalExpense;
  const netBalance = totalIncome - totalExpense;
  const savingsRate = totalIncome > 0 ? Math.round(((totalIncome - totalExpense) / totalIncome) * 100) : 0;

  const categories: MonthlyCategorySummary[] = Array.from(catMap.entries())
    .map(([category, stats]) => ({
      category,
      amount: stats.amount,
      count: stats.count,
      pct: totalExpense > 0 ? Math.round((stats.amount / totalExpense) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const members: MonthlyMemberSummary[] = Array.from(memberMap.entries())
    .map(([memberName, stats]) => ({
      memberName,
      spent: stats.spent,
      income: stats.income,
      count: stats.count,
    }))
    .sort((a, b) => b.spent - a.spent);

  const upcomingBills = bills
    .filter((b) => b.kind === 'bill' && b.status === 'upcoming')
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 6);

  return {
    householdName,
    monthKey,
    monthLabel: formatMonthLabel(monthKey),
    currency,
    monthlyBudget,
    totalIncome,
    totalExpense,
    netBalance,
    remainingBudget,
    savingsRate,
    transactionCount: entries.length,
    categories,
    members,
    upcomingBills,
    entries,
  };
}

export function buildWhatsAppSummaryText(report: MonthlyReportData): string {
  const lines: string[] = [
    `*GharKhata — ${report.householdName}*`,
    `Monthly Summary: ${report.monthLabel}`,
    `------------------------`,
    `Total Spent: ${formatMoney(report.totalExpense, report.currency)}`,
    `Total Income: ${formatMoney(report.totalIncome, report.currency)}`,
    `Net Savings: ${formatMoney(report.netBalance, report.currency)}${report.totalIncome > 0 ? ` (${report.savingsRate}%)` : ''}`,
  ];

  if (report.monthlyBudget > 0) {
    lines.push(
      `Monthly Budget: ${formatMoney(report.monthlyBudget, report.currency)} (${
        report.remainingBudget >= 0
          ? `${formatMoney(report.remainingBudget, report.currency)} left`
          : `${formatMoney(Math.abs(report.remainingBudget), report.currency)} over`
      })`
    );
  }

  if (report.categories.length > 0) {
    lines.push('');
    lines.push('*Top Spending Categories:*');
    report.categories.slice(0, 5).forEach((cat, idx) => {
      lines.push(`${idx + 1}. ${cat.category}: ${formatMoney(cat.amount, report.currency)} (${cat.pct}%)`);
    });
  }

  if (report.members.length > 0) {
    lines.push('');
    lines.push('*Family Member Spend:*');
    report.members.slice(0, 5).forEach((m) => {
      lines.push(`- ${m.memberName}: ${formatMoney(m.spent, report.currency)}`);
    });
  }

  if (report.upcomingBills.length > 0) {
    lines.push('');
    lines.push('*Upcoming Bills:*');
    report.upcomingBills.slice(0, 4).forEach((b) => {
      lines.push(`- ${b.title}: ${formatMoney(b.amount, report.currency)} (Due ${b.dueDate})`);
    });
  }

  lines.push('');
  lines.push(`Entries synced: ${report.transactionCount} · Shared via GharKhata`);
  return lines.join('\n');
}
