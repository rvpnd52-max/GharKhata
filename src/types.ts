export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED';
export type LanguageCode = 'en' | 'hi';
export type TransactionType = 'expense' | 'income';
export type PaymentMode = 'UPI' | 'Cash' | 'Card' | 'Bank' | 'Other';
export type GoalTheme = 'travel' | 'home' | 'emergency' | 'education' | 'festival';
export type AttendanceCode = 'P' | 'A' | 'H' | 'E';

export type SubscriptionPlan = 'trial' | 'active' | 'expired' | 'canceled';

export interface BillingState {
  plan: SubscriptionPlan;
  trialEndsAtMs: number;
  subscriptionId: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  photoURL?: string;
  currency: CurrencyCode;
  language: LanguageCode;
  activeHouseholdId?: string;
  plan: SubscriptionPlan;
  trialEndsAtMs: number;
  subscriptionId?: string;
}

export interface HouseholdRef {
  householdId: string;
  name: string;
  role: 'owner' | 'member';
}

export interface Household {
  id: string;
  name: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  ownerId: string;
  inviteCode: string;
}

export interface HouseholdMember {
  uid: string;
  displayName: string;
  role: 'owner' | 'member';
}

export interface TransactionItem {
  id: string;
  type: TransactionType;
  amount: number;
  category: string;
  note: string;
  paymentMode: PaymentMode;
  date: string;
  monthKey: string;
  memberId: string;
  memberName: string;
  receiptRef?: string;
  createdBy: string;
}

export interface BudgetItem {
  id: string;
  category: string;
  limit: number;
}

export interface SavingsGoal {
  id: string;
  name: string;
  targetAmount: number;
  savedAmount: number;
  targetDate: string;
  theme: GoalTheme;
}

export interface DomesticStaff {
  id: string;
  name: string;
  role: string;
  rateType: 'monthly' | 'daily';
  rate: number;
  contactHint?: string;
}

export interface MusterSheet {
  monthKey: string;
  days: Record<string, AttendanceCode>;
  paid: boolean;
  paidAmount: number;
}

export interface BillItem {
  id: string;
  title: string;
  kind: 'bill' | 'warranty';
  category: string;
  amount: number;
  dueDate: string;
  cycle: 'monthly' | 'quarterly' | 'yearly' | 'once';
  status: 'upcoming' | 'paid';
  vendor?: string;
  lastPaidMonth?: string;
}

export type AppView =
  | 'overview'
  | 'transactions'
  | 'budgets'
  | 'goals'
  | 'staff'
  | 'bills'
  | 'family';

export const CURRENCY_META: Record<CurrencyCode, { symbol: string; locale: string; label: string }> = {
  INR: { symbol: '₹', locale: 'en-IN', label: 'INR (₹)' },
  USD: { symbol: '$', locale: 'en-US', label: 'USD ($)' },
  EUR: { symbol: '€', locale: 'en-IE', label: 'EUR (€)' },
  GBP: { symbol: '£', locale: 'en-GB', label: 'GBP (£)' },
  AED: { symbol: 'AED ', locale: 'en-AE', label: 'AED' },
};

export const EXPENSE_CATEGORIES = [
  'Groceries',
  'Vegetables & Milk',
  'Bills & Utilities',
  'Rent & Maintenance',
  'Domestic Help',
  'Transport & Fuel',
  'Dining Out',
  'Health & Medical',
  'Education',
  'Shopping',
  'Travel & Outing',
  'Festivals & Gifts',
  'Other',
];

export const INCOME_CATEGORIES = [
  'Salary',
  'Business',
  'Rental Income',
  'Interest & Dividend',
  'Bonus',
  'Gift / Refund',
  'Other',
];

export const PAYMENT_MODES: PaymentMode[] = ['UPI', 'Cash', 'Card', 'Bank', 'Other'];

export const CATEGORY_COLORS: Record<string, string> = {
  Rent: '#334155',
  'Rent & Maintenance': '#334155',
  Groceries: '#0F766E',
  'Milk & Dairy': '#14B8A6',
  'Vegetables & Milk': '#14B8A6',
  Bills: '#D97706',
  'Bills & Utilities': '#D97706',
  Utilities: '#EA580C',
  Transport: '#0369A1',
  'Transport & Fuel': '#0369A1',
  Dining: '#BE123C',
  'Dining Out': '#BE123C',
  Medical: '#059669',
  'Health & Medical': '#059669',
  Household: '#0E7490',
  Subscriptions: '#4F46E5',
  'Domestic Help': '#B45309',
  Education: '#4F46E5',
  Shopping: '#9A3412',
  'Travel & Outing': '#0E7490',
  'Festivals & Gifts': '#CA8A04',
  Other: '#64748B',
};

