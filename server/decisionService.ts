import type { GoogleGenAI } from '@google/genai';

export const DECISION_MODEL = 'gemini-decision-2';

export const DEFAULT_EXPENSE_CATEGORIES = [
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
] as const;

export const DEFAULT_INCOME_CATEGORIES = [
  'Salary',
  'Business',
  'Rental Income',
  'Interest & Dividend',
  'Bonus',
  'Gift / Refund',
  'Other',
] as const;

export const REVIEW_PRIORITY_RUBRIC = [
  'Routine low-impact purchase or everyday small item.',
  'Normal planned household expense or recurring bill.',
  'Noticeable spend worth checking against the monthly budget.',
  'High-impact, unusual, or discretionary entry needing immediate family review.',
] as const;

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  Groceries: 'Supermarket staples, ration, kirana, atta, rice, dal, spices, cooking oil.',
  'Vegetables & Milk': 'Fresh produce, fruits, dairy, milk, paneer, eggs, bread.',
  'Bills & Utilities': 'Electricity, water, gas cylinder, Wi-Fi, mobile recharge, broadband.',
  'Rent & Maintenance': 'House rent, society maintenance, apartment repairs, plumbing.',
  'Domestic Help': 'Maid, cook, driver, nanny, watchman, cleaning staff salary.',
  'Transport & Fuel': 'Petrol, diesel, metro, bus, auto, cab, train, parking, tolls.',
  'Dining Out': 'Restaurants, cafes, food delivery (Swiggy/Zomato), snacks, coffee.',
  'Health & Medical': 'Pharmacy, doctor visits, lab tests, hospital, medicines, insurance.',
  Education: 'School fees, tuition, books, stationery, online courses.',
  Shopping: 'Clothes, electronics, appliances, home goods, online shopping.',
  'Travel & Outing': 'Trips, hotels, flights, movies, weekend outings, leisure.',
  'Festivals & Gifts': 'Festival items, puja, celebrations, gifts, donations.',
  Salary: 'Monthly salary, wages, stipend, or payroll deposit.',
  Business: 'Business revenue, freelance invoice, consulting, sales profit.',
  'Rental Income': 'Rent received from tenants or property lease.',
  'Interest & Dividend': 'Bank interest, FD payout, mutual fund dividend, returns.',
  Bonus: 'Annual bonus, incentive, commission, or performance payout.',
  'Gift / Refund': 'Cash gift, cashback, reimbursement, or order refund.',
  Other: 'Anything that does not clearly fit the listed categories.',
};

export interface ExpenseDecisionRequest {
  note: string;
  amount?: number | null;
  currency?: string;
  typeHint?: 'expense' | 'income';
  customCategories?: string[];
}

export interface CategoryProbabilityOption {
  category: string;
  key: string;
  probability: number;
}

export interface ExpenseDecisionResult {
  model: string;
  entryType: {
    value: 'expense' | 'income';
    confidence: number;
    probabilities: { expense: number; income: number };
  };
  category: {
    selected: string;
    confidence: number;
    topOptions: CategoryProbabilityOption[];
  };
  isEssential: {
    probability: number;
    confidence: number;
    label: 'essential' | 'discretionary' | 'uncertain';
  };
  reviewPriority: {
    score: number;
    normalized: number;
    maxScore: number;
    confidence: number;
    topLevelIndex: number;
    topLevelLabel: string;
    probabilities: Record<string, number>;
  };
}

function toDecisionKey(label: string, used: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'other';
  let key = base;
  let suffix = 2;
  while (used.has(key)) {
    key = `${base.slice(0, 44)}_${suffix}`;
    suffix++;
  }
  used.add(key);
  return key;
}

export function sanitizeDecisionCategories(
  customCategories: string[] = [],
  typeHint: 'expense' | 'income' = 'expense'
): { list: string[]; keyToCategory: Map<string, string>; criteria: Record<string, string> } {
  const basePool: string[] =
    typeHint === 'income' ? [...DEFAULT_INCOME_CATEGORIES] : [...DEFAULT_EXPENSE_CATEGORIES];
  const baseSet = new Set<string>(basePool);
  const extras =
    typeHint === 'expense'
      ? customCategories
          .filter((c) => typeof c === 'string')
          .map((c) => c.trim().slice(0, 40))
          .filter((c) => c.length > 0 && !baseSet.has(c))
          .slice(0, 12)
      : [];

  // Ensure "Other" always remains available as the catch-all option.
  const deduped = Array.from(new Set([...basePool.filter((c) => c !== 'Other'), ...extras, 'Other']));
  const used = new Set<string>();
  const keyToCategory = new Map<string, string>();
  const criteria: Record<string, string> = {};

  for (const cat of deduped) {
    const key = cat === 'Other' ? 'other' : toDecisionKey(cat, used);
    used.add(key);
    keyToCategory.set(key, cat);
    criteria[key] = CATEGORY_DESCRIPTIONS[cat] ?? `Household budget category: ${cat}.`;
  }

  return { list: deduped, keyToCategory, criteria };
}

