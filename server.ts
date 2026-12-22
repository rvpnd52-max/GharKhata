import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  acknowledgePlaySubscription,
  buildEntitlementRecord,
  EphemeralBillingGuard,
  type EvaluatedPlayEntitlement,
  evaluatePlaySubscription,
  fetchPlaySubscriptionV2,
  FREE_TRIAL_DAYS,
  FREE_TRIAL_ISO_PERIOD,
  hashSha256,
  isUserEligibleForFreeTrial,
  isValidAndroidPackageName,
  isValidFirestoreDocId,
  PLAY_RTDN_LIFECYCLE_MAP,
  selectBestEntitlement,
  SUPPORTED_BILLING_PLATFORM,
  timingSafeStringEqual,
  verifyFirebaseIdToken,
} from './server/billingSecurity.ts';
import {
  executeServerAccountDeletion,
  validateAccountDeletionRequest,
} from './server/accountDeletion.ts';
import { getFirebaseAdminServices, resolveBackendFirebaseEnv } from './server/firebaseAdmin.ts';
import {
  type AsyncBillingStore,
  EphemeralAsyncBillingStore,
  FirestoreAdminBillingStore,
} from './server/firestoreBillingStore.ts';
import { createRateLimiter } from './server/rateLimit.ts';
import {
  createGeminiClient,
  mapGeminiError,
  resolveGeminiBackendConfig,
} from './server/geminiConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const devEphemeralGuard = new EphemeralBillingGuard();
const devBillingStore = new EphemeralAsyncBillingStore(devEphemeralGuard);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

let devConfigProjectId = '';
try {
  const devCfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(devCfgPath)) {
    const rawCfg = fs.readFileSync(devCfgPath, 'utf8');
    const parsedCfg = JSON.parse(rawCfg) as { projectId?: string };
    devConfigProjectId = (parsedCfg.projectId || '').trim();
  }
} catch {
  // Missing or unreadable firebase-applet-config.json is safe in production containers.
}

const resolvedBackendEnv = resolveBackendFirebaseEnv({
  nodeEnv: process.env.NODE_ENV,
  firebaseEnv: process.env.FIREBASE_ENV,
  envProjectId: process.env.FIREBASE_PROJECT_ID,
  devConfigProjectId,
  allowProdInDev: process.env.ALLOW_PROD_FIREBASE_IN_DEV === 'true',
});
const isProdFirebaseBackend = resolvedBackendEnv.isProdFirebaseBackend;
const firebaseProjectId = resolvedBackendEnv.firebaseProjectId;
if (resolvedBackendEnv.warning) {
  console.warn(`[Firebase Config] ${resolvedBackendEnv.warning}`);
}

const adminServices = getFirebaseAdminServices({
  projectId: firebaseProjectId,
  isProductionEnv: isProdFirebaseBackend,
  databaseId: '(default)',
});
const prodBillingStore =
  adminServices.enabled && adminServices.db
    ? new FirestoreAdminBillingStore(adminServices.db)
    : null;

function getActiveBillingStore(): AsyncBillingStore | null {
  if (isProdFirebaseBackend) {
    // NEVER silently downgrade to in-memory storage on Cloud Run production.
    return prodBillingStore;
  }
  return devBillingStore;
}

const aiLimiter = createRateLimiter({
  name: 'ai',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many AI requests. Please wait a few minutes and try again.',
});
const plansLimiter = createRateLimiter({
  name: 'billing_plans',
  windowMs: 60 * 1000,
  max: 60,
  keyFn: (req) => `ip:${req.ip || 'unknown'}`,
});
const billingVerifyLimiter = createRateLimiter({
  name: 'billing_verify',
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many purchase verification attempts. Please wait a few minutes.',
});
const accountDeleteLimiter = createRateLimiter({
  name: 'account_delete',
  windowMs: 15 * 60 * 1000,
  max: 3,
  message: 'Too many account deletion requests. Please wait before trying again.',
});

interface AuthedRequest extends Request {
  authUid?: string;
  authEmail?: string;
  authEmailVerified?: boolean;
  authTimeSec?: number;
  authIdToken?: string;
}

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: express.NextFunction) {
  try {
    if (!firebaseProjectId) {
      res.status(503).json({
        error: 'Backend Firebase configuration is missing. Protected endpoints are safely paused.',
      });
      return;
    }
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Sign in required. Missing Authorization Bearer token.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const verified = await verifyFirebaseIdToken(token, firebaseProjectId);
    req.authUid = verified.uid;
    req.authEmail = verified.email;
    req.authEmailVerified = verified.emailVerified;
    req.authTimeSec = verified.authTimeSec;
    req.authIdToken = token;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired sign-in token. Please sign in again.' });
  }
}

const SYSTEM_INSTRUCTION = `You are GharKhata AI, a friendly Indian family budget assistant.
Analyze the user's monthly expense list (in INR / ₹) and reply concisely in simple, practical English/Hinglish.

Always return:
1. Top spending category and its percentage of total spend.
2. One realistic money-saving tip tailored to Indian household expenses (groceries, electricity, subscriptions, commuting).
3. A quick warning if any category crosses 30% of the total budget.
4. Keep the tone warm, clear, and non-judgmental. Maximum 4 short bullet points.

Formatting rules:
- Output ONLY 3 to 4 short bullet points starting with "- ".
- Do not add intro paragraphs, greetings, or closing lines.
- Use exact ₹ figures from the provided data without inventing new numbers.`;

interface ExpenseInput {
  category?: unknown;
  amount?: unknown;
  note?: unknown;
  date?: unknown;
}