export const QUICK_CATEGORY_CHIPS: { label: string; category: string }[] = [
  { label: 'Groceries', category: 'Groceries' },
  { label: 'Bills', category: 'Bills & Utilities' },
  { label: 'Rent', category: 'Rent & Maintenance' },
  { label: 'Travel', category: 'Transport & Fuel' },
  { label: 'Medical', category: 'Health & Medical' },
  { label: 'Other', category: 'Other' },
];

export const GOAL_IMAGES: Partial<Record<GoalTheme, string>> = {
  travel: '/src/assets/images/goal_family_travel_1797673827873.jpg',
  home: '/src/assets/images/goal_home_interior_1797673826995.jpg',
};

export function formatMoney(amount: number, currency: CurrencyCode, compact = false): string {
  const meta = CURRENCY_META[currency] || CURRENCY_META.INR;
  const safe = Number.isFinite(amount) ? amount : 0;
  if (compact && Math.abs(safe) >= 100000 && currency === 'INR') {
    return `${meta.symbol}${(safe / 100000).toFixed(1)}L`;
  }
  if (compact && Math.abs(safe) >= 1000) {
    return `${meta.symbol}${(safe / 1000).toFixed(1)}k`;
  }
  return new Intl.NumberFormat(meta.locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: safe % 1 === 0 ? 0 : 2,
  }).format(safe);
}

export function getTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getCurrentMonthKey(): string {
  return getTodayStr().slice(0, 7);
}

export function shiftMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
}

export function formatRelativeDateLabel(dateStr: string): string {
  const today = getTodayStr();
  if (dateStr === today) return 'Today';
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  if (dateStr === yesterday) return 'Yesterday';
  return formatShortDate(dateStr);
}

export function getDaysInMonth(monthKey: string): number {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function slugifyId(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'item'
  );
}

export function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  }
  return result;
}

export function calculateMusterDue(
  staff: DomesticStaff,
  days: Record<string, AttendanceCode>,
  monthKey: string
): { present: number; absent: number; half: number; extra: number; dueAmount: number } {
  let present = 0;
  let absent = 0;
  let half = 0;
  let extra = 0;
  Object.values(days || {}).forEach((c) => {
    if (c === 'P') present++;
    else if (c === 'A') absent++;
    else if (c === 'H') half++;
    else if (c === 'E') extra++;
  });
  const totalDays = getDaysInMonth(monthKey);
  if (staff.rateType === 'daily') {
    return {
      present,
      absent,
      half,
      extra,
      dueAmount: Math.round((present + extra + half * 0.5) * staff.rate),
    };
  }
  const perDay = staff.rate / Math.max(totalDays, 30);
  return {
    present,
    absent,
    half,
    extra,
    dueAmount: Math.max(0, Math.round(staff.rate - absent * perDay - half * perDay * 0.5 + extra * perDay)),
  };
}

