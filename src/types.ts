export type CurrencyCode =
  | 'INR'
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'AED'
  | 'SGD'
  | 'AUD'
  | 'CAD'
  | 'JPY'
  | 'SAR'
  | 'MYR'
  | 'BDT';
export type LanguageCode = 'en' | 'hi' | 'es' | 'fr';
export type TransactionType = 'expense' | 'income';
export type TransactionVisibility = 'shared' | 'private';
export type PaymentMode = 'UPI' | 'Cash' | 'Card' | 'Bank' | 'Other';
export type GoalTheme = 'travel' | 'home' | 'emergency' | 'education' | 'festival';
export type AttendanceCode = 'P' | 'A' | 'H' | 'E';
export type HouseholdRole = 'owner' | 'admin' | 'member';

export const FAMILY_PRO_MAX_MEMBERS = 8;
export const FREE_PLAN_MAX_MEMBERS = 2;
export const FREE_TRIAL_DAYS = 7;

export type SubscriptionPlan =
  | 'trial'
  | 'free'
  | 'active'
  | 'premium'
  | 'family_pro'
  | 'expired'
  | 'canceled';

export type BillingLifecycleStatus =
  | 'trial'
  | 'free'
  | 'active'
  | 'grace_period'
  | 'canceled_active'
  | 'pending'
  | 'on_hold'
  | 'canceled'
  | 'expired'
  | 'revoked'
  | 'unknown';

export type RenewalStatus = 'auto_renewing' | 'non_renewing' | 'canceled' | 'paused' | 'expired' | 'pending' | 'unknown';
export type VerificationSource =
  | 'google_play_api_v3'
  | 'google_play_rtdn'
  | 'razorpay_api'
  | 'razorpay_webhook'
  | 'web_webhook'
  | 'none';

export interface BillingState {
  plan: SubscriptionPlan;
  trialEndsAtMs: number;
  subscriptionId: string;
  status?: BillingLifecycleStatus;
  productId?: string | null;
  basePlanId?: string | null;
  offerId?: string | null;
  isTrial?: boolean;
  hasUsedFreeTrial?: boolean;
  trialEligible?: boolean;
  startTimeMs?: number | null;
  expiryTimeMs?: number | null;
  renewalStatus?: RenewalStatus;
  autoRenewEnabled?: boolean;
  lastVerifiedAtMs?: number | null;
  verificationSource?: VerificationSource;
  householdId?: string | null;
}

export interface PlanEntitlements {
  maxMembers: number;
  maxHomes: number;
  unlimitedTracking: boolean;
  advancedBudgets: boolean;
  savingsGoals: boolean;
  billsWarranties: boolean;
  aiBudgetCoach: boolean;
  voiceAndOcr: boolean;
  advancedReports: boolean;
  familyExpenseReports: boolean;
  familyRolePermissions: boolean;
  domesticHelpMuster: boolean;
}

export interface PlanCatalogItem {
  id: 'free' | 'premium' | 'family_pro';
  name: string;
  productId: string | null;
  interval: 'month' | 'year' | 'forever';
  trialDays?: number;
  trialPeriod?: string | null;
  proposedBasePlanId?: string | null;
  proposedTrialOfferId?: string | null;
  maxMembers: number;
  maxHomes: number;
  prices: Record<string, number>;
  features: string[];
  highlighted?: boolean;
}

export interface PlayBillingOfferEligibility {
  productId: string;
  eligibleForFreeTrial: boolean;
  trialPeriod?: string | null;
  trialOfferId?: string | null;
  formattedRecurringPrice?: string | null;
  basePlanId?: string | null;
}

export interface PlayBillingBridgeResult {
  ok: boolean;
  status?: 'purchased' | 'pending' | 'canceled' | 'error';
  productId?: string;
  offerId?: string;
  purchaseToken?: string;
  packageName?: string;
  message?: string;
}

export interface PlayBillingRestoreItem {
  productId: string;
  purchaseToken: string;
}

