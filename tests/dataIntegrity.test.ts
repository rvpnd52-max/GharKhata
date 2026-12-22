import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_EXPENSES, DEMO_META } from '../src/data/demoLedger.ts';
import {
  isPermissionDeniedError,
  redactPiiFromMessage,
  sanitizeAmount,
  VALID_PAYMENT_MODES,
} from '../src/utils/validation.ts';

test('sanitizeAmount guards against NaN, Infinity, negative, and out-of-range values', () => {
  assert.equal(sanitizeAmount(250, 0.01, 100000000), 250);
  assert.equal(sanitizeAmount('1,200', 0.01, 100000000), 0.01);
  assert.equal(sanitizeAmount(NaN, 0, 100000000, 0), 0);
  assert.equal(sanitizeAmount(Infinity, 1, 1000, 1), 1);
  assert.equal(sanitizeAmount(-50, 0.01, 100000000), 0.01);
  assert.equal(sanitizeAmount(9999999999, 0.01, 100000000), 100000000);
});

test('isPermissionDeniedError detects Firebase code and permission-denied messages', () => {
  const withCode = Object.assign(new Error('Denied'), { code: 'permission-denied' });
  assert.equal(isPermissionDeniedError(withCode), true);
  assert.equal(isPermissionDeniedError(new Error('Missing or insufficient permissions.')), true);
  assert.equal(isPermissionDeniedError(new Error('Network offline')), false);
  assert.equal(isPermissionDeniedError(null), false);
});

test('redactPiiFromMessage masks email addresses before console logging', () => {
  const input = 'Firestore denied access for owner@example.com on users/abc';
  const out = redactPiiFromMessage(input);
  assert.equal(out.includes('owner@example.com'), false);
  assert.equal(out.includes('[redacted-email]'), true);
});

test('all demo ledger entries comply with firestore.rules transaction constraints', () => {
  assert.ok(DEMO_META.monthlyBudget >= 0 && DEMO_META.monthlyBudget <= 100000000);
  assert.equal(DEMO_EXPENSES.length, 20);
  for (const row of DEMO_EXPENSES) {
    assert.match(row.id, /^[a-zA-Z0-9_-]{1,128}$/);
    assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(row.category.length >= 1 && row.category.length <= 40);
    assert.ok(row.title.length >= 1 && row.title.length <= 200);
    assert.ok(row.amount > 0 && row.amount <= 100000000);
    assert.ok(VALID_PAYMENT_MODES.includes(row.paymentMode), `Invalid paymentMode: ${row.paymentMode}`);
    assert.ok(row.member.length >= 1 && row.member.length <= 80);
  }
});
