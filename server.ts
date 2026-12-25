import 'dotenv/config';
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
  selectBestEntitlement,
  SUPPORTED_BILLING_PLATFORM,
  verifyFirebaseIdToken,
} from './server/billingSecurity.ts';
import {
  type AuthedRequest,
  createRequireFirebaseAuth,
} from './server/authMiddleware.ts';
import {
  createDisabledWebWebhookHandler,
  createPlayRtdnWebhookHandler,
} from './server/billingWebhooks.ts';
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
  createGeminiV1BetaClient,
  mapGeminiError,
  resolveGeminiBackendConfig,
} from './server/geminiConfig.ts';
import { evaluateExpenseDecision } from './server/decisionService.ts';
import {
  cancelRazorpaySubscriptionApi,
  computeRazorpayTrialStartAtSec,
  createRazorpaySubscriptionApi,
  createRazorpayWebhookHandler,
  evaluateRazorpaySubscription,
  fetchRazorpaySubscriptionApi,
  isValidRazorpayId,
  makeRazorpayTokenHash,
  RAZORPAY_BILLING_PLATFORM,
  resolveRazorpayConfig,
  verifyRazorpayPaymentSignature,
} from './server/razorpayBilling.ts';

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

function getRazorpayConfig() {
  return resolveRazorpayConfig({
    enabled: process.env.RAZORPAY_ENABLED,
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
    premiumPlanId: process.env.RAZORPAY_PLAN_ID_PREMIUM_ANNUAL,
    familyProPlanId: process.env.RAZORPAY_PLAN_ID_FAMILY_PRO_ANNUAL,
    trialDays: process.env.RAZORPAY_TRIAL_DAYS,
  });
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

const requireFirebaseAuth = createRequireFirebaseAuth({
  getIsProdFirebaseBackend: () => isProdFirebaseBackend,
  getFirebaseProjectId: () => firebaseProjectId,
  getAdminAuth: () => adminServices.auth,
  isAdminEnabled: () => adminServices.enabled,
  verifyDevIdToken: verifyFirebaseIdToken,
});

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
const decisionsAi = createGeminiV1BetaClient(geminiConfig);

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
      'Voice entry & receipt OCR',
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
// Raw-body Razorpay webhook MUST be mounted BEFORE global express.json() so HMAC-SHA256
// verifies against the exact unparsed bytes from Razorpay.
app.post(
  '/api/billing/razorpay/webhook',
  express.raw({ type: 'application/json', limit: '256kb' }),
  createRazorpayWebhookHandler({
    getConfig: getRazorpayConfig,
    getStore: getActiveBillingStore,
  })
);
app.use('/api/ai/scan-receipt', express.json({ limit: '6mb' }));
app.use(express.json({ limit: '512kb' }));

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

// Server-side Gemini Decisions API (sort category/type, essentiality probability, review priority rubric)
app.post('/api/ai/decide-expense', requireFirebaseAuth, aiLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    if (!decisionsAi || !geminiConfig.configured) {
      res.status(503).json({
        error: 'Smart sorting is temporarily unavailable right now.',
        errorCode: 'AI_UNAVAILABLE',
      });
      return;
    }

    const body = req.body ?? {};
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > 500) {
      res.status(400).json({
        error: 'Enter a short note (1–500 characters) to sort and check.',
      });
      return;
    }

    const rawAmount = body.amount;
    const amount =
      typeof rawAmount === 'number' && Number.isFinite(rawAmount) && rawAmount > 0
        ? rawAmount
        : typeof rawAmount === 'string' && rawAmount.trim() && Number.isFinite(Number(rawAmount)) && Number(rawAmount) > 0
        ? Number(rawAmount)
        : null;
    const currency =
      typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency.trim())
        ? body.currency.trim()
        : 'INR';
    const typeHint: 'expense' | 'income' = body.typeHint === 'income' ? 'income' : 'expense';
    const customCategories = Array.isArray(body.customCategories)
      ? body.customCategories.filter((c: unknown): c is string => typeof c === 'string').slice(0, 12)
      : [];

    const result = await evaluateExpenseDecision(decisionsAi, {
      note,
      amount,
      currency,
      typeHint,
      customCategories,
    });
    res.json(result);
  } catch (err) {
    const errWithStatus = err as Error & { status?: number };
    const safeErr = mapGeminiError(
      err,
      'Could not evaluate this entry right now. Please try again.'
    );
    const httpStatus =
      typeof errWithStatus.status === 'number' && errWithStatus.status === 400
        ? 400
        : safeErr.httpStatus;
    console.error(`[AI decide-expense] errorCode=${safeErr.errorCode} status=${httpStatus}`);
    res.status(httpStatus).json({
      error: httpStatus === 400 ? errWithStatus.message : safeErr.message,
      errorCode: httpStatus === 400 ? 'DECISION_BLOCKED' : safeErr.errorCode,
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

    const rzpCfg = getRazorpayConfig();
    const result = await executeServerAccountDeletion({
      adminDb: adminServices.db,
      adminAuth: adminServices.auth,
      uid,
      cancelActiveRazorpaySubscription: rzpCfg.configured
        ? async (subscriptionId: string) => {
            await cancelRazorpaySubscriptionApi({
              keyId: rzpCfg.keyId,
              keySecret: rzpCfg.keySecret,
              subscriptionId,
              cancelAtCycleEnd: false,
            });
          }
        : undefined,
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
  const rzpCfg = getRazorpayConfig();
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
    razorpayEnabled: rzpCfg.enabled,
    razorpayConfigured: rzpCfg.configured,
    webCheckoutConfigured: rzpCfg.configured,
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

    if (householdId && store.durable && typeof store.verifyHouseholdMembership === 'function') {
      const isMember = await store.verifyHouseholdMembership(uid, householdId);
      if (!isMember) {
        res.status(403).json({
          verified: false,
          errorCode: 'HOUSEHOLD_ACCESS_DENIED',
          error: 'You do not have access to the specified household.',
        });
        return;
      }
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
// Enforces Google-signed OIDC JWT verification (RS256), exact packageName match,
// atomic Firestore message deduplication, and authoritative Play Developer API lookup.
app.post(
  '/api/billing/play-rtdn-webhook',
  createPlayRtdnWebhookHandler({
    getEnv: () => ({
      isProduction: isProdFirebaseBackend || isProd,
      oidcAudience: process.env.GOOGLE_PLAY_RTDN_OIDC_AUDIENCE,
      oidcServiceAccountEmail: process.env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL,
      legacyStaticToken: process.env.GOOGLE_PLAY_RTDN_TOKEN,
      allowLegacyStaticToken: process.env.GOOGLE_PLAY_RTDN_ALLOW_LEGACY_TOKEN === 'true',
      expectedPackageName: process.env.GOOGLE_PLAY_PACKAGE_NAME,
      playServiceAccountJson: process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON,
    }),
    getStore: getActiveBillingStore,
    fetchPlaySubscription: fetchPlaySubscriptionV2,
  })
);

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

// ------------------------------------------------------------------
// Razorpay Subscriptions (PWA Web Billing) — strictly fail-closed until configured
// Preserves all Google Play Billing endpoints and legacy /api/billing/webhook behavior.
// ------------------------------------------------------------------
app.post('/api/billing/razorpay/create-subscription', requireFirebaseAuth, billingVerifyLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid || '';
    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ error: 'Valid signed-in user required.' });
      return;
    }

    const rzpCfg = getRazorpayConfig();
    if (!rzpCfg.configured) {
      res.status(503).json({
        configured: false,
        errorCode: 'RAZORPAY_NOT_CONFIGURED',
        error: rzpCfg.reason || 'Razorpay web billing is not configured on this server.',
      });
      return;
    }

    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({
        configured: false,
        errorCode: 'BILLING_STORE_UNAVAILABLE',
        error: 'Durable production entitlement store is unavailable.',
      });
      return;
    }

    const body = req.body ?? {};
    const rawPlanId = typeof body.planId === 'string' ? body.planId.trim() : '';
    const planKey: 'premium' | 'family_pro' | null =
      rawPlanId === 'premium' || rawPlanId === 'family_pro' ? rawPlanId : null;
    if (!planKey) {
      res.status(400).json({ error: 'Unsupported subscription plan selected.' });
      return;
    }

    const householdId = typeof body.householdId === 'string' && body.householdId.trim()
      ? body.householdId.trim()
      : null;
    if (householdId) {
      if (!isValidFirestoreDocId(householdId)) {
        res.status(400).json({ error: 'Invalid householdId format.' });
        return;
      }
      if (store.durable && typeof store.verifyHouseholdMembership === 'function') {
        const isMember = await store.verifyHouseholdMembership(uid, householdId);
        if (!isMember) {
          res.status(403).json({
            errorCode: 'HOUSEHOLD_ACCESS_DENIED',
            error: 'You do not have access to the specified household.',
          });
          return;
        }
      }
    }

    const previous = await store.getEntitlement(uid);
    const trialEligible = isUserEligibleForFreeTrial(previous);
    const startAtSec = computeRazorpayTrialStartAtSec({
      nowSec: Math.floor(Date.now() / 1000),
      trialDays: rzpCfg.trialDays,
      trialEligible,
    });

    const notes: Record<string, string> = {
      userId: uid,
      planTier: planKey,
      trialApplied: startAtSec ? 'true' : 'false',
    };
    if (householdId) {
      notes.householdId = householdId;
    }

    const sub = await createRazorpaySubscriptionApi({
      keyId: rzpCfg.keyId,
      keySecret: rzpCfg.keySecret,
      planId: rzpCfg.planIds[planKey],
      totalCount: 10,
      startAtSec,
      notes,
    });

    // Bind subscription ID hash atomically to caller UID immediately to prevent cross-account hijacking
    await store.claimOrVerifyToken(makeRazorpayTokenHash(sub.id), uid, PLAN_CATALOG[planKey].productId);

    res.json({
      configured: true,
      keyId: rzpCfg.keyId,
      subscriptionId: sub.id,
      planId: planKey,
      trialApplied: Boolean(startAtSec),
      trialDays: startAtSec ? rzpCfg.trialDays : 0,
      shortUrl: sub.short_url || null,
      status: sub.status,
    });
  } catch (err) {
    console.error('Razorpay create-subscription error:', err instanceof Error ? err.message : 'unknown');
    res.status(502).json({ error: 'Could not create subscription right now. Please try again.' });
  }
});

