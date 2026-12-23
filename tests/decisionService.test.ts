import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleGenAI } from '@google/genai';
import {
  buildExpenseDecisionPayload,
  DECISION_MODEL,
  evaluateExpenseDecision,
  REVIEW_PRIORITY_RUBRIC,
  sanitizeDecisionCategories,
} from '../server/decisionService.ts';

test('sanitizeDecisionCategories deduplicates custom categories and always keeps Other catch-all', () => {
  const res = sanitizeDecisionCategories(['Pet Care', '  Groceries  ', 'Pet Care', ''], 'expense');
  assert.ok(res.list.includes('Pet Care'));
  assert.ok(res.list.includes('Other'));
  assert.equal(res.list[res.list.length - 1], 'Other');
  assert.equal(res.keyToCategory.get('other'), 'Other');
  assert.equal(res.keyToCategory.get('pet_care'), 'Pet Care');
  assert.ok(typeof res.criteria.other === 'string' && res.criteria.other.length > 0);
});

test('buildExpenseDecisionPayload uses bare gemini-decision-2 model and batches all 4 mixed-type questions', () => {
  const { request, keyToCategory } = buildExpenseDecisionPayload({
    note: 'Amul milk and paneer',
    amount: 320.555,
    currency: 'INR',
    typeHint: 'expense',
    customCategories: ['Kids'],
  });

  assert.equal(request.model, DECISION_MODEL);
  assert.equal(request.model, 'gemini-decision-2');
  assert.equal(request.questions.entry_type.type, 'choice');
  assert.equal(request.questions.category.type, 'choice');
  assert.equal(request.questions.is_essential.type, 'noul');
  assert.equal(request.questions.review_priority.type, 'score');
  assert.equal(request.questions.review_priority.criteria.length, REVIEW_PRIORITY_RUBRIC.length);
  assert.equal(keyToCategory.get('other'), 'Other');
  assert.equal(keyToCategory.get('kids'), 'Kids');

  const inputObj = JSON.parse(request.input[0].text) as { amount: number; currency: string; note: string };
  assert.equal(inputObj.amount, 320.56);
  assert.equal(inputObj.currency, 'INR');
  assert.equal(inputObj.note, 'Amul milk and paneer');
});

test('evaluateExpenseDecision returns calibrated probabilities from decisions.create without synthetic fallbacks', async () => {
  const mockClient = {
    decisions: {
      create: async () => ({
        answers: {
          entry_type: {
            type: 'choice',
            choice: 'expense',
            confidence: 0.94,
            probabilities: { expense: 0.94, income: 0.06 },
          },
          category: {
            type: 'choice',
            choice: 'vegetables_milk',
            confidence: 0.88,
            probabilities: { vegetables_milk: 0.88, groceries: 0.1, other: 0.02 },
          },
          is_essential: {
            type: 'noul',
            noul: 0.96,
            confidence: 0.95,
          },
          review_priority: {
            type: 'score',
            score: 0.42,
            confidence: 0.81,
            probabilities: { '0': 0.65, '1': 0.28, '2': 0.07, '3': 0 },
            legend: {
              '0': 'Routine low-impact purchase',
              '1': 'Normal planned household expense',
            },
          },
        },
      }),
    },
  } as unknown as GoogleGenAI;

  const result = await evaluateExpenseDecision(mockClient, {
    note: 'Amul milk',
    amount: 60,
    currency: 'INR',
  });

  assert.equal(result.model, 'gemini-decision-2');
  assert.equal(result.entryType.value, 'expense');
  assert.equal(result.entryType.confidence, 0.94);
  assert.equal(result.category.selected, 'Vegetables & Milk');
  assert.equal(result.category.topOptions.length, 3);
  assert.equal(result.category.topOptions[0].category, 'Vegetables & Milk');
  assert.equal(result.isEssential.label, 'essential');
  assert.equal(result.isEssential.probability, 0.96);
  assert.equal(result.reviewPriority.topLevelIndex, 0);
  assert.equal(result.reviewPriority.topLevelLabel, 'Routine low-impact purchase');
});

test('evaluateExpenseDecision throws explicit error when answers are missing or blocked', async () => {
  const blockedClient = {
    decisions: {
      create: async () => ({
        prompt_feedback: { block_reason: 'SAFETY' },
      }),
    },
  } as unknown as GoogleGenAI;

  await assert.rejects(
    () => evaluateExpenseDecision(blockedClient, { note: 'blocked test' }),
    (err: Error & { status?: number }) => err.status === 400
  );

  const emptyClient = {
    decisions: {
      create: async () => ({}),
    },
  } as unknown as GoogleGenAI;

  await assert.rejects(
    () => evaluateExpenseDecision(emptyClient, { note: 'empty test' }),
    (err: Error & { status?: number }) => err.status === 502
  );
});