export function parseVoiceExpense(raw: string): {
  type: TransactionType;
  amount: number | null;
  category: string;
  paymentMode: PaymentMode;
  note: string;
} {
  const text = raw.trim();
  const low = text.toLowerCase();
  const match = low.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  const amount = match ? Number(match[1]) : null;
  const type: TransactionType = /(salary|income|received|bonus|tankhwah|vetan)/.test(low) ? 'income' : 'expense';
  let paymentMode: PaymentMode = 'UPI';
  if (/(cash|nakad)/.test(low)) paymentMode = 'Cash';
  else if (/(card|credit|debit)/.test(low)) paymentMode = 'Card';
  else if (/(bank|transfer)/.test(low)) paymentMode = 'Bank';

  let category = type === 'income' ? 'Salary' : 'Other';
  if (type === 'expense') {
    if (/(milk|doodh|sabzi|veg|fruit|paneer)/.test(low)) category = 'Vegetables & Milk';
    else if (/(grocery|ration|kirana|atta|rice|dal|oil)/.test(low)) category = 'Groceries';
    else if (/(bill|electric|bijli|wifi|water|gas|recharge)/.test(low)) category = 'Bills & Utilities';
    else if (/(rent|kiraya|maintenance)/.test(low)) category = 'Rent & Maintenance';
    else if (/(maid|cook|driver|didi|bhaiya|staff)/.test(low)) category = 'Domestic Help';
    else if (/(petrol|diesel|fuel|auto|cab|metro|bus|train)/.test(low)) category = 'Transport & Fuel';
    else if (/(dinner|lunch|coffee|tea|chai|restaurant|food|khana)/.test(low)) category = 'Dining Out';
    else if (/(medicine|doctor|hospital|dawa|health)/.test(low)) category = 'Health & Medical';
    else if (/(school|fee|tuition|book|education)/.test(low)) category = 'Education';
    else if (/(shop|clothes|kapde|shoe)/.test(low)) category = 'Shopping';
    else if (/(festival|diwali|holi|gift|puja)/.test(low)) category = 'Festivals & Gifts';
  } else {
    if (/(rent|kiraya)/.test(low)) category = 'Rental Income';
    else if (/(bonus)/.test(low)) category = 'Bonus';
    else if (/(business|profit)/.test(low)) category = 'Business';
    else if (/(gift|refund)/.test(low)) category = 'Gift / Refund';
  }
  return { type, amount: amount && amount > 0 ? amount : null, category, paymentMode, note: text.slice(0, 120) };
}

export function exportTransactionsCsv(list: TransactionItem[], name: string): void {
  const head = ['Date', 'Type', 'Category', 'Amount', 'Payment Mode', 'Member', 'Note', 'Receipt'];
  const esc = (val: string | number | undefined) => {
    const s = String(val ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = list.map((t) =>
    [t.date, t.type, t.category, t.amount, t.paymentMode, t.memberName, t.note, t.receiptRef || ''].map(esc).join(',')
  );
  const blob = new Blob([[head.join(','), ...body].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `${slugifyId(name)}_ledger.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function getTrialDaysLeft(trialEndsAtMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(trialEndsAtMs) || trialEndsAtMs <= nowMs) return 0;
  return Math.max(0, Math.ceil((trialEndsAtMs - nowMs) / (1000 * 60 * 60 * 24)));
}

export function isBillingExpired(billing: BillingState, nowMs = Date.now()): boolean {
  if (billing.plan === 'active') return false;
  if (billing.plan === 'expired' || billing.plan === 'canceled') return true;
  return nowMs >= billing.trialEndsAtMs;
}

export function exportHouseholdJson(payload: {
  householdName: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  transactions: TransactionItem[];
  budgets: BudgetItem[];
  goals: SavingsGoal[];
  bills: BillItem[];
  staff: DomesticStaff[];
}): void {
  const data = {
    exportedAt: new Date().toISOString(),
    app: 'GharKhata',
    ...payload,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `${slugifyId(payload.householdName)}_ledger.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const UI_LABELS: Record<LanguageCode, Record<AppView | 'addEntry' | 'voiceEntry' | 'signOut' | 'income' | 'expense' | 'balance' | 'savingsRate', string>> = {
  en: {
    overview: 'Overview',
    transactions: 'Ledger',
    budgets: 'Budgets',
    goals: 'Savings Goals',
    staff: 'Domestic Help',
    bills: 'Bills & Warranties',
    family: 'Family & Homes',
    addEntry: 'Add Entry',
    voiceEntry: 'Voice Entry',
    signOut: 'Sign Out',
    income: 'Income',
    expense: 'Expense',
    balance: 'Net Balance',
    savingsRate: 'Savings Rate',
  },
  hi: {
    overview: 'Overview',
    transactions: 'Khata Book',
    budgets: 'Budget',
    goals: 'Bachat Goals',
    staff: 'Staff Muster',
    bills: 'Bills & Warranty',
    family: 'Parivar & Ghar',
    addEntry: 'Entry Jodein',
    voiceEntry: 'Bol Kar Likhein',
    signOut: 'Sign Out',
    income: 'Aamdani',
    expense: 'Kharcha',
    balance: 'Bacha Balance',
    savingsRate: 'Bachat Dar',
  },
};
