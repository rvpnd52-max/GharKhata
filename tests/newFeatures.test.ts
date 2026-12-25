import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parseSmsOrUpiText } from '../src/utils/smsParser';
import { advanceBillDueDate } from '../src/utils/billSchedule';
import {
  buildMonthlyReportData,
  buildWhatsAppSummaryText,
} from '../src/utils/monthlyReport';
import { buildTransactionsCsv, type BillItem, type TransactionItem } from '../src/types';

test('parseSmsOrUpiText parses HDFC UPI debit message with ref and date', () => {
  const sms =
    'Sent Rs.480.50 from HDFC Bank A/c XX1234 to Swiggy on 18-12-26. UPI Ref 635124890123. Not you? Call 1800.';
  const res = parseSmsOrUpiText(sms);
  assert.equal(res.type, 'expense');
  assert.equal(res.amount, 480.5);
  assert.equal(res.paymentMode, 'UPI');
  assert.equal(res.category, 'Dining');
  assert.equal(res.receiptRef, '635124890123');
  assert.equal(res.date, '2026-12-18');
  assert.match(res.merchant, /Swiggy/i);
});

test('parseSmsOrUpiText parses salary credit and cashback messages as income', () => {
  const salary =
    'INR 85,000.00 credited to A/c XX4321 on 01-Dec-2026 via NEFT. Info: Salary credited. Ref No NEFT99887766.';
  const res = parseSmsOrUpiText(salary);
  assert.equal(res.type, 'income');
  assert.equal(res.amount, 85000);
  assert.equal(res.paymentMode, 'Bank');
  assert.equal(res.category, 'Salary');
  assert.equal(res.date, '2026-12-01');
  assert.equal(res.receiptRef, 'NEFT99887766');
});

test('parseSmsOrUpiText detects card spend at DMart as Groceries', () => {
  const sms =
    'Alert: ₹2,340 spent using Credit Card ending 5678 at DMart Avenue Supermarts on 15/12/2026.';
  const res = parseSmsOrUpiText(sms);
  assert.equal(res.type, 'expense');
  assert.equal(res.amount, 2340);
  assert.equal(res.paymentMode, 'Card');
  assert.equal(res.category, 'Groceries');
  assert.equal(res.date, '2026-12-15');
});

test('parseSmsOrUpiText returns null amount safely for plain text without amount', () => {
  const res = parseSmsOrUpiText('Paid milkman yesterday via phonepe');
  assert.equal(res.amount, null);
  assert.equal(res.paymentMode, 'UPI');
  assert.equal(res.type, 'expense');
});

