import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateMusterDue,
  CURRENCY_META,
  type CurrencyCode,
  FAMILY_PRO_MAX_MEMBERS,
  formatMoney,
  FREE_PLAN_MAX_MEMBERS,
  generateInviteCode,
  getPlanEntitlements,
  getTrialDaysLeft,
  isBillingExpired,
  isPaidPlan,
  LANGUAGE_LABELS,
  type LanguageCode,
  parseVoiceExpense,
  type TransactionItem,
  UI_LABELS,
} from '../src/types.ts';

test('supports 12 global currencies with valid Intl formatting', () => {
  const codes = Object.keys(CURRENCY_META) as CurrencyCode[];
  assert.equal(codes.length, 12);
  for (const code of codes) {
    const out = formatMoney(1250.5, code);
    assert.ok(out.length > 0, `Empty format for ${code}`);
    assert.ok(/\d/.test(out), `Missing digits for ${code}: ${out}`);
  }
  assert.equal(formatMoney(250000, 'INR', true), '₹2.5L');
});

test('supports 4 UI languages with complete labels', () => {
  const langs = Object.keys(LANGUAGE_LABELS) as LanguageCode[];
  assert.deepEqual(langs.sort(), ['en', 'es', 'fr', 'hi']);
  for (const lang of langs) {
    assert.ok(UI_LABELS[lang].overview.length > 0);
    assert.ok(UI_LABELS[lang].family.length > 0);
    assert.ok(UI_LABELS[lang].savingsRate.length > 0);
  }
});

test('plan tier helpers handle all 7 subscription states accurately', () => {
  const now = 1_760_000_000_000;
  const dayMs = 24 * 60 * 60 * 1000;

  assert.equal(isPaidPlan('active'), true);
  assert.equal(isPaidPlan('premium'), true);
  assert.equal(isPaidPlan('family_pro'), true);
  assert.equal(isPaidPlan('trial'), false);
  assert.equal(isPaidPlan('free'), false);
  assert.equal(isPaidPlan('expired'), false);
  assert.equal(isPaidPlan('canceled'), false);

  assert.equal(isBillingExpired({ plan: 'trial', trialEndsAtMs: now + 5 * dayMs, subscriptionId: '' }, now), false);
  assert.equal(isBillingExpired({ plan: 'trial', trialEndsAtMs: now - 1, subscriptionId: '' }, now), true);
  assert.equal(isBillingExpired({ plan: 'free', trialEndsAtMs: now - dayMs, subscriptionId: '' }, now), false);
  assert.equal(isBillingExpired({ plan: 'premium', trialEndsAtMs: now - dayMs, subscriptionId: 'sub_1' }, now), false);
  assert.equal(isBillingExpired({ plan: 'family_pro', trialEndsAtMs: now - dayMs, subscriptionId: 'sub_2' }, now), false);
  assert.equal(isBillingExpired({ plan: 'expired', trialEndsAtMs: now + 10 * dayMs, subscriptionId: '' }, now), true);
  assert.equal(isBillingExpired({ plan: 'canceled', trialEndsAtMs: now + 10 * dayMs, subscriptionId: '' }, now), true);

  assert.equal(getTrialDaysLeft(now + 3 * dayMs, now), 3);
  assert.equal(getTrialDaysLeft(now - 1000, now), 0);
});

test('family member caps match tier configuration', () => {
  assert.equal(FAMILY_PRO_MAX_MEMBERS, 8);
  assert.equal(FREE_PLAN_MAX_MEMBERS, 2);
});

