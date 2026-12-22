import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildEntitlementRecord,
  EphemeralBillingGuard,
  evaluatePlaySubscription,
  FREE_TRIAL_DAYS,
  hashSha256,
  isPlayFreeTrialOffer,
  isUserEligibleForFreeTrial,
  isValidAndroidPackageName,
  PLAY_RTDN_LIFECYCLE_MAP,
  type PlaySubscriptionV2Response,
  selectBestEntitlement,
  timingSafeStringEqual,
  verifyFirebaseIdToken,
} from '../server/billingSecurity.ts';

const NOW_MS = Date.parse('2026-12-20T00:00:00.000Z');
const START_ISO = '2026-12-20T00:00:00.000Z';
const FUTURE_ISO = '2027-12-20T00:00:00.000Z';
const PAST_ISO = '2026-11-01T00:00:00.000Z';
const CALLER_UID = 'user_alpha_123';
const OTHER_UID = 'user_beta_456';

function makePayload(overrides: Partial<PlaySubscriptionV2Response> = {}): PlaySubscriptionV2Response {
  return {
    startTime: START_ISO,
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    latestOrderId: 'GPA.3301-1234-5678-90123',
    lineItems: [
      {
        productId: 'gharkhata_family_pro_annual',
        expiryTime: FUTURE_ISO,
        autoRenewingPlan: { autoRenewEnabled: true },
      },
    ],
    externalAccountIdentifiers: {
      obfuscatedExternalAccountId: hashSha256(CALLER_UID),
    },
    ...overrides,
  };
}

test('hashSha256 is deterministic and timingSafeStringEqual rejects mismatched or empty values', () => {
  const h1 = hashSha256('gharkhata-uid-1');
  const h2 = hashSha256('gharkhata-uid-1');
  const h3 = hashSha256('gharkhata-uid-2');

  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(timingSafeStringEqual(h1, h2), true);
  assert.equal(timingSafeStringEqual(h1, h3), false);
  assert.equal(timingSafeStringEqual('', ''), false);
  assert.equal(timingSafeStringEqual('short', 'longer'), false);
});

