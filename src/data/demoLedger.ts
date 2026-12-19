import { PaymentMode } from '../types';

export interface DemoExpenseRow {
  id: string;
  date: string;
  category: string;
  title: string;
  amount: number;
  paymentMode: PaymentMode;
  member: string;
}

export const DEMO_META = {
  appName: 'GharKhata',
  period: '2026-12',
  currency: 'INR' as const,
  monthlyBudget: 65000,
  isSampleData: true,
  note: 'Sample family ledger for preview. Clear or replace with your own entries.',
};

// Map "Bank Transfer" -> "Bank" to match Firestore paymentMode enum constraint
export const DEMO_EXPENSES: DemoExpenseRow[] = [
  { id: 'gk-01', date: '2026-12-01', category: 'Rent', title: 'Monthly house rent', amount: 18000, paymentMode: 'Bank', member: 'Papa' },
  { id: 'gk-02', date: '2026-12-02', category: 'Groceries', title: 'Ration, atta, dal, oil & spices', amount: 4200, paymentMode: 'UPI', member: 'Mummy' },
  { id: 'gk-03', date: '2026-12-03', category: 'Utilities', title: 'Broadband + DTH combo', amount: 1199, paymentMode: 'UPI', member: 'Self' },
  { id: 'gk-04', date: '2026-12-05', category: 'Bills', title: 'Electricity bill', amount: 3450, paymentMode: 'UPI', member: 'Papa' },
  { id: 'gk-05', date: '2026-12-06', category: 'Milk & Dairy', title: 'Daily milk advance (1st half)', amount: 1800, paymentMode: 'Cash', member: 'Mummy' },
  { id: 'gk-06', date: '2026-12-08', category: 'Transport', title: 'Petrol refill & metro card top-up', amount: 2400, paymentMode: 'UPI', member: 'Self' },
  { id: 'gk-07', date: '2026-12-10', category: 'Dining', title: 'Family dinner outing', amount: 1850, paymentMode: 'Card', member: 'Self' },
  { id: 'gk-08', date: '2026-12-12', category: 'Groceries', title: 'Fresh vegetables & fruits', amount: 1450, paymentMode: 'UPI', member: 'Mummy' },
  { id: 'gk-09', date: '2026-12-14', category: 'Medical', title: 'Doctor consultation & medicines', amount: 1650, paymentMode: 'UPI', member: 'Mummy' },
  { id: 'gk-10', date: '2026-12-16', category: 'Utilities', title: 'Piped gas / cylinder refill', amount: 951, paymentMode: 'UPI', member: 'Papa' },
  { id: 'gk-11', date: '2026-12-18', category: 'Transport', title: 'Cab + metro commute', amount: 1950, paymentMode: 'UPI', member: 'Self' },
  { id: 'gk-12', date: '2026-12-19', category: 'Household', title: 'Cleaning supplies & toiletries', amount: 1350, paymentMode: 'UPI', member: 'Mummy' },
  { id: 'gk-13', date: '2026-12-21', category: 'Milk & Dairy', title: 'Daily milk advance (2nd half)', amount: 1800, paymentMode: 'Cash', member: 'Mummy' },
  { id: 'gk-14', date: '2026-12-23', category: 'Groceries', title: 'Dry fruits, snacks & tea', amount: 2200, paymentMode: 'Card', member: 'Self' },
  { id: 'gk-15', date: '2026-12-25', category: 'Dining', title: 'Holiday sweets & snacks', amount: 2350, paymentMode: 'UPI', member: 'Family' },
  { id: 'gk-16', date: '2026-12-27', category: 'Medical', title: 'Dental checkup / vitamins', amount: 1450, paymentMode: 'UPI', member: 'Papa' },
  { id: 'gk-17', date: '2026-12-28', category: 'Transport', title: 'End-of-month fuel & tolls', amount: 1850, paymentMode: 'UPI', member: 'Self' },
  { id: 'gk-18', date: '2026-12-29', category: 'Subscriptions', title: 'Cloud storage & music plan', amount: 701, paymentMode: 'Card', member: 'Self' },
  { id: 'gk-19', date: '2026-12-30', category: 'Household', title: 'Bulb, extension cord & repairs', amount: 1050, paymentMode: 'Cash', member: 'Papa' },
  { id: 'gk-20', date: '2026-12-31', category: 'Groceries', title: 'Pantry top-up', amount: 1550, paymentMode: 'UPI', member: 'Mummy' },
];