const geminiConfig = resolveGeminiBackendConfig({
  isProdBackend: isProdFirebaseBackend,
  googleCloudProject: process.env.GOOGLE_CLOUD_PROJECT,
  googleCloudLocation: process.env.GOOGLE_CLOUD_LOCATION,
  useEnterpriseFlag: process.env.GOOGLE_GENAI_USE_ENTERPRISE,
  geminiApiKey: process.env.GEMINI_API_KEY,
  geminiModel: process.env.GEMINI_MODEL,
});
if (geminiConfig.warning) {
  console.warn(`[Gemini Config] ${geminiConfig.warning}`);
}
const ai = createGeminiClient(geminiConfig);

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const PREMIUM_INR_YEARLY = Math.max(99, Number(process.env.PRICE_PREMIUM_INR_YEARLY || 499));
const FAMILY_PRO_INR_YEARLY = Math.max(99, Number(process.env.PRICE_FAMILY_PRO_INR_YEARLY || 799));
const FAMILY_PRO_MAX_MEMBERS = Math.max(2, Math.min(8, Number(process.env.FAMILY_PRO_MAX_MEMBERS || 8)));

function buildRegionalPrices(inrAmount: number): Record<string, number> {
  // Configurable global reference prices derived from server base INR amount (Google Play Console overrides at checkout)
  const usd = Math.max(1, Math.round((inrAmount / 83) * 100) / 100);
  return {
    INR: inrAmount,
    USD: Math.ceil(usd) - 0.01,
    EUR: Math.ceil(usd * 0.92) - 0.01,
    GBP: Math.ceil(usd * 0.79) - 0.01,
    AED: Math.round(inrAmount / 22.6),
    SGD: Math.ceil(usd * 1.34) - 0.01,
    AUD: Math.ceil(usd * 1.52) - 0.01,
    CAD: Math.ceil(usd * 1.36) - 0.01,
    JPY: Math.round(inrAmount * 1.8),
    SAR: Math.round(inrAmount / 22.1),
    MYR: Math.round(inrAmount / 18.6),
    BDT: Math.round(inrAmount * 1.43),
  };
}

const PLAN_CATALOG = {
  free: {
    id: 'free',
    name: 'Free',
    productId: null,
    interval: 'forever',
    trialDays: 0,
    trialPeriod: null,
    proposedBasePlanId: null,
    proposedTrialOfferId: null,
    maxMembers: 2,
    maxHomes: 1,
    prices: { INR: 0, USD: 0, EUR: 0, GBP: 0, AED: 0, SGD: 0, AUD: 0, CAD: 0, JPY: 0, SAR: 0, MYR: 0, BDT: 0 },
    features: [
      'Basic income and expense tracking',
      'Basic monthly reports',
      'Basic household features (1 home · up to 2 members)',
      'CSV & JSON ledger exports anytime',
    ],
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    productId: 'gharkhata_premium_annual',
    interval: 'year',
    trialDays: FREE_TRIAL_DAYS,
    trialPeriod: FREE_TRIAL_ISO_PERIOD,
    proposedBasePlanId: 'annual',
    proposedTrialOfferId: 'free_trial_7d',
    maxMembers: 4,
    maxHomes: 2,
    prices: buildRegionalPrices(PREMIUM_INR_YEARLY),
    features: [
      'Unlimited expense tracking',
      'Advanced category & monthly budgets',
      'Savings goals tracker',
      'Recurring bills and warranties',
      'AI budget coach, voice entry & receipt OCR',
      'Advanced reports and exports (up to 4 members · 2 homes)',
    ],
  },
  family_pro: {
    id: 'family_pro',
    name: 'Family Pro',
    productId: 'gharkhata_family_pro_annual',
    interval: 'year',
    trialDays: FREE_TRIAL_DAYS,
    trialPeriod: FREE_TRIAL_ISO_PERIOD,
    proposedBasePlanId: 'annual',
    proposedTrialOfferId: 'free_trial_7d',
    maxMembers: FAMILY_PRO_MAX_MEMBERS,
    maxHomes: 10,
    highlighted: true,
    prices: buildRegionalPrices(FAMILY_PRO_INR_YEARLY),
    features: [
      'All Premium features included',
      `Multiple family members (up to ${FAMILY_PRO_MAX_MEMBERS} members)`,
      'Shared household management (up to 10 homes)',
      'Family member-wise expense reports',
      'Advanced family roles (Owner, Admin & Member)',
      'Domestic help 31-day muster & payroll',
    ],
  },
} as const;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});
app.use('/api/ai/scan-receipt', express.json({ limit: '6mb' }));
app.use(
  express.json({
    limit: '512kb',
    verify: (req, _res, buf) => {
      const url = (req as Request).originalUrl || '';
      if (url.startsWith('/api/billing/webhook') || url.startsWith('/api/billing/play-rtdn-webhook')) {
        (req as RawBodyRequest).rawBody = Buffer.from(buf);
      }
    },
  })
);