test('evaluatePlaySubscription approves active bound subscription, renewal metadata, and flags unacknowledged purchases', () => {
  const acked = evaluatePlaySubscription(makePayload(), 'gharkhata_family_pro_annual', CALLER_UID, NOW_MS);
  assert.equal(acked.ok, true);
  assert.equal(acked.httpStatus, 200);
  assert.equal(acked.status, 'active');
  assert.equal(acked.mappedPlan, 'family_pro');
  assert.equal(acked.renewalStatus, 'auto_renewing');
  assert.equal(acked.startTimeMs, Date.parse(START_ISO));
  assert.equal(acked.expiryTimeMs, Date.parse(FUTURE_ISO));
  assert.equal(acked.needsAcknowledgement, false);
  assert.equal(acked.accountBound, true);
  assert.equal(acked.autoRenewEnabled, true);

  const unacked = evaluatePlaySubscription(
    makePayload({
      acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
      lineItems: [{ productId: 'gharkhata_premium_annual', expiryTime: FUTURE_ISO }],
    }),
    'gharkhata_premium_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(unacked.ok, true);
  assert.equal(unacked.mappedPlan, 'premium');
  assert.equal(unacked.renewalStatus, 'non_renewing');
  assert.equal(unacked.needsAcknowledgement, true);
});

test('evaluatePlaySubscription rejects active subscription whose expiry has already passed', () => {
  const res = evaluatePlaySubscription(
    makePayload({
      lineItems: [{ productId: 'gharkhata_family_pro_annual', expiryTime: PAST_ISO }],
    }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 400);
  assert.equal(res.errorCode, 'EXPIRED');
  assert.equal(res.status, 'expired');
  assert.equal(res.renewalStatus, 'expired');
  assert.equal(res.mappedPlan, 'expired');
});

test('evaluatePlaySubscription handles grace period, canceled (active vs expired), revoked/refunded, pending, hold, expired, and unknown states', () => {
  const grace = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(grace.ok, true);
  assert.equal(grace.status, 'grace_period');
  assert.equal(grace.mappedPlan, 'family_pro');

  const canceledFuture = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(canceledFuture.ok, true);
  assert.equal(canceledFuture.status, 'canceled_active');
  assert.equal(canceledFuture.renewalStatus, 'canceled');
  assert.equal(canceledFuture.mappedPlan, 'family_pro');

  const revokedRefund = evaluatePlaySubscription(
    makePayload({
      subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
      canceledStateContext: { developerInitiatedCancellation: {} },
    }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(revokedRefund.ok, false);
  assert.equal(revokedRefund.errorCode, 'SUBSCRIPTION_REVOKED');
  assert.equal(revokedRefund.status, 'revoked');
  assert.equal(revokedRefund.mappedPlan, 'expired');

  const canceledPast = evaluatePlaySubscription(
    makePayload({
      subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
      lineItems: [{ productId: 'gharkhata_family_pro_annual', expiryTime: PAST_ISO }],
    }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(canceledPast.ok, false);
  assert.equal(canceledPast.status, 'canceled');
  assert.equal(canceledPast.mappedPlan, 'canceled');

  const pending = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(pending.ok, false);
  assert.equal(pending.httpStatus, 202);
  assert.equal(pending.errorCode, 'PAYMENT_PENDING');
  assert.equal(pending.renewalStatus, 'pending');
  assert.equal(pending.mappedPlan, null);

  const onHold = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(onHold.ok, false);
  assert.equal(onHold.status, 'on_hold');
  assert.equal(onHold.mappedPlan, 'expired');

  const paused = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_PAUSED' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(paused.ok, false);
  assert.equal(paused.status, 'on_hold');
  assert.equal(paused.renewalStatus, 'paused');
  assert.equal(paused.mappedPlan, 'expired');

  const expired = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(expired.ok, false);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.mappedPlan, 'expired');

  const pendingCanceled = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(pendingCanceled.ok, false);
  assert.equal(pendingCanceled.status, 'expired');
  assert.equal(pendingCanceled.mappedPlan, 'expired');

  const unknown = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_UNRECOGNIZED_FUTURE' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.httpStatus, 400);
  assert.equal(unknown.errorCode, 'UNKNOWN_STATE');
  assert.equal(unknown.mappedPlan, null);
});

test('evaluatePlaySubscription rejects product mismatch and cross-account binding mismatch', () => {
  const wrongProduct = evaluatePlaySubscription(
    makePayload(),
    'gharkhata_premium_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(wrongProduct.ok, false);
  assert.equal(wrongProduct.httpStatus, 400);
  assert.equal(wrongProduct.errorCode, 'PRODUCT_MISMATCH');

  const wrongAccount = evaluatePlaySubscription(
    makePayload({
      externalAccountIdentifiers: {
        obfuscatedExternalAccountId: hashSha256(OTHER_UID),
      },
    }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  assert.equal(wrongAccount.ok, false);
  assert.equal(wrongAccount.httpStatus, 403);
  assert.equal(wrongAccount.errorCode, 'ACCOUNT_MISMATCH');
});

test('EphemeralBillingGuard prevents cross-user token reuse, stores hashed entitlement snapshots, and deduplicates RTDN messageIds', () => {
  const guard = new EphemeralBillingGuard();
  const rawToken = 'sensitive-play-purchase-token-xyz-12345';
  const tokenHash = hashSha256(rawToken);

  const first = guard.claimOrVerifyToken(tokenHash, CALLER_UID);
  assert.deepEqual(first, { allowed: true, ownerUid: CALLER_UID });

  const sameUserRetry = guard.claimOrVerifyToken(tokenHash, CALLER_UID);
  assert.deepEqual(sameUserRetry, { allowed: true, ownerUid: CALLER_UID });

  const replayByOther = guard.claimOrVerifyToken(tokenHash, OTHER_UID);
  assert.deepEqual(replayByOther, { allowed: false, ownerUid: CALLER_UID });
  assert.equal(guard.getTokenOwner(tokenHash), CALLER_UID);

  const evaluation = evaluatePlaySubscription(makePayload(), 'gharkhata_family_pro_annual', CALLER_UID, NOW_MS);
  const record = buildEntitlementRecord({
    uid: CALLER_UID,
    householdId: 'home_alpha_1',
    tokenHash,
    evaluation,
    source: 'google_play_api_v3',
    nowMs: NOW_MS,
  });
  guard.saveEntitlement(record);
  const loaded = guard.getEntitlement(CALLER_UID);
  assert.ok(loaded);
  assert.equal(loaded.purchaseTokenHash, tokenHash);
  assert.equal(JSON.stringify(loaded).includes(rawToken), false);
  assert.equal(loaded.plan, 'family_pro');
  assert.equal(loaded.verificationSource, 'google_play_api_v3');

  assert.equal(guard.checkAndMarkRtdnMessage('msg-1001'), true);
  assert.equal(guard.checkAndMarkRtdnMessage('msg-1001'), false);
  assert.equal(guard.checkAndMarkRtdnMessage('msg-1002'), true);
});

test('selectBestEntitlement picks highest valid entitlement when restoring purchases', () => {
  const expiredFamily = evaluatePlaySubscription(
    makePayload({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );
  const activePremium = evaluatePlaySubscription(
    makePayload({
      lineItems: [{ productId: 'gharkhata_premium_annual', expiryTime: FUTURE_ISO, autoRenewingPlan: { autoRenewEnabled: true } }],
    }),
    'gharkhata_premium_annual',
    CALLER_UID,
    NOW_MS
  );
  const activeFamily = evaluatePlaySubscription(
    makePayload(),
    'gharkhata_family_pro_annual',
    CALLER_UID,
    NOW_MS
  );

  assert.equal(selectBestEntitlement([expiredFamily]), null);
  assert.equal(selectBestEntitlement([expiredFamily, activePremium])?.mappedPlan, 'premium');
  assert.equal(selectBestEntitlement([activePremium, activeFamily])?.mappedPlan, 'family_pro');
});

test('isValidAndroidPackageName and RTDN lifecycle map cover all billing states', () => {
  assert.equal(isValidAndroidPackageName('in.example.gharkhata'), true);
  assert.equal(isValidAndroidPackageName('invalidpackage'), false);
  assert.equal(isValidAndroidPackageName(''), false);
  assert.equal(PLAY_RTDN_LIFECYCLE_MAP[2].status, 'SUBSCRIPTION_RENEWED');
  assert.equal(PLAY_RTDN_LIFECYCLE_MAP[3].mappedPlan, 'canceled');
  assert.equal(PLAY_RTDN_LIFECYCLE_MAP[10].status, 'SUBSCRIPTION_PAUSED');
  assert.equal(PLAY_RTDN_LIFECYCLE_MAP[12].mappedPlan, 'expired');
  assert.equal(PLAY_RTDN_LIFECYCLE_MAP[13].mappedPlan, 'expired');
  assert.equal(PLAY_RTDN_LIFECYCLE_MAP[20].status, 'SUBSCRIPTION_PENDING_PURCHASE_CANCELED');
});

test('7-day free trial eligibility, active trial, trial expiry, paid conversion, and repeat-trial blocking', () => {
  assert.equal(FREE_TRIAL_DAYS, 7);
  assert.equal(isUserEligibleForFreeTrial(null), true);

  const trialEndIso = '2026-12-27T00:00:00.000Z';
  const trialPayload = makePayload({
    startTime: START_ISO,
    lineItems: [
      {
        productId: 'gharkhata_premium_annual',
        expiryTime: trialEndIso,
        autoRenewingPlan: { autoRenewEnabled: true },
        offerDetails: { basePlanId: 'annual', offerId: 'free_trial_7d', offerTags: ['p7d'] },
      },
    ],
  });

  const activeTrial = evaluatePlaySubscription(trialPayload, 'gharkhata_premium_annual', CALLER_UID, NOW_MS);
  assert.equal(activeTrial.ok, true);
  assert.equal(activeTrial.isTrial, true);
  assert.equal(activeTrial.trialPeriod, 'P7D');
  assert.equal(activeTrial.offerId, 'free_trial_7d');
  assert.equal(activeTrial.basePlanId, 'annual');
  assert.equal(activeTrial.mappedPlan, 'premium');
  assert.equal(activeTrial.renewalStatus, 'auto_renewing');

  const trialRecord = buildEntitlementRecord({
    uid: CALLER_UID,
    tokenHash: hashSha256('trial-token-1'),
    evaluation: activeTrial,
    source: 'google_play_api_v3',
    nowMs: NOW_MS,
  });
  assert.equal(trialRecord.isTrial, true);
  assert.equal(trialRecord.hasUsedFreeTrial, true);
  assert.equal(isUserEligibleForFreeTrial(trialRecord), false);

  // After 7 days pass with no renewal, trial expires with TRIAL_EXPIRED
  const afterSevenDaysMs = Date.parse('2026-12-28T00:00:00.000Z');
  const expiredTrial = evaluatePlaySubscription(trialPayload, 'gharkhata_premium_annual', CALLER_UID, afterSevenDaysMs);
  assert.equal(expiredTrial.ok, false);
  assert.equal(expiredTrial.errorCode, 'TRIAL_EXPIRED');
  assert.equal(expiredTrial.status, 'expired');

  // After trial converts to 1-year paid renewal, isTrial becomes false while hasUsedFreeTrial stays true
  const convertedPayload = makePayload({
    startTime: START_ISO,
    lineItems: [
      {
        productId: 'gharkhata_premium_annual',
        expiryTime: FUTURE_ISO,
        autoRenewingPlan: { autoRenewEnabled: true },
        offerDetails: { basePlanId: 'annual', offerId: 'free_trial_7d' },
      },
    ],
  });
  assert.equal(
    isPlayFreeTrialOffer(convertedPayload.lineItems![0], Date.parse(START_ISO), Date.parse(FUTURE_ISO)),
    false
  );
  const convertedEval = evaluatePlaySubscription(convertedPayload, 'gharkhata_premium_annual', CALLER_UID, NOW_MS);
  const convertedRecord = buildEntitlementRecord({
    uid: CALLER_UID,
    tokenHash: hashSha256('trial-token-1'),
    evaluation: convertedEval,
    source: 'google_play_rtdn',
    previous: trialRecord,
    nowMs: NOW_MS,
  });
  assert.equal(convertedRecord.isTrial, false);
  assert.equal(convertedRecord.hasUsedFreeTrial, true);
  assert.equal(isUserEligibleForFreeTrial(convertedRecord), false);
});

test('firestore.rules blocks client writes to subscription entitlements, token locks, webhook events, and enforces 7-day trial bound', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rulesText, /match \/subscriptions\/\{userId\}[\s\S]*?allow create, update, delete: if false;/);
  assert.match(rulesText, /match \/billingTokens\/\{tokenHash\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesText, /match \/billingEvents\/\{eventId\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesText, /duration\.value\(8, 'd'\)/);
  assert.doesNotMatch(rulesText, /duration\.value\(32, 'd'\)/);
});

test('verifyFirebaseIdToken rejects malformed and unsigned tokens before any claim trust', async () => {
  await assert.rejects(
    () => verifyFirebaseIdToken('not-a-jwt', 'test-gharkhata-project'),
    /Malformed Firebase ID token/
  );

  const unsignedHeader = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ aud: 'test-gharkhata-project', iss: 'https://securetoken.google.com/test-gharkhata-project', sub: CALLER_UID })
  ).toString('base64url');
  await assert.rejects(
    () => verifyFirebaseIdToken(`${unsignedHeader}.${payload}.sig`, 'test-gharkhata-project'),
    /Unsupported token algorithm/
  );
});
