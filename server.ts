import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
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

const app = express();
app.use(express.json({ limit: '512kb' }));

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

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
