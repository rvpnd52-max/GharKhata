import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  buildEntitlementRecord,
  EphemeralBillingGuard,
  hashSha256,
  SUPPORTED_BILLING_PLATFORM,
} from '../server/billingSecurity.ts';
import { EphemeralAsyncBillingStore } from '../server/firestoreBillingStore.ts';
import {
  computeRazorpayTrialStartAtSec,
  createRazorpayWebhookHandler,
  evaluateRazorpaySubscription,
  makeRazorpayTokenHash,
  RAZORPAY_BILLING_PLATFORM,
  type RazorpaySubscriptionEntity,
  resolveRazorpayConfig,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../server/razorpayBilling.ts';

const TEST_KEY_ID = 'rzp_test_ABC123456789';
const TEST_KEY_SECRET = 'test_secret_value_0123456789';
const TEST_WEBHOOK_SECRET = 'webhook_secret_value_9876543210';
const PLAN_IDS = {
  premium: 'plan_PremiumAnnual01',
  family_pro: 'plan_FamilyProAnnual01',
};
const NOW_MS = Date.parse('2026-12-24T00:00:00.000Z');
const NOW_SEC = Math.floor(NOW_MS / 1000);
const UID = 'user_rzp_001';

function makeSub(overrides: Partial<RazorpaySubscriptionEntity> = {}): RazorpaySubscriptionEntity {
  return {
    id: 'sub_TestSubscription01',
    plan_id: PLAN_IDS.family_pro,
    status: 'active',
    current_start: NOW_SEC - 60,
    current_end: NOW_SEC + 365 * 86400,
    start_at: NOW_SEC - 60,
    paid_count: 1,
    notes: { userId: UID, planTier: 'family_pro' },
    ...overrides,
  };
}

function hmacHex(secret: string, data: string | Buffer): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

test('resolveRazorpayConfig stays disabled by default and fails closed when values are missing or placeholders', () => {
  const disabled = resolveRazorpayConfig({ enabled: 'false' });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.configured, false);

  const missing = resolveRazorpayConfig({
    enabled: 'true',
    keyId: 'MY_KEY',
    keySecret: 'short',
    webhookSecret: '',
    premiumPlanId: 'invalid',
    familyProPlanId: '',
  });
  assert.equal(missing.enabled, true);
  assert.equal(missing.configured, false);
  assert.match(missing.reason || '', /RAZORPAY_KEY_ID/);

  const valid = resolveRazorpayConfig({
    enabled: 'true',
    keyId: TEST_KEY_ID,
    keySecret: TEST_KEY_SECRET,
    webhookSecret: TEST_WEBHOOK_SECRET,
    premiumPlanId: PLAN_IDS.premium,
    familyProPlanId: PLAN_IDS.family_pro,
    trialDays: '7',
  });
  assert.equal(valid.enabled, true);
  assert.equal(valid.configured, true);
  assert.equal(valid.trialDays, 7);
});

test('verifyRazorpayPaymentSignature validates exact HMAC-SHA256 and rejects tampering', () => {
  const paymentId = 'pay_TestPayment0001';
  const subscriptionId = 'sub_TestSubscription01';
  const validSig = hmacHex(TEST_KEY_SECRET, `${paymentId}|${subscriptionId}`);

  assert.equal(
    verifyRazorpayPaymentSignature({ paymentId, subscriptionId, signature: validSig, keySecret: TEST_KEY_SECRET }),
    true
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ paymentId: 'pay_Tampered00001', subscriptionId, signature: validSig, keySecret: TEST_KEY_SECRET }),
    false
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ paymentId, subscriptionId, signature: validSig, keySecret: 'wrong_secret_123456' }),
    false
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ paymentId, subscriptionId, signature: '', keySecret: TEST_KEY_SECRET }),
    false
  );
});

test('verifyRazorpayWebhookSignature verifies raw Buffer bytes and rejects re-serialized whitespace changes', () => {
  const rawBody = Buffer.from('{"event":"subscription.activated",  "payload":{}}', 'utf8');
  const sig = hmacHex(TEST_WEBHOOK_SECRET, rawBody);

  assert.equal(
    verifyRazorpayWebhookSignature({ rawBody, signature: sig, webhookSecret: TEST_WEBHOOK_SECRET }),
    true
  );

  // Whitespace mutation simulates JSON.stringify(req.body) losing original formatting
  const alteredBody = Buffer.from('{"event":"subscription.activated","payload":{}}', 'utf8');
  assert.equal(
    verifyRazorpayWebhookSignature({ rawBody: alteredBody, signature: sig, webhookSecret: TEST_WEBHOOK_SECRET }),
    false
  );
});