app.post('/api/ai/analyze', requireFirebaseAuth, aiLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    if (!ai || !geminiConfig.configured) {
      res.status(503).json({
        error: 'AI budget analysis is temporarily unavailable right now.',
      });
      return;
    }

    const body = req.body ?? {};
    const rawExpenses = Array.isArray(body.expenses) ? (body.expenses as ExpenseInput[]) : [];
    const monthlyBudget = Number(body.monthlyBudget) > 0 ? Number(body.monthlyBudget) : 0;
    const totalIncome = Number(body.totalIncome) > 0 ? Number(body.totalIncome) : 0;
    const monthLabel = typeof body.monthLabel === 'string' ? body.monthLabel.slice(0, 40) : 'this month';
    const currency = typeof body.currency === 'string' ? body.currency.slice(0, 8) : 'INR';
    const style = body.style === 'hinglish' ? 'hinglish' : 'english';

    const cleanExpenses = rawExpenses
      .slice(0, 200)
      .map((e) => ({
        category: typeof e.category === 'string' ? e.category.trim().slice(0, 40) : 'Other',
        amount: Number(e.amount),
        note: typeof e.note === 'string' ? e.note.trim().slice(0, 80) : '',
      }))
      .filter((e) => Number.isFinite(e.amount) && e.amount > 0);

    if (cleanExpenses.length === 0) {
      res.status(400).json({ error: 'Add at least one expense to analyze this month.' });
      return;
    }

    const byCategory: Record<string, number> = {};
    let totalSpent = 0;
    for (const item of cleanExpenses) {
      byCategory[item.category] = (byCategory[item.category] || 0) + item.amount;
      totalSpent += item.amount;
    }

    const budgetBase = monthlyBudget > 0 ? monthlyBudget : totalIncome > 0 ? totalIncome : totalSpent;
    const categorySummary = Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, amt]) => {
        const spendPct = totalSpent > 0 ? ((amt / totalSpent) * 100).toFixed(1) : '0';
        const budgetPct = budgetBase > 0 ? ((amt / budgetBase) * 100).toFixed(1) : '0';
        return `- ${cat}: ₹${Math.round(amt).toLocaleString('en-IN')} (${spendPct}% of total spend, ${budgetPct}% of budget)`;
      })
      .join('\n');

    const over30 = Object.entries(byCategory)
      .filter(([, amt]) => budgetBase > 0 && amt / budgetBase > 0.3)
      .map(([cat, amt]) => `${cat} (${((amt / budgetBase) * 100).toFixed(0)}%)`);

    const userPrompt = [
      `Month: ${monthLabel}`,
      `Currency displayed in app: ${currency} (format figures in ₹ / INR)`,
      `Total Income: ₹${Math.round(totalIncome).toLocaleString('en-IN')}`,
      `Monthly Budget: ₹${Math.round(budgetBase).toLocaleString('en-IN')}`,
      `Total Spent: ₹${Math.round(totalSpent).toLocaleString('en-IN')}`,
      `Categories above 30% of budget: ${over30.length > 0 ? over30.join(', ') : 'None'}`,
      `Category breakdown:`,
      categorySummary,
      `Sample notes: ${cleanExpenses.slice(0, 12).map((e) => `${e.note || e.category} (₹${Math.round(e.amount)})`).join(', ')}`,
      `Language preference: ${style === 'hinglish' ? 'Friendly simple Hinglish (Roman Hindi + English)' : 'Friendly simple Indian English'}`,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: geminiConfig.model,
      system_instruction: SYSTEM_INSTRUCTION,
      input: userPrompt,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const text = interaction.output_text?.trim();
    if (!text) {
      res.status(502).json({ error: 'Assistant returned an empty response. Please try again.' });
      return;
    }

    res.json({
      analysis: text,
      over30Categories: over30,
      totalSpent: Math.round(totalSpent),
    });
  } catch (err) {
    const safeErr = mapGeminiError(err, 'Could not generate insights right now. Please try again.');
    console.error(`[AI analyze] errorCode=${safeErr.errorCode} status=${safeErr.httpStatus}`);
    res.status(safeErr.httpStatus).json({
      error: safeErr.message,
      errorCode: safeErr.errorCode,
    });
  }
});

// Server-side Gemini Receipt OCR (image -> structured transaction draft)
app.post('/api/ai/scan-receipt', requireFirebaseAuth, aiLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    if (!ai || !geminiConfig.configured) {
      res.status(503).json({
        error: 'Receipt scanning is temporarily unavailable right now.',
      });
      return;
    }

    const body = req.body ?? {};
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
    const base64Data = typeof body.data === 'string' ? body.data.trim() : '';
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];

    if (!allowedMimes.includes(mimeType)) {
      res.status(400).json({ error: 'Upload a valid JPG, PNG, or WebP receipt image.' });
      return;
    }
    if (!base64Data || base64Data.length > 5_600_000) {
      res.status(400).json({ error: 'Receipt image is missing or too large (max ~4 MB).' });
      return;
    }

    const receiptSchema = {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Total final bill amount paid' },
        merchant: { type: 'string', description: 'Store or vendor name' },
        date: { type: 'string', description: 'ISO date YYYY-MM-DD if visible, otherwise empty string' },
        category: {
          type: 'string',
          enum: [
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
          ],
        },
        paymentMode: { type: 'string', enum: ['UPI', 'Cash', 'Card', 'Bank', 'Other'] },
        receiptRef: { type: 'string', description: 'Invoice/receipt number or UPI ref if visible' },
        note: { type: 'string', description: 'Short concise description of items or bill' },
      },
      required: ['amount', 'category', 'paymentMode', 'note'],
    };

    const interaction = await ai.interactions.create({
      model: geminiConfig.model,
      input: [
        { type: 'image', mime_type: mimeType, data: base64Data },
        {
          type: 'text',
          text: 'Extract the final total paid, merchant name, date (YYYY-MM-DD if legible), best matching household category, payment mode, receipt/invoice number, and a short concise note from this receipt image. Return valid JSON matching the schema.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: receiptSchema,
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const rawText = interaction.output_text?.trim() || '{}';
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      res.status(502).json({ error: 'Could not parse receipt details. Try a clearer photo.' });
      return;
    }

    const amount = Number(parsed.amount);
    const dateStr = typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : '';
    res.json({
      amount: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null,
      merchant: typeof parsed.merchant === 'string' ? parsed.merchant.slice(0, 60) : '',
      date: dateStr,
      category: typeof parsed.category === 'string' ? parsed.category : 'Other',
      paymentMode: typeof parsed.paymentMode === 'string' ? parsed.paymentMode : 'UPI',
      receiptRef: typeof parsed.receiptRef === 'string' ? parsed.receiptRef.slice(0, 100) : '',
      note:
        typeof parsed.note === 'string' && parsed.note.trim()
          ? parsed.note.trim().slice(0, 180)
          : typeof parsed.merchant === 'string'
          ? parsed.merchant.slice(0, 180)
          : 'Scanned receipt',
    });
  } catch (err) {
    const safeErr = mapGeminiError(
      err,
      'Could not scan receipt right now. Please try again or enter manually.'
    );
    console.error(`[AI scan-receipt] errorCode=${safeErr.errorCode} status=${safeErr.httpStatus}`);
    res.status(safeErr.httpStatus).json({
      error: safeErr.message,
      errorCode: safeErr.errorCode,
    });
  }
});