app.post('/api/billing/razorpay/verify', requireFirebaseAuth, billingVerifyLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid || '';
    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ verified: false, error: 'Valid signed-in user required.' });
      return;
    }

    const rzpCfg = getRazorpayConfig();
    if (!rzpCfg.configured) {
      res.status(503).json({
        verified: false,
        configured: false,
        errorCode: 'RAZORPAY_NOT_CONFIGURED',
        error: rzpCfg.reason || 'Razorpay web billing is not configured on this server.',
      });
      return;
    }

    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({
        verified: false,
        errorCode: 'BILLING_STORE_UNAVAILABLE',
        error: 'Durable production entitlement store is unavailable.',
      });
      return;
    }

    const body = req.body ?? {};
    const paymentId = typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
    const subscriptionId = typeof body.razorpay_subscription_id === 'string' ? body.razorpay_subscription_id.trim() : '';
    const signature = typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';
    const householdId = typeof body.householdId === 'string' && body.householdId.trim()
      ? body.householdId.trim()
      : null;

    if (!isValidRazorpayId(paymentId, 'pay_') || !isValidRazorpayId(subscriptionId, 'sub_') || !signature) {
      res.status(400).json({ verified: false, errorCode: 'INVALID_PAYMENT_PARAMS', error: 'Invalid Razorpay verification fields.' });
      return;
    }

    if (householdId) {
      if (!isValidFirestoreDocId(householdId)) {
        res.status(400).json({ verified: false, error: 'Invalid householdId format.' });
        return;
      }
      if (store.durable && typeof store.verifyHouseholdMembership === 'function') {
        const isMember = await store.verifyHouseholdMembership(uid, householdId);
        if (!isMember) {
          res.status(403).json({ verified: false, errorCode: 'HOUSEHOLD_ACCESS_DENIED', error: 'You do not have access to the specified household.' });
          return;
        }
      }
    }

    if (!verifyRazorpayPaymentSignature({ paymentId, subscriptionId, signature, keySecret: rzpCfg.keySecret })) {
      res.status(401).json({ verified: false, errorCode: 'INVALID_SIGNATURE', error: 'Payment signature verification failed.' });
      return;
    }

    const tokenHash = makeRazorpayTokenHash(subscriptionId);
    const existingOwner = await store.getTokenOwner(tokenHash);
    if (existingOwner && existingOwner !== uid) {
      res.status(409).json({
        verified: false,
        errorCode: 'TOKEN_ALREADY_CLAIMED',
        error: 'This subscription is already linked to another account.',
      });
      return;
    }

    const authoritative = await fetchRazorpaySubscriptionApi({
      keyId: rzpCfg.keyId,
      keySecret: rzpCfg.keySecret,
      subscriptionId,
    });

    const nowMs = Date.now();
    const previous = await store.getEntitlement(uid);
    const evaluation = evaluateRazorpaySubscription({
      subscription: authoritative,
      planIds: rzpCfg.planIds,
      callerUid: uid,
      isTestKey: rzpCfg.keyId.startsWith('rzp_test_'),
      nowMs,
    });

    if (evaluation.ok && evaluation.isTrial && previous?.hasUsedFreeTrial && previous.purchaseTokenHash !== tokenHash) {
      res.status(409).json({
        verified: false,
        errorCode: 'TRIAL_ALREADY_USED',
        trialEligible: false,
        error: 'This account has already used its 7-day free trial.',
      });
      return;
    }

    if (!evaluation.ok) {
      res.status(evaluation.httpStatus).json({
        verified: false,
        errorCode: evaluation.errorCode,
        status: evaluation.status,
        subscriptionState: evaluation.subscriptionState,
        error: evaluation.error,
      });
      return;
    }

    const claim = await store.claimOrVerifyToken(tokenHash, uid, evaluation.productId);
    if (!claim.allowed) {
      res.status(409).json({
        verified: false,
        errorCode: 'TOKEN_ALREADY_CLAIMED',
        error: 'This subscription is already linked to another account.',
      });
      return;
    }

    const record = buildEntitlementRecord({
      uid,
      householdId,
      platform: RAZORPAY_BILLING_PLATFORM,
      tokenHash,
      evaluation,
      source: 'razorpay_api',
      previous,
      nowMs,
    });
    await store.saveEntitlement(record);

    res.json({
      verified: true,
      platform: record.platform,
      status: record.status,
      mappedPlan: record.plan,
      isTrial: record.isTrial,
      hasUsedFreeTrial: record.hasUsedFreeTrial,
      expiryTimeMs: record.expiryTimeMs,
      renewalStatus: record.renewalStatus,
      autoRenewEnabled: record.autoRenewEnabled,
      latestOrderId: record.latestOrderId,
      entitlementPersisted: store.durable,
      entitlementStoreMode: store.mode,
    });
  } catch (err) {
    console.error('Razorpay verify error:', err instanceof Error ? err.message : 'unknown');
    res.status(502).json({ verified: false, error: 'Could not verify subscription with Razorpay right now.' });
  }
});