export interface GharKhataPlayBillingBridge {
  isAvailable(): boolean;
  getPackageName?(): string;
  getOfferEligibility?(productId: string): Promise<PlayBillingOfferEligibility | null>;
  purchaseSubscription(
    productId: string,
    obfuscatedAccountIdHash: string,
    offerId?: string
  ): Promise<PlayBillingBridgeResult>;
  queryActiveSubscriptions(): Promise<PlayBillingRestoreItem[]>;
  openManageSubscriptions?(productId?: string): void;
}

declare global {
  interface Window {
    GharKhataPlayBilling?: GharKhataPlayBillingBridge;
  }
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
  role: HouseholdRole;
}

export interface Household {
  id: string;
  name: string;
  currency: CurrencyCode;
  monthlyBudget: number;
  maxMembers?: number;
  memberCount?: number;
  ownerId: string;
  inviteCode: string;
}

export interface HouseholdMember {
  uid: string;
  displayName: string;
  role: HouseholdRole;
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
  visibility?: TransactionVisibility;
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
  INR: { symbol: '₹', locale: 'en-IN', label: 'INR (₹) · India' },
  USD: { symbol: '$', locale: 'en-US', label: 'USD ($) · United States' },
  EUR: { symbol: '€', locale: 'en-IE', label: 'EUR (€) · Europe' },
  GBP: { symbol: '£', locale: 'en-GB', label: 'GBP (£) · United Kingdom' },
  AED: { symbol: 'AED ', locale: 'en-AE', label: 'AED · UAE' },
  SGD: { symbol: 'S$', locale: 'en-SG', label: 'SGD (S$) · Singapore' },
  AUD: { symbol: 'A$', locale: 'en-AU', label: 'AUD (A$) · Australia' },
  CAD: { symbol: 'C$', locale: 'en-CA', label: 'CAD (C$) · Canada' },
  JPY: { symbol: '¥', locale: 'ja-JP', label: 'JPY (¥) · Japan' },
  SAR: { symbol: 'SAR ', locale: 'en-SA', label: 'SAR · Saudi Arabia' },
  MYR: { symbol: 'RM ', locale: 'en-MY', label: 'MYR (RM) · Malaysia' },
  BDT: { symbol: '৳', locale: 'en-BD', label: 'BDT (৳) · Bangladesh' },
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

export const GOAL_IMAGES: Record<GoalTheme, string> = {
  travel: '/src/assets/images/goal_family_travel_1797673827873.jpg',
  home: '/src/assets/images/goal_home_interior_1797673826995.jpg',
  emergency: '/src/assets/images/goal_emergency_fund_1798183629090.jpg',
  education: '/src/assets/images/goal_education_fund_1798183629439.jpg',
  festival: '/src/assets/images/goal_festival_gifts_1798183630013.jpg',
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
    else if (/(grocer(?:y|ies)|ration|kirana|atta|rice|dal|oil)/.test(low)) category = 'Groceries';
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

export function buildTransactionsCsv(list: TransactionItem[]): string {
  const head = ['Date', 'Type', 'Category', 'Amount', 'Payment Mode', 'Member', 'Note', 'Receipt'];
  const esc = (val: string | number | undefined) => {
    const s = String(val ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = list.map((t) =>
    [t.date, t.type, t.category, t.amount, t.paymentMode, t.memberName, t.note, t.receiptRef || ''].map(esc).join(',')
  );
  return [head.join(','), ...body].join('\n');
}

export function exportTransactionsCsv(list: TransactionItem[], name: string): void {
  const blob = new Blob([buildTransactionsCsv(list)], { type: 'text/csv;charset=utf-8;' });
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

export function isPaidPlan(plan: SubscriptionPlan): boolean {
  return plan === 'active' || plan === 'premium' || plan === 'family_pro';
}

export function isBillingExpired(billing: BillingState, nowMs = Date.now()): boolean {
  if (billing.status === 'grace_period' || billing.status === 'canceled_active') {
    return false;
  }
  if (billing.status === 'on_hold' || billing.status === 'revoked') {
    return true;
  }
  if (isPaidPlan(billing.plan)) {
    if (typeof billing.expiryTimeMs === 'number' && Number.isFinite(billing.expiryTimeMs)) {
      return nowMs >= billing.expiryTimeMs;
    }
    return false;
  }
  if (billing.plan === 'expired' || billing.plan === 'canceled') return true;
  if (billing.plan === 'free') return false;
  return nowMs >= billing.trialEndsAtMs;
}

export function getPlanEntitlements(plan: SubscriptionPlan): PlanEntitlements {
  if (plan === 'family_pro' || plan === 'active' || plan === 'trial') {
    return {
      maxMembers: FAMILY_PRO_MAX_MEMBERS,
      maxHomes: 10,
      unlimitedTracking: true,
      advancedBudgets: true,
      savingsGoals: true,
      billsWarranties: true,
      aiBudgetCoach: true,
      voiceAndOcr: true,
      advancedReports: true,
      familyExpenseReports: true,
      familyRolePermissions: true,
      domesticHelpMuster: true,
    };
  }
  if (plan === 'premium') {
    return {
      maxMembers: 4,
      maxHomes: 2,
      unlimitedTracking: true,
      advancedBudgets: true,
      savingsGoals: true,
      billsWarranties: true,
      aiBudgetCoach: true,
      voiceAndOcr: true,
      advancedReports: true,
      familyExpenseReports: false,
      familyRolePermissions: false,
      domesticHelpMuster: false,
    };
  }
  return {
    maxMembers: FREE_PLAN_MAX_MEMBERS,
    maxHomes: 1,
    unlimitedTracking: false,
    advancedBudgets: false,
    savingsGoals: false,
    billsWarranties: false,
    aiBudgetCoach: false,
    voiceAndOcr: false,
    advancedReports: false,
    familyExpenseReports: false,
    familyRolePermissions: false,
    domesticHelpMuster: false,
  };
}

export const PLAN_COMPARISON_ROWS: Array<{
  label: string;
  free: string | boolean;
  premium: string | boolean;
  family_pro: string | boolean;
}> = [
  { label: 'Income & expense tracking', free: 'Basic', premium: 'Unlimited', family_pro: 'Unlimited' },
  { label: 'Monthly reports', free: 'Basic', premium: 'Advanced', family_pro: 'Family + Advanced' },
  { label: 'Households (homes)', free: '1 home', premium: '2 homes', family_pro: 'Up to 10' },
  { label: 'Family members', free: 'Up to 2', premium: 'Up to 4', family_pro: `Up to ${FAMILY_PRO_MAX_MEMBERS}` },
  { label: 'Advanced category budgets', free: false, premium: true, family_pro: true },
  { label: 'Savings goals tracker', free: false, premium: true, family_pro: true },
  { label: 'Bills & warranty vault', free: false, premium: true, family_pro: true },
  { label: 'Voice entry & receipt OCR', free: false, premium: true, family_pro: true },
  { label: 'CSV & JSON data exports', free: true, premium: true, family_pro: true },
  { label: 'Family member-wise reports', free: false, premium: false, family_pro: true },
  { label: 'Owner / Admin / Member roles', free: false, premium: false, family_pro: true },
  { label: 'Domestic help muster & payroll', free: false, premium: false, family_pro: true },
];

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

export const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  en: 'English (Global)',
  hi: 'Hinglish (India)',
  es: 'Español',
  fr: 'Français',
};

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
  es: {
    overview: 'Resumen',
    transactions: 'Libro',
    budgets: 'Presupuestos',
    goals: 'Metas',
    staff: 'Personal',
    bills: 'Facturas',
    family: 'Familia y Hogares',
    addEntry: 'Agregar',
    voiceEntry: 'Voz',
    signOut: 'Salir',
    income: 'Ingresos',
    expense: 'Gastos',
    balance: 'Saldo Neto',
    savingsRate: 'Tasa de Ahorro',
  },
  fr: {
    overview: 'Aperçu',
    transactions: 'Journal',
    budgets: 'Budgets',
    goals: 'Objectifs',
    staff: 'Personnel',
    bills: 'Factures',
    family: 'Famille et Foyers',
    addEntry: 'Ajouter',
    voiceEntry: 'Voix',
    signOut: 'Déconnexion',
    income: 'Revenus',
    expense: 'Dépenses',
    balance: 'Solde Net',
    savingsRate: "Taux d'épargne",
  },
};
