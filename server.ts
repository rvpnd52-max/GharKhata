import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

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

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const PLAN_CATALOG = {
  monthly_pro: {
    id: 'monthly_pro',
    name: 'GharKhata Pro (Monthly)',
    amountInr: 149,
    currency: 'INR',
    interval: 'month',
    trialDays: 30,
  },
} as const;

const app = express();
app.use(
  express.json({
    limit: '512kb',
    verify: (req, _res, buf) => {
      if ((req as Request).originalUrl?.startsWith('/api/billing/webhook')) {
        (req as RawBodyRequest).rawBody = Buffer.from(buf);
      }
    },
  })
);

app.post('/api/ai/analyze', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API key is not configured. Please check Settings > Secrets.',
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
      model: 'gemini-helium',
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
    console.error('GharKhata AI error:', err);
    const msg = err instanceof Error ? err.message : 'Unable to analyze expenses right now.';
    const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
      ? 429
      : msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED') || msg.includes('403')
      ? 403
      : 500;
    res.status(status).json({
      error:
        status === 429
          ? 'Assistant quota reached. Please wait a moment and try again.'
          : status === 403
          ? 'Please verify the Gemini API key in Settings > Secrets.'
          : 'Could not generate insights right now. Please try again.',
    });
  }
});

// Server-side checkout session creator placeholder (never exposes secrets to client)
app.post('/api/billing/create-checkout', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const requestedPlanId = typeof body.planId === 'string' ? body.planId.trim() : 'monthly_pro';
    const uid = typeof body.uid === 'string' ? body.uid.trim() : '';

    if (requestedPlanId !== 'monthly_pro') {
      res.status(400).json({ error: 'Unsupported subscription plan selected.' });
      return;
    }
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
      res.status(401).json({ error: 'Please sign in before starting a subscription.' });
      return;
    }

    // Price and trial duration are strictly server-defined (never trust client amounts)
    const plan = PLAN_CATALOG.monthly_pro;
    const providerKey = process.env.PAYMENT_PROVIDER_SECRET_KEY;

    if (!providerKey || providerKey === 'MY_PAYMENT_PROVIDER_SECRET_KEY') {
      res.json({
        mode: 'placeholder',
        configured: false,
        checkoutUrl: null,
        plan,
        message:
          'Checkout endpoint is ready. Add PAYMENT_PROVIDER_SECRET_KEY and PAYMENT_WEBHOOK_SECRET in Settings > Secrets to connect your Razorpay or Stripe subscription flow.',
      });
      return;
    }

    // Wire your payment provider SDK here using `providerKey` (e.g., Razorpay Subscriptions or Stripe Checkout)
    // and attach `metadata: { uid, planId: plan.id }` so the webhook can activate `plan: "active"`.
    res.status(501).json({
      mode: 'ready',
      configured: true,
      plan,
      error: 'Payment gateway secret is present. Connect your provider SDK inside POST /api/billing/create-checkout.',
    });
  } catch (err) {
    console.error('Billing checkout error:', err);
    res.status(500).json({ error: 'Could not prepare checkout session. Please try again.' });
  }
});

// Server-to-server webhook placeholder with HMAC-SHA256 signature verification
app.post('/api/billing/webhook', (req: RawBodyRequest, res: Response) => {
  try {
    const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!webhookSecret || webhookSecret === 'MY_PAYMENT_WEBHOOK_SECRET') {
      res.status(503).json({
        error: 'Webhook secret not configured. Set PAYMENT_WEBHOOK_SECRET in Settings > Secrets.',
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

    // Map verified provider events -> Firestore plan state ('active' | 'canceled' | 'expired')
    // inside your trusted backend using a service account with appropriate IAM permissions.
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
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GharKhata server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