// Safe non-secret readiness check (never exposes API keys, secrets, or project IDs)
app.get('/api/health', (_req: Request, res: Response) => {
  const playConfigured = Boolean(
    process.env.GOOGLE_PLAY_PACKAGE_NAME && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
  );
  const store = getActiveBillingStore();
  res.json({
    ok: Boolean(firebaseProjectId),
    environment: isProdFirebaseBackend ? 'production' : 'development',
    firebaseConfigured: Boolean(firebaseProjectId),
    googlePlayConfigured: playConfigured,
    webCheckoutConfigured: false,
    durableBillingReady: Boolean(store?.durable),
    accountDeletionReady: Boolean(adminServices.enabled && adminServices.db && adminServices.auth),
    geminiConfigured: geminiConfig.configured,
    geminiAuthMode: geminiConfig.mode,
  });
});

// Secure server-side account deletion (requires fresh Google sign-in + explicit confirmation)
app.post('/api/account/delete', requireFirebaseAuth, accountDeleteLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid || '';
    const validation = validateAccountDeletionRequest({
      uid,
      confirmPhrase: req.body?.confirm,
      authTimeSec: req.authTimeSec,
    });
    if (!validation.ok) {
      res.status(validation.httpStatus).json({
        deleted: false,
        errorCode: validation.errorCode,
        error: validation.error,
      });
      return;
    }

    if (!adminServices.enabled || !adminServices.db || !adminServices.auth) {
      res.status(503).json({
        deleted: false,
        errorCode: 'ADMIN_SDK_UNAVAILABLE',
        error: 'Server-side account deletion is only enabled on the production Cloud Run backend with Firebase Admin ADC.',
      });
      return;
    }

    // Check token revocation server-side before destructive deletion
    if (req.authIdToken) {
      try {
        await adminServices.auth.verifyIdToken(req.authIdToken, true);
      } catch {
        res.status(401).json({
          deleted: false,
          errorCode: 'TOKEN_REVOKED',
          error: 'Your session has been revoked or expired. Please sign in again.',
        });
        return;
      }
    }

    const result = await executeServerAccountDeletion({
      adminDb: adminServices.db,
      adminAuth: adminServices.auth,
      uid,
    });
    if (!result.ok) {
      res.status(result.httpStatus).json({
        deleted: false,
        errorCode: result.errorCode,
        error: result.error,
      });
      return;
    }

    res.json({
      deleted: true,
      deletedHouseholds: result.deletedHouseholds,
      leftHouseholds: result.leftHouseholds,
      deletedPrivateEntries: result.deletedPrivateEntries,
      authDeleted: result.authDeleted,
    });
  } catch (err) {
    console.error('Account deletion error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({
      deleted: false,
      error: 'Could not complete account deletion right now. Please try again or contact support.',
    });
  }
});