test('advanceBillDueDate handles monthly, month-end clamping, leap year, quarterly, yearly, and once', () => {
  assert.equal(advanceBillDueDate('2026-12-10', 'monthly'), '2027-01-10');
  assert.equal(advanceBillDueDate('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(advanceBillDueDate('2028-01-31', 'monthly'), '2028-02-29');
  assert.equal(advanceBillDueDate('2026-11-15', 'quarterly'), '2027-02-15');
  assert.equal(advanceBillDueDate('2024-02-29', 'yearly'), '2025-02-28');
  assert.equal(advanceBillDueDate('2026-12-20', 'once'), '2026-12-20');
});

test('buildMonthlyReportData and buildWhatsAppSummaryText summarize totals, categories, members, and bills', () => {
  const transactions: TransactionItem[] = [
    {
      id: 't1',
      type: 'income',
      amount: 50000,
      category: 'Salary',
      note: 'Monthly salary',
      paymentMode: 'Bank',
      date: '2026-12-01',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'Rohit',
      createdBy: 'u1',
    },
    {
      id: 't2',
      type: 'expense',
      amount: 12000,
      category: 'Rent & Maintenance',
      note: 'Flat rent',
      paymentMode: 'UPI',
      date: '2026-12-03',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'Rohit',
      createdBy: 'u1',
    },
    {
      id: 't3',
      type: 'expense',
      amount: 3000,
      category: 'Groceries',
      note: 'DMart',
      paymentMode: 'UPI',
      date: '2026-12-08',
      monthKey: '2026-12',
      memberId: 'u2',
      memberName: 'Priya',
      createdBy: 'u2',
    },
    {
      id: 't4',
      type: 'expense',
      amount: 999,
      category: 'Other',
      note: 'Previous month',
      paymentMode: 'Cash',
      date: '2026-11-28',
      monthKey: '2026-11',
      memberId: 'u1',
      memberName: 'Rohit',
      createdBy: 'u1',
    },
  ];
  const bills: BillItem[] = [
    {
      id: 'b1',
      title: 'Electricity Bill',
      kind: 'bill',
      category: 'Bills & Utilities',
      amount: 1850,
      dueDate: '2026-12-25',
      cycle: 'monthly',
      status: 'upcoming',
    },
  ];

  const report = buildMonthlyReportData({
    householdName: 'Sharma Home',
    monthKey: '2026-12',
    currency: 'INR',
    monthlyBudget: 30000,
    transactions,
    bills,
  });

  assert.equal(report.totalIncome, 50000);
  assert.equal(report.totalExpense, 15000);
  assert.equal(report.netBalance, 35000);
  assert.equal(report.remainingBudget, 15000);
  assert.equal(report.savingsRate, 70);
  assert.equal(report.transactionCount, 3);
  assert.equal(report.categories[0].category, 'Rent & Maintenance');
  assert.equal(report.categories[0].pct, 80);

  const text = buildWhatsAppSummaryText(report);
  assert.match(text, /Sharma Home/);
  assert.match(text, /15,000/);
  assert.match(text, /50,000/);
  assert.match(text, /Electricity Bill/);
});

test('Monthly family report excludes private income and expense entries from totals, summaries, WhatsApp, and CSV', () => {
  const mixedTransactions: TransactionItem[] = [
    {
      id: 'shared-inc-1',
      type: 'income',
      amount: 60000,
      category: 'Salary',
      note: 'Household salary',
      paymentMode: 'Bank',
      date: '2026-12-01',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'Rohit',
      createdBy: 'u1',
      visibility: 'shared',
    },
    {
      id: 'shared-exp-1',
      type: 'expense',
      amount: 10000,
      category: 'Groceries',
      note: 'Monthly rations',
      paymentMode: 'UPI',
      date: '2026-12-05',
      monthKey: '2026-12',
      memberId: 'u2',
      memberName: 'Priya',
      createdBy: 'u2',
      visibility: 'shared',
    },
    {
      // Legacy shared doc without explicit visibility field must remain included
      id: 'legacy-exp-1',
      type: 'expense',
      amount: 5000,
      category: 'Bills & Utilities',
      note: 'Broadband plan',
      paymentMode: 'UPI',
      date: '2026-12-06',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'Rohit',
      createdBy: 'u1',
    },
    {
      id: 'private-inc-1',
      type: 'income',
      amount: 77777,
      category: 'Secret Side Income',
      note: 'PRIVATE_BONUS_TOKEN',
      paymentMode: 'Bank',
      date: '2026-12-10',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'SecretEarner',
      createdBy: 'u1',
      receiptRef: 'PRIV-REC-INC',
      visibility: 'private',
    },
    {
      id: 'private-exp-1',
      type: 'expense',
      amount: 33333,
      category: 'Private Gift Surprise',
      note: 'PRIVATE_WATCH_TOKEN',
      paymentMode: 'Card',
      date: '2026-12-12',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'SecretSpender',
      createdBy: 'u1',
      receiptRef: 'PRIV-REC-EXP',
      visibility: 'private',
    },
  ];

  const report = buildMonthlyReportData({
    householdName: 'Sharma Home',
    monthKey: '2026-12',
    currency: 'INR',
    monthlyBudget: 40000,
    transactions: mixedTransactions,
    bills: [],
  });

  // Totals & counts reflect ONLY shared + legacy entries (income 60k, expense 15k)
  assert.equal(report.transactionCount, 3);
  assert.equal(report.totalIncome, 60000);
  assert.equal(report.totalExpense, 15000);
  assert.equal(report.netBalance, 45000);
  assert.equal(report.remainingBudget, 25000);
  assert.equal(report.savingsRate, 75);

  // Printable report entries exclude private items
  assert.deepEqual(
    report.entries.map((e) => e.id).sort(),
    ['legacy-exp-1', 'shared-exp-1', 'shared-inc-1']
  );

  // Categories and member summaries exclude private items
  assert.deepEqual(
    report.categories.map((c) => c.category).sort(),
    ['Bills & Utilities', 'Groceries']
  );
  assert.deepEqual(
    report.members.map((m) => m.memberName).sort(),
    ['Priya', 'Rohit']
  );

  // WhatsApp share text contains zero private details and only shared totals
  const whatsApp = buildWhatsAppSummaryText(report);
  for (const forbidden of [
    'PRIVATE_BONUS_TOKEN',
    'PRIVATE_WATCH_TOKEN',
    'Secret Side Income',
    'Private Gift Surprise',
    'SecretEarner',
    'SecretSpender',
    '77,777',
    '33,333',
    '1,37,777',
    '48,333',
  ]) {
    assert.equal(whatsApp.includes(forbidden), false, `WhatsApp text leaked ${forbidden}`);
  }
  assert.match(whatsApp, /60,000/);
  assert.match(whatsApp, /15,000/);
  assert.match(whatsApp, /45,000/);
  assert.match(whatsApp, /Entries synced: 3/);

  // Downloadable CSV contains zero private details and includes all shared entries
  const csv = buildTransactionsCsv(report.entries);
  for (const forbidden of [
    'PRIVATE_BONUS_TOKEN',
    'PRIVATE_WATCH_TOKEN',
    'Secret Side Income',
    'Private Gift Surprise',
    'SecretEarner',
    'SecretSpender',
    'PRIV-REC-INC',
    'PRIV-REC-EXP',
    '77777',
    '33333',
  ]) {
    assert.equal(csv.includes(forbidden), false, `CSV output leaked ${forbidden}`);
  }
  assert.match(csv, /Household salary/);
  assert.match(csv, /Monthly rations/);
  assert.match(csv, /Broadband plan/);
  assert.equal(csv.trim().split('\n').length, 4); // header + 3 shared rows
});

test('App.tsx wires shared transactions (not allTransactions) into MonthlyReportModal while preserving personal views', () => {
  const appSource = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');

  const modalMatch = appSource.match(/<MonthlyReportModal[\s\S]*?\/>/);
  assert.ok(modalMatch, 'MonthlyReportModal usage should exist in src/App.tsx');
  assert.match(modalMatch[0], /transactions=\{transactions\}/);
  assert.equal(
    modalMatch[0].includes('transactions={allTransactions}'),
    false,
    'MonthlyReportModal must never receive allTransactions'
  );

  // Personal views must keep receiving allTransactions (shared + private)
  const overviewMatch = appSource.match(/<OverviewView[\s\S]*?\/>/);
  assert.ok(overviewMatch, 'OverviewView usage should exist in src/App.tsx');
  assert.match(overviewMatch[0], /transactions=\{allTransactions\}/);

  const txViewMatch = appSource.match(/<TransactionsView[\s\S]*?\/>/);
  assert.ok(txViewMatch, 'TransactionsView usage should exist in src/App.tsx');
  assert.match(txViewMatch[0], /transactions=\{allTransactions\}/);
});