export function buildExpenseDecisionPayload(req: ExpenseDecisionRequest) {
  const note = req.note.trim().slice(0, 500);
  const amount =
    typeof req.amount === 'number' && Number.isFinite(req.amount) && req.amount > 0
      ? Math.round(req.amount * 100) / 100
      : null;
  const currency =
    typeof req.currency === 'string' && /^[A-Z]{3}$/.test(req.currency.trim())
      ? req.currency.trim()
      : 'INR';
  const typeHint: 'expense' | 'income' = req.typeHint === 'income' ? 'income' : 'expense';
  const { keyToCategory, criteria: categoryCriteria } = sanitizeDecisionCategories(
    req.customCategories,
    typeHint
  );

  const entryData = {
    note,
    amount,
    currency,
    current_tab: typeHint,
  };

  return {
    keyToCategory,
    request: {
      model: DECISION_MODEL,
      input: [{ type: 'text' as const, text: JSON.stringify(entryData) }],
      questions: {
        entry_type: {
          type: 'choice' as const,
          instructions:
            'Based on `note`, is this household ledger entry an expense (money paid/spent) or income (money earned/received/refunded)?',
          criteria: {
            expense: 'Money spent, paid, billed, bought, or transferred out.',
            income: 'Salary, bonus, business earning, rent received, interest, cashback, or refund received.',
          },
        },
        category: {
          type: 'choice' as const,
          instructions:
            'Which single household ledger category best matches `note`?',
          criteria: categoryCriteria,
        },
        is_essential: {
          type: 'noul' as const,
          instructions:
            'Is this entry an essential household need (groceries, dairy, utilities, rent, domestic help, medical, education, commute) rather than discretionary spending?',
          criteria: {
            true_description: 'Necessary everyday living, family care, utility, housing, health, or education need.',
            false_description: 'Optional, dining out, entertainment, luxury, leisure, shopping, or gift spend.',
          },
        },
        review_priority: {
          type: 'score' as const,
          instructions:
            'Given `note`, `amount`, and `currency`, how strongly should the family review this entry in their monthly budget?',
          criteria: [...REVIEW_PRIORITY_RUBRIC],
        },
      },
    },
  };
}

export async function evaluateExpenseDecision(
  decisionsClient: GoogleGenAI,
  req: ExpenseDecisionRequest
): Promise<ExpenseDecisionResult> {
  const { keyToCategory, request } = buildExpenseDecisionPayload(req);
  const response = await decisionsClient.decisions.create(request);
  const answers = response.answers;

  if (!answers) {
    const blocked = response.prompt_feedback ? 'Entry text could not be evaluated safely.' : 'No decision answers returned by model.';
    const err = new Error(blocked) as Error & { status?: number };
    err.status = response.prompt_feedback ? 400 : 502;
    throw err;
  }

  const entryTypeAns = answers.entry_type;
  const categoryAns = answers.category;
  const essentialAns = answers.is_essential;
  const priorityAns = answers.review_priority;

  if (
    entryTypeAns?.type !== 'choice' ||
    categoryAns?.type !== 'choice' ||
    essentialAns?.type !== 'noul' ||
    priorityAns?.type !== 'score'
  ) {
    const err = new Error('Unexpected decision response format.') as Error & { status?: number };
    err.status = 502;
    throw err;
  }

  const topOptions: CategoryProbabilityOption[] = Object.entries(categoryAns.probabilities ?? {})
    .map(([key, probability]) => ({
      key,
      category: keyToCategory.get(key) ?? key,
      probability: Number.isFinite(probability) ? Math.round(probability * 1000) / 1000 : 0,
    }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 3);

  const selectedCategory = keyToCategory.get(categoryAns.choice) ?? 'Other';
  const entryTypeValue: 'expense' | 'income' =
    entryTypeAns.choice === 'income' ? 'income' : 'expense';
  const maxScore = REVIEW_PRIORITY_RUBRIC.length - 1;
  const priorityProbs = priorityAns.probabilities ?? {};
  const topLevelEntry = Object.entries(priorityProbs).sort(([, a], [, b]) => b - a)[0];
  const topLevelIndex = topLevelEntry ? Number(topLevelEntry[0]) : Math.round(priorityAns.score);
  const safeTopIndex =
    Number.isFinite(topLevelIndex) && topLevelIndex >= 0 && topLevelIndex <= maxScore
      ? topLevelIndex
      : 0;

  const essentialProb = essentialAns.noul;
  const essentialLabel: 'essential' | 'discretionary' | 'uncertain' =
    essentialProb >= 0.6 ? 'essential' : essentialProb <= 0.4 ? 'discretionary' : 'uncertain';

  return {
    model: DECISION_MODEL,
    entryType: {
      value: entryTypeValue,
      confidence: Math.round(entryTypeAns.confidence * 1000) / 1000,
      probabilities: {
        expense: Math.round((entryTypeAns.probabilities?.expense ?? 0) * 1000) / 1000,
        income: Math.round((entryTypeAns.probabilities?.income ?? 0) * 1000) / 1000,
      },
    },
    category: {
      selected: selectedCategory,
      confidence: Math.round(categoryAns.confidence * 1000) / 1000,
      topOptions,
    },
    isEssential: {
      probability: Math.round(essentialProb * 1000) / 1000,
      confidence: Math.round(essentialAns.confidence * 1000) / 1000,
      label: essentialLabel,
    },
    reviewPriority: {
      score: Math.round(priorityAns.score * 100) / 100,
      normalized: Math.round((priorityAns.score / maxScore) * 1000) / 1000,
      maxScore,
      confidence: Math.round(priorityAns.confidence * 1000) / 1000,
      topLevelIndex: safeTopIndex,
      topLevelLabel: priorityAns.legend?.[String(safeTopIndex)] ?? REVIEW_PRIORITY_RUBRIC[safeTopIndex],
      probabilities: priorityProbs,
    },
  };
}