// Configurable server-side subscription catalog (proposed catalog; Play Console creates live offers & prices)
app.get('/api/billing/plans', plansLimiter, (_req: Request, res: Response) => {
  const pkg = (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim();
  const playConfigured = Boolean(
    pkg && isValidAndroidPackageName(pkg) && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
  );
  const store = getActiveBillingStore();
  res.json({
    platform: SUPPORTED_BILLING_PLATFORM,
    trialDays: FREE_TRIAL_DAYS,
    trialPeriod: FREE_TRIAL_ISO_PERIOD,
    familyProMaxMembers: FAMILY_PRO_MAX_MEMBERS,
    pricingSource: 'proposed_catalog',
    playConsoleProductsCreated: false,
    playConsoleTrialConfigured: false,
    googlePlayPackageName: playConfigured ? pkg : null,
    googlePlayConfigured: playConfigured,
    webCheckoutConfigured: false,
    durableEntitlementStore: Boolean(store?.durable),
    entitlementStoreMode: store?.mode ?? 'unavailable',
    plans: [PLAN_CATALOG.free, PLAN_CATALOG.premium, PLAN_CATALOG.family_pro],
  });
});

// Authoritative server-side subscription status check (never exposes purchase tokens or secrets)
app.get('/api/billing/status', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid || '';
    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ error: 'Valid signed-in user required.' });
      return;
    }
    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({
        error: 'Durable production entitlement store is unavailable.',
        durableEntitlementStore: false,
        entitlementStoreMode: 'unavailable',
      });
      return;
    }
    const pkg = (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim();
    const playConfigured = Boolean(
      pkg && isValidAndroidPackageName(pkg) && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
    );
    const record = await store.getEntitlement(uid);
    const trialEligible = isUserEligibleForFreeTrial(record);

    if (!record) {
      res.json({
        platform: SUPPORTED_BILLING_PLATFORM,
        trialDays: FREE_TRIAL_DAYS,
        trialEligible,
        hasUsedFreeTrial: false,
        hasServerEntitlement: false,
        googlePlayConfigured: playConfigured,
        durableEntitlementStore: store.durable,
        entitlementStoreMode: store.mode,
        entitlement: null,
      });
      return;
    }

    res.json({
      platform: SUPPORTED_BILLING_PLATFORM,
      trialDays: FREE_TRIAL_DAYS,
      trialEligible,
      hasUsedFreeTrial: record.hasUsedFreeTrial,
      hasServerEntitlement: true,
      googlePlayConfigured: playConfigured,
      durableEntitlementStore: store.durable,
      entitlementStoreMode: store.mode,
      entitlement: {
        userId: record.userId,
        householdId: record.householdId,
        platform: record.platform,
        productId: record.productId,
        basePlanId: record.basePlanId,
        offerId: record.offerId,
        plan: record.plan,
        status: record.status,
        isTrial: record.isTrial,
        hasUsedFreeTrial: record.hasUsedFreeTrial,
        latestOrderId: record.latestOrderId,
        startTimeMs: record.startTimeMs,
        expiryTimeMs: record.expiryTimeMs,
        renewalStatus: record.renewalStatus,
        autoRenewEnabled: record.autoRenewEnabled,
        lastVerifiedAtMs: record.lastVerifiedAtMs,
        verificationSource: record.verificationSource,
        isTestPurchase: record.isTestPurchase,
      },
    });
  } catch (err) {
    console.error('Billing status error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Could not read subscription status.' });
  }
});

// Google Play Billing backend purchase verification endpoint (NEVER grants entitlement from client state alone)
app.post('/api/billing/verify-play-purchase', requireFirebaseAuth, billingVerifyLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body ?? {};
    const uid = req.authUid || '';
    const packageName = typeof body.packageName === 'string' ? body.packageName.trim() : '';
    const productId = typeof body.productId === 'string' ? body.productId.trim() : '';
    const purchaseToken = typeof body.purchaseToken === 'string' ? body.purchaseToken.trim() : '';
    const householdId = typeof body.householdId === 'string' ? body.householdId.trim() : null;

    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ error: 'Valid signed-in user required.' });
      return;
    }
    const allowedProducts = [PLAN_CATALOG.premium.productId, PLAN_CATALOG.family_pro.productId];
    if (!allowedProducts.includes(productId)) {
      res.status(400).json({ error: 'Invalid Google Play subscription product ID.' });
      return;
    }
    if (!purchaseToken || purchaseToken.length < 12 || purchaseToken.length > 2048) {
      res.status(400).json({ error: 'Valid Google Play purchaseToken is required.' });
      return;
    }
    if (householdId && !isValidFirestoreDocId(householdId)) {
      res.status(400).json({ error: 'Invalid householdId format.' });
      return;
    }

    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({
        verified: false,
        configured: false,
        entitlementPersisted: false,
        entitlementStoreMode: 'unavailable',
        error: 'Durable production entitlement store is unavailable. No entitlement was granted.',
      });
      return;
    }

    const expectedPackage = (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim();
    const serviceAccountJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;

    if (!expectedPackage || !isValidAndroidPackageName(expectedPackage) || !serviceAccountJson) {
      res.status(503).json({
        verified: false,
        configured: false,
        entitlementPersisted: false,
        entitlementStoreMode: store.mode,
        error:
          'Google Play Billing verification requires valid GOOGLE_PLAY_PACKAGE_NAME and GOOGLE_PLAY_SERVICE_ACCOUNT_JSON on the server. No entitlement was granted.',
      });
      return;
    }

    if (packageName && packageName !== expectedPackage) {
      res.status(400).json({ verified: false, errorCode: 'PACKAGE_MISMATCH', error: 'Package name mismatch.' });
      return;
    }

    // Check purchase token uniqueness (SHA-256 hash never exposes raw token)
    const tokenHash = hashSha256(purchaseToken);
    const existingOwner = await store.getTokenOwner(tokenHash);
    if (existingOwner && existingOwner !== uid) {
      res.status(409).json({
        verified: false,
        errorCode: 'TOKEN_ALREADY_CLAIMED',
        error: 'This purchase token is already linked to another account.',
      });
      return;
    }

    // Real authoritative server-side verification with Google Play Developer API subscriptionsv2.get
    const playPayload = await fetchPlaySubscriptionV2(expectedPackage, purchaseToken, serviceAccountJson);
    const nowMs = Date.now();
    const previousRecord = await store.getEntitlement(uid);
    const evaluation = evaluatePlaySubscription(playPayload, productId, uid, nowMs);

    // Block repeat free-trial redemptions on the same GharKhata account
    if (evaluation.ok && evaluation.isTrial && previousRecord?.hasUsedFreeTrial && previousRecord.purchaseTokenHash !== tokenHash) {
      res.status(409).json({
        verified: false,
        errorCode: 'TRIAL_ALREADY_USED',
        trialEligible: false,
        error: 'This account has already used its 7-day free trial. Please continue with the paid annual base plan in Google Play.',
      });
      return;
    }

    if (!evaluation.ok) {
      const record = buildEntitlementRecord({
        uid,
        householdId,
        tokenHash: existingOwner === uid ? tokenHash : null,
        evaluation,
        source: 'google_play_api_v3',
        previous: previousRecord,
        nowMs,
      });
      if (existingOwner === uid) {
        await store.saveEntitlement(record);
      }
      res.status(evaluation.httpStatus).json({
        verified: false,
        errorCode: evaluation.errorCode,
        subscriptionState: evaluation.subscriptionState,
        status: evaluation.status,
        isTrial: evaluation.isTrial,
        offerId: evaluation.offerId,
        basePlanId: evaluation.basePlanId,
        renewalStatus: evaluation.renewalStatus,
        mappedPlan: evaluation.mappedPlan,
        expiryTimeMs: evaluation.expiryTimeMs,
        entitlementPersisted: false,
        entitlementStoreMode: store.mode,
        error: evaluation.error,
      });
      return;
    }

    const claim = await store.claimOrVerifyToken(tokenHash, uid, productId);
    if (!claim.allowed) {
      res.status(409).json({
        verified: false,
        errorCode: 'TOKEN_ALREADY_CLAIMED',
        error: 'This purchase token is already linked to another account.',
      });
      return;
    }

    // Server-side acknowledgement for initial unacknowledged active/trial purchases
    let acknowledged = false;
    if (evaluation.needsAcknowledgement) {
      await acknowledgePlaySubscription(expectedPackage, productId, purchaseToken, serviceAccountJson);
      acknowledged = true;
    }

    const record = buildEntitlementRecord({
      uid,
      householdId,
      tokenHash,
      evaluation,
      source: 'google_play_api_v3',
      previous: previousRecord,
      nowMs,
    });
    await store.saveEntitlement(record);

    res.json({
      verified: true,
      acknowledged,
      platform: record.platform,
      status: record.status,
      subscriptionState: evaluation.subscriptionState,
      productId: record.productId,
      basePlanId: record.basePlanId,
      offerId: record.offerId,
      isTrial: record.isTrial,
      hasUsedFreeTrial: record.hasUsedFreeTrial,
      mappedPlan: record.plan,
      householdId: record.householdId,
      startTimeMs: record.startTimeMs,
      expiryTimeMs: record.expiryTimeMs,
      renewalStatus: record.renewalStatus,
      autoRenewEnabled: record.autoRenewEnabled,
      accountBound: evaluation.accountBound,
      latestOrderId: record.latestOrderId,
      lastVerifiedAtMs: record.lastVerifiedAtMs,
      verificationSource: record.verificationSource,
      isTestPurchase: record.isTestPurchase,
      entitlementPersisted: store.durable,
      entitlementStoreMode: store.mode,
    });
  } catch (err) {
    console.error('Play verification error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ verified: false, error: 'Purchase verification failed.' });
  }
});