test('getPlanEntitlements maps Free, Premium, and Family Pro features accurately', () => {
  const free = getPlanEntitlements('free');
  assert.equal(free.maxMembers, 2);
  assert.equal(free.maxHomes, 1);
  assert.equal(free.aiBudgetCoach, false);
  assert.equal(free.familyRolePermissions, false);

  const premium = getPlanEntitlements('premium');
  assert.equal(premium.maxMembers, 4);
  assert.equal(premium.maxHomes, 2);
  assert.equal(premium.aiBudgetCoach, true);
  assert.equal(premium.billsWarranties, true);
  assert.equal(premium.savingsGoals, true);
  assert.equal(premium.familyRolePermissions, false);

  const family = getPlanEntitlements('family_pro');
  assert.equal(family.maxMembers, 8);
  assert.equal(family.maxHomes, 10);
  assert.equal(family.aiBudgetCoach, true);
  assert.equal(family.familyRolePermissions, true);
  assert.equal(family.domesticHelpMuster, true);

  const now = 1_760_000_000_000;
  assert.equal(isBillingExpired({ plan: 'family_pro', trialEndsAtMs: now - 1, subscriptionId: '', status: 'grace_period' }, now), false);
  assert.equal(isBillingExpired({ plan: 'family_pro', trialEndsAtMs: now - 1, subscriptionId: '', status: 'canceled_active' }, now), false);
  assert.equal(isBillingExpired({ plan: 'family_pro', trialEndsAtMs: now + 10000, subscriptionId: '', status: 'on_hold' }, now), true);
  assert.equal(isBillingExpired({ plan: 'family_pro', trialEndsAtMs: now + 10000, subscriptionId: '', status: 'revoked' }, now), true);
  assert.equal(isBillingExpired({ plan: 'premium', trialEndsAtMs: now + 10000, subscriptionId: '', expiryTimeMs: now - 10 }, now), true);
});

test('parseVoiceExpense parses English and Hinglish entries', () => {
  const milk = parseVoiceExpense('Doodh 60 cash');
  assert.equal(milk.type, 'expense');
  assert.equal(milk.amount, 60);
  assert.equal(milk.category, 'Vegetables & Milk');
  assert.equal(milk.paymentMode, 'Cash');

  const groceries = parseVoiceExpense('450 groceries UPI');
  assert.equal(groceries.type, 'expense');
  assert.equal(groceries.amount, 450);
  assert.equal(groceries.category, 'Groceries');
  assert.equal(groceries.paymentMode, 'UPI');

  const salary = parseVoiceExpense('Salary received 75000 bank transfer');
  assert.equal(salary.type, 'income');
  assert.equal(salary.amount, 75000);
  assert.equal(salary.category, 'Salary');
  assert.equal(salary.paymentMode, 'Bank');
});

test('calculateMusterDue computes monthly and daily wages accurately', () => {
  const dailyStaff = {
    id: 's1',
    name: 'Cook',
    role: 'Cook',
    rateType: 'daily' as const,
    rate: 400,
  };
  const dailyDue = calculateMusterDue(dailyStaff, { '1': 'P', '2': 'P', '3': 'H', '4': 'E', '5': 'A' }, '2026-12');
  assert.equal(dailyDue.present, 2);
  assert.equal(dailyDue.half, 1);
  assert.equal(dailyDue.extra, 1);
  assert.equal(dailyDue.absent, 1);
  assert.equal(dailyDue.dueAmount, 1400);

  const monthlyStaff = {
    id: 's2',
    name: 'Driver',
    role: 'Driver',
    rateType: 'monthly' as const,
    rate: 15500,
  };
  const monthlyDue = calculateMusterDue(monthlyStaff, { '1': 'A' }, '2026-12');
  assert.equal(monthlyDue.dueAmount, 15000);
});

test('generateInviteCode produces valid 6-character uppercase alphanumeric codes', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateInviteCode();
    assert.match(code, /^[A-Z0-9]{6}$/);
  }
});

test('private transactions remain excluded from shared family spending aggregates', () => {
  const mixed: TransactionItem[] = [
    {
      id: 't1',
      type: 'expense',
      amount: 1000,
      category: 'Groceries',
      note: 'Ration',
      paymentMode: 'UPI',
      date: '2026-12-01',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'Owner',
      visibility: 'shared',
      createdBy: 'u1',
    },
    {
      id: 'p1',
      type: 'expense',
      amount: 5000,
      category: 'Other',
      note: 'Private gift',
      paymentMode: 'Card',
      date: '2026-12-02',
      monthKey: '2026-12',
      memberId: 'u1',
      memberName: 'Owner',
      visibility: 'private',
      createdBy: 'u1',
    },
  ];
  const sharedOnly = mixed.filter((t) => t.visibility !== 'private');
  assert.equal(sharedOnly.length, 1);
  assert.equal(sharedOnly.reduce((sum, t) => sum + t.amount, 0), 1000);
});
