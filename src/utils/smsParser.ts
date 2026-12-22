import { PaymentMode, TransactionType } from '../types';

export interface ParsedSmsTransaction {
  type: TransactionType;
  amount: number | null;
  category: string;
  paymentMode: PaymentMode;
  merchant: string;
  receiptRef: string;
  date: string | null;
  note: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function guessCategory(text: string, type: TransactionType): string {
  const lower = text.toLowerCase();
  if (type === 'income') {
    if (/(salary|payroll|stipend)/.test(lower)) return 'Salary';
    if (/(refund|cashback|reversal)/.test(lower)) return 'Cashback';
    if (/(rent|tenant)/.test(lower)) return 'Rental Income';
    if (/(dividend|interest|fd\b|mutual)/.test(lower)) return 'Investment';
    return 'Other Income';
  }
  if (/(dmart|bigbasket|blinkit|zepto|instamart|jiomart|grocery|supermarket|kirana|reliance smart|more retail)/.test(lower)) {
    return 'Groceries';
  }
  if (/(amul|milk|dairy|mother dairy|country delight|nandini)/.test(lower)) {
    return 'Milk & Dairy';
  }
  if (/(swiggy|zomato|restaurant|cafe|starbucks|dominos|pizza|mcdonald|kfc|burger|dining|bakery)/.test(lower)) {
    return 'Dining';
  }
  if (/(electricity|bescom|tata power|adani|bses|mseb|airtel|jio|vi\b|broadband|fiber|act fibernet|gas|indane|bharatgas|water|recharge|billdesk|bbps)/.test(lower)) {
    return 'Bills & Utilities';
  }
  if (/(uber|ola|rapido|metro|irctc|petrol|diesel|fuel|hpcl|bpcl|iocl|shell|fastag|parking|auto)/.test(lower)) {
    return 'Transport & Fuel';
  }
  if (/(apollo|medplus|1mg|pharmeasy|hospital|clinic|pharmacy|doctor|diagnostic|pathlab|health)/.test(lower)) {
    return 'Health & Medical';
  }
  if (/(amazon|flipkart|myntra|ajio|nykaa|meesho|croma|reliance digital|decathlon|shopping|mall|zudio)/.test(lower)) {
    return 'Shopping';
  }
  if (/(netflix|spotify|hotstar|prime|youtube|apple\.com|google play|subscription)/.test(lower)) {
    return 'Subscriptions';
  }
  if (/(school|college|tuition|fees|udemy|coursera|books|education)/.test(lower)) {
    return 'Education';
  }
  if (/(rent|nobroker|maintenance|society|mygate|broker)/.test(lower)) {
    return 'Rent & Maintenance';
  }
  return 'Other';
}

function parseDateFromText(text: string): string | null {
  // Format: DD-MM-YYYY, DD/MM/YY, DD.MM.YYYY
  const numeric = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    let year = Number(numeric[3]);
    if (year < 100) year += 2000;
    if (year >= 2020 && year <= 2099 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  // Format: 14-Dec-26, 14 Dec 2026
  const alpha = text.match(/\b(\d{1,2})[-\s]([A-Za-z]{3,4})[-\s](\d{2,4})\b/);
  if (alpha) {
    const day = Number(alpha[1]);
    const month = MONTH_MAP[alpha[2].toLowerCase()];
    let year = Number(alpha[3]);
    if (year < 100) year += 2000;
    if (month && year >= 2020 && year <= 2099 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

function cleanMerchant(raw: string): string {
  return raw
    .replace(/\b(ref|utr|upi|on|via|using|from|avl|bal|balance|not you|if not|call|sms|toll|info|txn)\b.*$/i, '')
    .replace(/[.;:,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

export function parseSmsOrUpiText(rawText: string): ParsedSmsTransaction {
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  const lower = normalized.toLowerCase();

  // Detect debit (expense) vs credit (income)
  const isCredit =
    /\b(credited|received|deposited|refund|refunded|cashback|salary credited)\b/.test(lower) &&
    !/\b(debited|paid|sent|spent|withdrawn|purchase)\b/.test(lower);
  const type: TransactionType = isCredit ? 'income' : 'expense';

  // Extract amount (Rs., INR, ₹) — avoid picking balances
  let amount: number | null = null;
  const amountPatterns = [
    /(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i,
    /(?:amount|amt)\s*(?:of|:)?\s*(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i,
    /(?:debited|credited|paid|sent|spent|received)\s+(?:by\s+|with\s+)?(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i,
  ];
  for (const re of amountPatterns) {
    const match = normalized.match(re);
    if (match?.[1]) {
      const val = Number(match[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && val < 10_00_00_000) {
        amount = Math.round(val * 100) / 100;
        break;
      }
    }
  }

  // Detect payment mode
  let paymentMode: PaymentMode = 'UPI';
  if (/\b(credit card|debit card|card ending|pos|swipe|visa|mastercard|rupay card)\b/.test(lower)) {
    paymentMode = 'Card';
  } else if (/\b(upi|gpay|google pay|phonepe|paytm|bhim|vpa|@ok|@ybl|@ibl|@paytm|@axl)\b/.test(lower)) {
    paymentMode = 'UPI';
  } else if (/\b(atm|cash|withdrawn)\b/.test(lower)) {
    paymentMode = 'Cash';
  } else if (/\b(neft|imps|rtgs|netbanking|net banking|bank transfer|nach|ecs)\b/.test(lower)) {
    paymentMode = 'Bank';
  }

  // Extract UTR / UPI Ref / Txn ID
  let receiptRef = '';
  const refPatterns = [
    /(?:upi\s*(?:ref|txn)(?:\s*no\.?|\s*id)?|utr(?:\s*no\.?)?|ref(?:\s*no\.?|\s*id)?|txn\s*id)[:\s#-]*([A-Za-z0-9]{6,24})/i,
  ];
  for (const re of refPatterns) {
    const match = normalized.match(re);
    if (match?.[1]) {
      receiptRef = match[1].trim();
      break;
    }
  }

  // Extract merchant / payee / sender
  let merchant = '';
  const merchantPatterns = [
    /(?:paid to|sent to|to vpa|to|at|towards|merchant)\s+([A-Za-z0-9@._&'\-\s]{2,45})/i,
    /(?:received from|from)\s+([A-Za-z0-9@._&'\-\s]{2,45})/i,
  ];
  for (const re of merchantPatterns) {
    const match = normalized.match(re);
    if (match?.[1]) {
      const cleaned = cleanMerchant(match[1]);
      if (cleaned && !/^(a\/c|account|xx|\d{4}$)/i.test(cleaned)) {
        merchant = cleaned;
        break;
      }
    }
  }

  const date = parseDateFromText(normalized);
  const category = guessCategory(`${merchant} ${normalized}`, type);
  const note = merchant
    ? `${type === 'income' ? 'Received from' : 'Paid to'} ${merchant}`.slice(0, 180)
    : normalized.slice(0, 120);

  return {
    type,
    amount,
    category,
    paymentMode,
    merchant,
    receiptRef,
    date,
    note,
  };
}