// Restore Purchases endpoint for Android Play Billing Library queryPurchasesAsync()
app.post('/api/billing/restore-purchases', requireFirebaseAuth, billingVerifyLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid || '';
    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ error: 'Valid signed-in user required.' });
      return;
    }

    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({
        restored: false,
        configured: false,
        error: 'Durable production entitlement store is unavailable.',
      });
      return;
    }

    const expectedPackage = (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim();
    const serviceAccountJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    if (!expectedPackage || !isValidAndroidPackageName(expectedPackage) || !serviceAccountJson) {
      res.status(503).json({
        restored: false,
        configured: false,
        error:
          'Google Play Billing restore requires valid GOOGLE_PLAY_PACKAGE_NAME and GOOGLE_PLAY_SERVICE_ACCOUNT_JSON on the server. No entitlement was granted.',
      });
      return;
    }

    const body = req.body ?? {};
    const householdId = typeof body.householdId === 'string' && isValidFirestoreDocId(body.householdId.trim())
      ? body.householdId.trim()
      : null;
    const rawPurchases = Array.isArray(body.purchases) ? body.purchases.slice(0, 10) : [];
    if (rawPurchases.length === 0) {
      res.status(400).json({
        restored: false,
        error: 'No Google Play purchases were provided to restore.',
      });
      return;
    }

    const allowedProducts = new Set<string>([PLAN_CATALOG.premium.productId, PLAN_CATALOG.family_pro.productId]);
    const validCandidates: Array<{ evalResult: EvaluatedPlayEntitlement; token: string; tokenHash: string }> = [];
    const rejected: Array<{ productId: string; errorCode: string }> = [];
    const nowMs = Date.now();

    for (const item of rawPurchases) {
      const productId = typeof item?.productId === 'string' ? item.productId.trim() : '';
      const purchaseToken = typeof item?.purchaseToken === 'string' ? item.purchaseToken.trim() : '';
      if (!allowedProducts.has(productId) || purchaseToken.length < 12 || purchaseToken.length > 2048) {
        rejected.push({ productId: productId.slice(0, 80), errorCode: 'INVALID_ITEM' });
        continue;
      }

      const tokenHash = hashSha256(purchaseToken);
      const owner = await store.getTokenOwner(tokenHash);
      if (owner && owner !== uid) {
        rejected.push({ productId, errorCode: 'TOKEN_ALREADY_CLAIMED' });
        continue;
      }

      const playPayload = await fetchPlaySubscriptionV2(expectedPackage, purchaseToken, serviceAccountJson);
      const evalResult = evaluatePlaySubscription(playPayload, productId, uid, nowMs);
      if (evalResult.ok) {
        validCandidates.push({ evalResult, token: purchaseToken, tokenHash });
      } else {
        rejected.push({ productId, errorCode: evalResult.errorCode || 'NOT_ACTIVE' });
      }
    }

    const bestEval = selectBestEntitlement(validCandidates.map((c) => c.evalResult));
    if (!bestEval) {
      res.status(404).json({
        restored: false,
        rejected,
        error: 'No active eligible GharKhata subscription was found for this Google account.',
      });
      return;
    }

    const winner = validCandidates.find((c) => c.evalResult === bestEval)!;
    const claim = await store.claimOrVerifyToken(winner.tokenHash, uid, bestEval.productId);
    if (!claim.allowed) {
      res.status(409).json({
        restored: false,
        errorCode: 'TOKEN_ALREADY_CLAIMED',
        error: 'This purchase token is already linked to another account.',
      });
      return;
    }

    let acknowledged = false;
    if (bestEval.needsAcknowledgement && bestEval.productId) {
      await acknowledgePlaySubscription(expectedPackage, bestEval.productId, winner.token, serviceAccountJson);
      acknowledged = true;
    }

    const previousRecord = await store.getEntitlement(uid);
    const record = buildEntitlementRecord({
      uid,
      householdId,
      tokenHash: winner.tokenHash,
      evaluation: bestEval,
      source: 'google_play_api_v3',
      previous: previousRecord,
      nowMs,
    });
    await store.saveEntitlement(record);

    res.json({
      restored: true,
      acknowledged,
      platform: record.platform,
      status: record.status,
      productId: record.productId,
      basePlanId: record.basePlanId,
      offerId: record.offerId,
      isTrial: record.isTrial,
      hasUsedFreeTrial: record.hasUsedFreeTrial,
      mappedPlan: record.plan,
      startTimeMs: record.startTimeMs,
      expiryTimeMs: record.expiryTimeMs,
      renewalStatus: record.renewalStatus,
      autoRenewEnabled: record.autoRenewEnabled,
      latestOrderId: record.latestOrderId,
      lastVerifiedAtMs: record.lastVerifiedAtMs,
      verificationSource: record.verificationSource,
      entitlementPersisted: store.durable,
      entitlementStoreMode: store.mode,
      rejected,
    });
  } catch (err) {
    console.error('Play restore error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ restored: false, error: 'Could not restore purchases right now.' });
  }
});