app.post('/api/billing/razorpay/cancel', requireFirebaseAuth, billingVerifyLimiter, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.authUid || '';
    if (!uid || !isValidFirestoreDocId(uid)) {
      res.status(401).json({ canceled: false, error: 'Valid signed-in user required.' });
      return;
    }

    const rzpCfg = getRazorpayConfig();
    if (!rzpCfg.configured) {
      res.status(503).json({
        canceled: false,
        configured: false,
        errorCode: 'RAZORPAY_NOT_CONFIGURED',
        error: rzpCfg.reason || 'Razorpay web billing is not configured on this server.',
      });
      return;
    }

    const store = getActiveBillingStore();
    if (!store) {
      res.status(503).json({
        canceled: false,
        errorCode: 'BILLING_STORE_UNAVAILABLE',
        error: 'Durable production entitlement store is unavailable.',
      });
      return;
    }

    const previous = await store.getEntitlement(uid);
    if (!previous || previous.platform !== RAZORPAY_BILLING_PLATFORM || !isValidRazorpayId(previous.latestOrderId, 'sub_')) {
      res.status(404).json({
        canceled: false,
        errorCode: 'NO_ACTIVE_RAZORPAY_SUBSCRIPTION',
        error: 'No active Razorpay subscription was found for this account.',
      });
      return;
    }

    const cancelAtCycleEnd = req.body?.cancelAtCycleEnd !== false;
    const updated = await cancelRazorpaySubscriptionApi({
      keyId: rzpCfg.keyId,
      keySecret: rzpCfg.keySecret,
      subscriptionId: previous.latestOrderId,
      cancelAtCycleEnd,
    });

    const nowMs = Date.now();
    const evaluation = evaluateRazorpaySubscription({
      subscription: updated,
      planIds: rzpCfg.planIds,
      callerUid: uid,
      isTestKey: rzpCfg.keyId.startsWith('rzp_test_'),
      nowMs,
    });
    const record = buildEntitlementRecord({
      uid,
      householdId: previous.householdId,
      platform: RAZORPAY_BILLING_PLATFORM,
      tokenHash: previous.purchaseTokenHash,
      evaluation,
      source: 'razorpay_api',
      previous,
      nowMs,
    });
    await store.saveEntitlement(record);

    res.json({
      canceled: true,
      platform: record.platform,
      status: record.status,
      mappedPlan: record.plan,
      expiryTimeMs: record.expiryTimeMs,
      renewalStatus: record.renewalStatus,
      autoRenewEnabled: record.autoRenewEnabled,
      entitlementPersisted: store.durable,
    });
  } catch (err) {
    console.error('Razorpay cancel error:', err instanceof Error ? err.message : 'unknown');
    res.status(502).json({ canceled: false, error: 'Could not cancel subscription right now.' });
  }
});

// Web payment webhook (legacy path) stays unconditionally disabled for backwards compatibility
app.post('/api/billing/webhook', createDisabledWebWebhookHandler());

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