test('computeRazorpayTrialStartAtSec grants 7-day delayed start only when eligible', () => {
  assert.equal(
    computeRazorpayTrialStartAtSec({ nowSec: NOW_SEC, trialDays: 7, trialEligible: true }),
    NOW_SEC + 7 * 86400
  );
  assert.equal(
    computeRazorpayTrialStartAtSec({ nowSec: NOW_SEC, trialDays: 7, trialEligible: false }),
    undefined
  );
});

test('evaluateRazorpaySubscription handles trial, active, pending, halted, cancelled, expired, mismatch, missing expiry, and unknown states', () => {
  const trial = evaluateRazorpaySubscription({
    subscription: makeSub({
      status: 'authenticated',
      current_start: null,
      current_end: null,
      start_at: NOW_SEC + 7 * 86400,
      paid_count: 0,
      notes: { userId: UID, trialApplied: 'true' },
    }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(trial.ok, true);
  assert.equal(trial.isTrial, true);
  assert.equal(trial.status, 'active');
  assert.equal(trial.mappedPlan, 'family_pro');
  assert.equal(trial.expiryTimeMs, (NOW_SEC + 7 * 86400) * 1000);

  const active = evaluateRazorpaySubscription({
    subscription: makeSub({ plan_id: PLAN_IDS.premium }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(active.ok, true);
  assert.equal(active.mappedPlan, 'premium');
  assert.equal(active.isTrial, false);

  const missingExpiry = evaluateRazorpaySubscription({
    subscription: makeSub({ current_end: null, charge_at: null, ended_at: null }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(missingExpiry.ok, false);
  assert.equal(missingExpiry.errorCode, 'MISSING_EXPIRY');

  const pending = evaluateRazorpaySubscription({
    subscription: makeSub({ status: 'pending' }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(pending.ok, true);
  assert.equal(pending.status, 'grace_period');

  const halted = evaluateRazorpaySubscription({
    subscription: makeSub({ status: 'halted' }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(halted.ok, false);
  assert.equal(halted.status, 'on_hold');

  const canceledFuture = evaluateRazorpaySubscription({
    subscription: makeSub({ status: 'cancelled', current_end: NOW_SEC + 10 * 86400 }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(canceledFuture.ok, true);
  assert.equal(canceledFuture.status, 'canceled_active');
  assert.equal(canceledFuture.autoRenewEnabled, false);

  const canceledPast = evaluateRazorpaySubscription({
    subscription: makeSub({ status: 'cancelled', current_end: NOW_SEC - 10 }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(canceledPast.ok, false);
  assert.equal(canceledPast.status, 'canceled');

  const mismatch = evaluateRazorpaySubscription({
    subscription: makeSub({ notes: { userId: 'another_user' } }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.httpStatus, 403);
  assert.equal(mismatch.errorCode, 'ACCOUNT_MISMATCH');

  const unknown = evaluateRazorpaySubscription({
    subscription: makeSub({ status: 'weird_future_state' }),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.errorCode, 'UNRECOGNIZED_STATE');
});

test('createRazorpayWebhookHandler enforces raw-body HMAC, deduplication, authoritative re-fetch, and full-refund revocation', async () => {
  const store = new EphemeralAsyncBillingStore(new EphemeralBillingGuard());
  const cfg = resolveRazorpayConfig({
    enabled: 'true',
    keyId: TEST_KEY_ID,
    keySecret: TEST_KEY_SECRET,
    webhookSecret: TEST_WEBHOOK_SECRET,
    premiumPlanId: PLAN_IDS.premium,
    familyProPlanId: PLAN_IDS.family_pro,
  });

  let fetchCalls = 0;
  const app = express();
  app.post(
    '/api/billing/razorpay/webhook',
    express.raw({ type: 'application/json', limit: '256kb' }),
    createRazorpayWebhookHandler({
      getConfig: () => cfg,
      getStore: () => store,
      nowMs: () => NOW_MS,
      fetchSubscription: async () => {
        fetchCalls += 1;
        return makeSub({ status: 'active', plan_id: PLAN_IDS.family_pro });
      },
      logWarn: () => {},
      logError: () => {},
    })
  );

  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}/api/billing/razorpay/webhook`;

  try {
    const activateBody = JSON.stringify({
      event: 'subscription.activated',
      payload: { subscription: { entity: { id: 'sub_TestSubscription01' } } },
    });
    const activateSig = hmacHex(TEST_WEBHOOK_SECRET, activateBody);

    // 1. Bad signature rejected with 401
    const badRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'deadbeef' },
      body: activateBody,
    });
    assert.equal(badRes.status, 401);

    // 2. Valid signature fetches authoritative state and persists web_razorpay entitlement
    const okRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': activateSig,
        'x-razorpay-event-id': 'evt_001',
      },
      body: activateBody,
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.received, true);
    assert.equal(okJson.duplicate, false);
    assert.equal(okJson.ownerUpdated, true);
    assert.equal(fetchCalls, 1);

    const saved = await store.getEntitlement(UID);
    assert.equal(saved?.platform, RAZORPAY_BILLING_PLATFORM);
    assert.equal(saved?.plan, 'family_pro');
    assert.equal(saved?.status, 'active');

    // Bind token owner so refund webhook resolves owner UID securely
    await store.claimOrVerifyToken(makeRazorpayTokenHash('sub_TestSubscription01'), UID);

    // 3. Duplicate event ID returns duplicate:true without calling API again
    const dupRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': activateSig,
        'x-razorpay-event-id': 'evt_001',
      },
      body: activateBody,
    });
    assert.equal(dupRes.status, 200);
    assert.equal((await dupRes.json()).duplicate, true);
    assert.equal(fetchCalls, 1);

    // 4. Full refund event revokes entitlement
    const refundBody = JSON.stringify({
      event: 'refund.processed',
      payload: {
        refund: { entity: { id: 'rfnd_001', notes: { subscriptionId: 'sub_TestSubscription01' } } },
      },
    });
    const refundSig = hmacHex(TEST_WEBHOOK_SECRET, refundBody);
    const refundRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': refundSig,
        'x-razorpay-event-id': 'evt_002',
      },
      body: refundBody,
    });
    assert.equal(refundRes.status, 200);
    assert.equal((await refundRes.json()).revoked, true);

    const revoked = await store.getEntitlement(UID);
    assert.equal(revoked?.status, 'revoked');
    assert.equal(revoked?.plan, 'expired');
    assert.equal(revoked?.autoRenewEnabled, false);
  } finally {
    server.close();
  }
});

test('buildEntitlementRecord defaults to android_google_play and preserves web_razorpay', () => {
  const playEval = evaluateRazorpaySubscription({
    subscription: makeSub(),
    planIds: PLAN_IDS,
    callerUid: UID,
    nowMs: NOW_MS,
  });
  const defaultRec = buildEntitlementRecord({
    uid: UID,
    tokenHash: hashSha256('play_tok'),
    evaluation: playEval,
    source: 'google_play_api_v3',
    nowMs: NOW_MS,
  });
  assert.equal(defaultRec.platform, SUPPORTED_BILLING_PLATFORM);

  const rzpRec = buildEntitlementRecord({
    uid: UID,
    platform: RAZORPAY_BILLING_PLATFORM,
    tokenHash: makeRazorpayTokenHash('sub_TestSubscription01'),
    evaluation: playEval,
    source: 'razorpay_api',
    nowMs: NOW_MS,
  });
  assert.equal(rzpRec.platform, 'web_razorpay');
});

test('server.ts mounts Razorpay raw-body webhook before global express.json()', () => {
  const src = readFileSync(join(process.cwd(), 'server.ts'), 'utf8');
  const rawIdx = src.indexOf("'/api/billing/razorpay/webhook'");
  const jsonIdx = src.indexOf("app.use(express.json({ limit: '512kb' }))");
  assert.ok(rawIdx > 0, 'Razorpay webhook route must exist in server.ts');
  assert.ok(jsonIdx > 0, 'Global express.json middleware must exist in server.ts');
  assert.ok(rawIdx < jsonIdx, 'Razorpay raw-body webhook MUST be registered BEFORE express.json()');
});