// Google Play Real-Time Developer Notifications (RTDN) Pub/Sub push webhook
app.post('/api/billing/play-rtdn-webhook', async (req: RawBodyRequest, res: Response) => {
  try {
    const rtdnToken = process.env.GOOGLE_PLAY_RTDN_TOKEN;
    if (!rtdnToken) {
      res.status(503).json({ error: 'GOOGLE_PLAY_RTDN_TOKEN is not configured.' });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const customToken = typeof req.headers['x-rtdn-token'] === 'string' ? req.headers['x-rtdn-token'] : '';
    const provided = customToken || (authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '');

    if (!timingSafeStringEqual(provided, rtdnToken)) {
      res.status(401).json({ error: 'Unauthorized RTDN notification.' });
      return;
    }

    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({ error: 'Durable production entitlement store is unavailable.' });
      return;
    }

    const messageId = typeof req.body?.message?.messageId === 'string' ? req.body.message.messageId.trim() : '';
    const messageData = req.body?.message?.data;
    if (!messageId || typeof messageData !== 'string') {
      res.status(400).json({ error: 'Missing Pub/Sub message.messageId or message.data.' });
      return;
    }

    let decoded: Record<string, unknown> = {};
    try {
      decoded = JSON.parse(Buffer.from(messageData, 'base64').toString('utf8')) as Record<string, unknown>;
    } catch {
      res.status(400).json({ error: 'Invalid base64 JSON in message.data.' });
      return;
    }

    const expectedPackage = (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim();
    const eventPackage = typeof decoded.packageName === 'string' ? decoded.packageName.trim() : '';
    if (expectedPackage && eventPackage && eventPackage !== expectedPackage) {
      res.status(400).json({ error: 'RTDN packageName mismatch.' });
      return;
    }

    const subNote = decoded.subscriptionNotification as
      | { notificationType?: number; subscriptionId?: string; purchaseToken?: string }
      | undefined;
    const typeNum = Number(subNote?.notificationType || 0);

    // Deduplicate replayed Pub/Sub notifications atomically in durable Firestore (or dev memory)
    if (!(await store.checkAndMarkRtdnMessage(messageId, 'google_play_rtdn', typeNum))) {
      res.json({ received: true, duplicate: true, messageId });
      return;
    }

    if (decoded.testNotification) {
      res.json({ received: true, duplicate: false, messageId, testNotification: true });
      return;
    }

    const subscriptionId = typeof subNote?.subscriptionId === 'string' ? subNote.subscriptionId.slice(0, 120) : '';
    const purchaseToken = typeof subNote?.purchaseToken === 'string' ? subNote.purchaseToken.trim() : '';
    const lifecycle = PLAY_RTDN_LIFECYCLE_MAP[typeNum] ?? { status: 'UNKNOWN', mappedPlan: null };

    // Re-fetch authoritative state from Google Play Developer API when credentials & token are present
    const serviceAccountJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    let authoritativeState: string | null = null;
    let mappedPlan = lifecycle.mappedPlan;
    let ownerUpdated = false;

    if (expectedPackage && isValidAndroidPackageName(expectedPackage) && serviceAccountJson && purchaseToken && subscriptionId) {
      const playPayload = await fetchPlaySubscriptionV2(expectedPackage, purchaseToken, serviceAccountJson);
      const tokenHash = hashSha256(purchaseToken);
      const ownerUid = (await store.getTokenOwner(tokenHash)) || '';
      const nowMs = Date.now();
      const evalResult = evaluatePlaySubscription(playPayload, subscriptionId, ownerUid || 'rtdn_lookup', nowMs);
      authoritativeState = evalResult.subscriptionState;
      mappedPlan = evalResult.mappedPlan;
      if (ownerUid && ownerUid !== 'deleted_account') {
        const previous = await store.getEntitlement(ownerUid);
        await store.saveEntitlement(
          buildEntitlementRecord({
            uid: ownerUid,
            householdId: previous?.householdId || null,
            tokenHash,
            evaluation: evalResult,
            source: 'google_play_rtdn',
            previous,
            nowMs,
          })
        );
        ownerUpdated = true;
      }
    }

    res.json({
      received: true,
      duplicate: false,
      messageId,
      subscriptionId,
      notificationType: typeNum,
      lifecycleStatus: lifecycle.status,
      authoritativeState,
      mappedPlan,
      ownerUpdated,
      entitlementPersisted: store.durable,
      entitlementStoreMode: store.mode,
    });
  } catch (err) {
    console.error('Play RTDN webhook error:', err instanceof Error ? err.message : 'unknown');
    res.status(400).json({ error: 'Invalid RTDN request.' });
  }
});

// Android-only Google Play Billing notice (never simulates web checkout or fake free trial)
app.post('/api/billing/create-checkout', requireFirebaseAuth, billingVerifyLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body ?? {};
    const requestedPlanId = typeof body.planId === 'string' ? body.planId.trim() : 'family_pro';
    const uid = req.authUid || '';

    if (requestedPlanId !== 'premium' && requestedPlanId !== 'family_pro') {
      res.status(400).json({ error: 'Unsupported subscription plan selected.' });
      return;
    }
    const planKey: 'premium' | 'family_pro' = requestedPlanId;
    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ error: 'Please sign in before starting a subscription.' });
      return;
    }

    const plan = PLAN_CATALOG[planKey];
    res.json({
      mode: 'android_google_play_only',
      configured: false,
      checkoutUrl: null,
      plan,
      message: `${plan.name} (7-day free trial for eligible new customers, then ₹${plan.prices.INR}/year auto-renewing) is billed exclusively through Google Play on Android. No payment was charged, no trial was started, and no entitlement was granted.`,
    });
  } catch (err) {
    console.error('Billing checkout error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Could not prepare subscription request. Please try again.' });
  }
});

// Web payment webhook remains disabled (Android Google Play Billing is the only intended payment method)
app.post('/api/billing/webhook', (req: RawBodyRequest, res: Response) => {
  try {
    const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!webhookSecret || webhookSecret === 'MY_PAYMENT_WEBHOOK_SECRET') {
      res.status(503).json({
        error: 'Web checkout is disabled. Android Google Play Billing is the only supported payment method.',
      });
      return;
    }

    const signatureHeader =
      (typeof req.headers['x-webhook-signature'] === 'string' && req.headers['x-webhook-signature']) ||
      (typeof req.headers['x-razorpay-signature'] === 'string' && req.headers['x-razorpay-signature']) ||
      '';

    if (!signatureHeader || !req.rawBody) {
      res.status(401).json({ error: 'Missing webhook signature or payload.' });
      return;
    }

    const expectedSig = crypto
      .createHmac('sha256', webhookSecret)
      .update(req.rawBody)
      .digest('hex');

    const providedBuf = Buffer.from(signatureHeader, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const payload = req.body ?? {};
    const eventType = typeof payload.event === 'string' ? payload.event : 'unknown';
    const subscriptionId =
      typeof payload.subscriptionId === 'string' ? payload.subscriptionId.slice(0, 120) : '';

    const nextPlanMap: Record<string, 'active' | 'canceled' | 'expired'> = {
      'subscription.activated': 'active',
      'subscription.charged': 'active',
      'subscription.cancelled': 'canceled',
      'subscription.halted': 'expired',
    };

    res.json({
      received: true,
      event: eventType,
      subscriptionId,
      mappedPlan: nextPlanMap[eventType] ?? null,
    });
  } catch (err) {
    console.error('Billing webhook error:', err);
    res.status(400).json({ error: 'Invalid webhook request.' });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Vite 8 injects /@vite/client and unconditionally calls transport.connect()
    // toward port 24678 even when server.ws === false and server.hmr === false.
    // Disable only the dead WebSocket connect call so styles/exports keep working.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        const connectTarget = 'transport.connect(createHMRHandler(handleMessage));';
        if (!result?.code || !result.code.includes(connectTarget)) {
          return next();
        }
        const patched = result.code
          .replace(
            connectTarget,
            '/* HMR WebSocket disabled in middleware mode */ 0;'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(patched);
      } catch {
        return next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('*', (_req, res) => {
        res.status(404).json({ error: 'Not found.' });
      });
    }
  }

  if (isProd && !firebaseProjectId) {
    console.warn('Warning: FIREBASE_PROJECT_ID is not set. Protected /api/* endpoints will return 503.');
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`GharKhata server running on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}. Closing GharKhata server gracefully...`);
    const forceTimer = setTimeout(() => {
      console.error('Graceful shutdown timed out; exiting.');
      process.exit(1);
    }, 9000);
    forceTimer.unref();
    server.close((err) => {
      clearTimeout(forceTimer);
      if (err) {
        console.error('Error closing server:', err.message);
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer();
