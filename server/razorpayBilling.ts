import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  buildEntitlementRecord,
  type EvaluatedPlayEntitlement,
  FREE_TRIAL_DAYS,
  FREE_TRIAL_ISO_PERIOD,
  hashSha256,
  isValidFirestoreDocId,
  type PaidPlanId,
  timingSafeStringEqual,
} from './billingSecurity.ts';
import type { AsyncBillingStore } from './firestoreBillingStore.ts';

export const RAZORPAY_API_BASE_URL = 'https://api.razorpay.com/v1';
export const RAZORPAY_BILLING_PLATFORM = 'web_razorpay' as const;

export interface RazorpayEnvInput {
  enabled?: string;
  keyId?: string;
  keySecret?: string;
  webhookSecret?: string;
  premiumPlanId?: string;
  familyProPlanId?: string;
  trialDays?: string;
}

export interface ResolvedRazorpayConfig {
  enabled: boolean;
  configured: boolean;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  planIds: Record<PaidPlanId, string>;
  trialDays: number;
  reason?: string;
}

export interface RazorpaySubscriptionEntity {
  id: string;
  plan_id: string;
  status: string;
  current_start?: number | null;
  current_end?: number | null;
  ended_at?: number | null;
  start_at?: number | null;
  charge_at?: number | null;
  expire_by?: number | null;
  paid_count?: number;
  remaining_count?: number;
  short_url?: string | null;
  notes?: Record<string, unknown> | null;
}

export interface RazorpayWebhookPayload {
  entity?: string;
  account_id?: string;
  event?: string;
  payload?: {
    subscription?: { entity?: RazorpaySubscriptionEntity };
    payment?: { entity?: { id?: string; amount?: number; amount_refunded?: number; status?: string; notes?: Record<string, unknown> } };
    refund?: { entity?: { id?: string; payment_id?: string; amount?: number; status?: string; notes?: Record<string, unknown> } };
  };
}

function isPlaceholder(v: string): boolean {
  return !v || /^(REPLACE_WITH_|MY_|YOUR_|TODO|CHANGEME)/i.test(v) || /^<[^>]+>$/.test(v);
}

export function isValidRazorpayId(id: string, prefix: 'sub_' | 'pay_' | 'plan_' | 'rfnd_'): boolean {
  return id.startsWith(prefix) && /^[a-zA-Z0-9_]{8,64}$/.test(id);
}

export function makeRazorpayTokenHash(subscriptionId: string): string {
  return hashSha256(`rzp_sub:${subscriptionId}`);
}

export function resolveRazorpayConfig(env: RazorpayEnvInput): ResolvedRazorpayConfig {
  const enabled = (env.enabled || '').trim().toLowerCase() === 'true';
  const keyId = (env.keyId || '').trim();
  const keySecret = (env.keySecret || '').trim();
  const webhookSecret = (env.webhookSecret || '').trim();
  const premiumPlanId = (env.premiumPlanId || '').trim();
  const familyProPlanId = (env.familyProPlanId || '').trim();
  const rawTrialDays = Number(env.trialDays || FREE_TRIAL_DAYS);
  const trialDays = Number.isInteger(rawTrialDays) && rawTrialDays >= 0 && rawTrialDays <= 30
    ? rawTrialDays
    : FREE_TRIAL_DAYS;

  if (!enabled) {
    return {
      enabled: false,
      configured: false,
      keyId: '',
      keySecret: '',
      webhookSecret: '',
      planIds: { premium: '', family_pro: '' },
      trialDays,
      reason: 'Razorpay web billing is disabled (set RAZORPAY_ENABLED="true" once configured).',
    };
  }

  const missing: string[] = [];
  if (isPlaceholder(keyId) || !/^rzp_(test|live)_[a-zA-Z0-9]+$/.test(keyId)) missing.push('RAZORPAY_KEY_ID');
  if (isPlaceholder(keySecret) || keySecret.length < 10) missing.push('RAZORPAY_KEY_SECRET');
  if (isPlaceholder(webhookSecret) || webhookSecret.length < 10) missing.push('RAZORPAY_WEBHOOK_SECRET');
  if (isPlaceholder(premiumPlanId) || !isValidRazorpayId(premiumPlanId, 'plan_')) {
    missing.push('RAZORPAY_PLAN_ID_PREMIUM_ANNUAL');
  }
  if (isPlaceholder(familyProPlanId) || !isValidRazorpayId(familyProPlanId, 'plan_')) {
    missing.push('RAZORPAY_PLAN_ID_FAMILY_PRO_ANNUAL');
  }

  if (missing.length > 0) {
    return {
      enabled: true,
      configured: false,
      keyId: '',
      keySecret: '',
      webhookSecret: '',
      planIds: { premium: '', family_pro: '' },
      trialDays,
      reason: `Missing or invalid Razorpay configuration: ${missing.join(', ')}`,
    };
  }

  return {
    enabled: true,
    configured: true,
    keyId,
    keySecret,
    webhookSecret,
    planIds: {
      premium: premiumPlanId,
      family_pro: familyProPlanId,
    },
    trialDays,
  };
}

/**
 * Verifies Razorpay Checkout subscription payment signature:
 * HMAC_SHA256(`${paymentId}|${subscriptionId}`, keySecret) compared in constant time.
 */
export function verifyRazorpayPaymentSignature(params: {
  paymentId: string;
  subscriptionId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const { paymentId, subscriptionId, signature, keySecret } = params;
  if (!paymentId || !subscriptionId || !signature || !keySecret) return false;
  if (!isValidRazorpayId(paymentId, 'pay_') || !isValidRazorpayId(subscriptionId, 'sub_')) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${paymentId}|${subscriptionId}`, 'utf8')
    .digest('hex');
  return timingSafeStringEqual(expected, signature.trim().toLowerCase());
}

/**
 * Verifies Razorpay webhook X-Razorpay-Signature against the exact raw request Buffer.
 * Never verify against re-serialized JSON.
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer;
  signature: string;
  webhookSecret: string;
}): boolean {
  const { rawBody, signature, webhookSecret } = params;
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || !signature || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  return timingSafeStringEqual(expected, signature.trim().toLowerCase());
}

/**
 * Computes delayed start_at Unix timestamp (seconds) ONLY when the server has
 * verified trial eligibility. Otherwise returns undefined for immediate paid billing.
 */
export function computeRazorpayTrialStartAtSec(params: {
  nowSec: number;
  trialDays: number;
  trialEligible: boolean;
}): number | undefined {
  const { nowSec, trialDays, trialEligible } = params;
  if (!trialEligible || !Number.isInteger(trialDays) || trialDays <= 0) {
    return undefined;
  }
  return Math.floor(nowSec) + trialDays * 24 * 60 * 60;
}

export function resolvePlanKeyFromRazorpayPlanId(
  planId: string,
  planIds: Record<PaidPlanId, string>
): PaidPlanId | null {
  if (planId && planId === planIds.family_pro) return 'family_pro';
  if (planId && planId === planIds.premium) return 'premium';
  return null;
}

/**
 * Evaluates an authoritative Razorpay Subscription entity fetched from Razorpay API.
 * Never trusts client-claimed plan, price, trial status, or expiry. Fails closed on unknown states.
 */
export function evaluateRazorpaySubscription(params: {
  subscription: RazorpaySubscriptionEntity;
  planIds: Record<PaidPlanId, string>;
  callerUid: string;
  isTestKey?: boolean;
  nowMs?: number;
}): EvaluatedPlayEntitlement {
  const { subscription, planIds, callerUid, isTestKey = false, nowMs = Date.now() } = params;
  const state = String(subscription?.status || 'unknown').toLowerCase();
  const planId = typeof subscription?.plan_id === 'string' ? subscription.plan_id.trim() : '';
  const mappedTier = resolvePlanKeyFromRazorpayPlanId(planId, planIds);

  const notesUid = typeof subscription?.notes?.userId === 'string' ? subscription.notes.userId.trim() : '';
  const accountBound = Boolean(notesUid && notesUid === callerUid);
  if (notesUid && notesUid !== callerUid) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'ACCOUNT_MISMATCH',
      error: 'This subscription belongs to a different GharKhata account.',
      subscriptionState: state,
      status: 'unknown',
      productId: planId || null,
      basePlanId: 'annual',
      offerId: null,
      isTrial: false,
      trialPeriod: null,
      mappedPlan: null,
      startTimeMs: null,
      expiryTimeMs: null,
      renewalStatus: 'unknown',
      needsAcknowledgement: false,
      latestOrderId: subscription.id || '',
      autoRenewEnabled: false,
      accountBound: false,
      isTestPurchase: isTestKey,
    };
  }

  if (!mappedTier) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'UNKNOWN_PLAN',
      error: 'Unrecognized Razorpay subscription plan ID.',
      subscriptionState: state,
      status: 'unknown',
      productId: planId || null,
      basePlanId: 'annual',
      offerId: null,
      isTrial: false,
      trialPeriod: null,
      mappedPlan: null,
      startTimeMs: null,
      expiryTimeMs: null,
      renewalStatus: 'unknown',
      needsAcknowledgement: false,
      latestOrderId: subscription.id || '',
      autoRenewEnabled: false,
      accountBound,
      isTestPurchase: isTestKey,
    };
  }

  const startSec = typeof subscription.current_start === 'number' && subscription.current_start > 0
    ? subscription.current_start
    : typeof subscription.start_at === 'number' && subscription.start_at > 0
    ? subscription.start_at
    : null;
  const endSec = typeof subscription.current_end === 'number' && subscription.current_end > 0
    ? subscription.current_end
    : typeof subscription.charge_at === 'number' && subscription.charge_at > 0
    ? subscription.charge_at
    : typeof subscription.ended_at === 'number' && subscription.ended_at > 0
    ? subscription.ended_at
    : null;

  const startTimeMs = startSec ? startSec * 1000 : null;
  const expiryTimeMs = endSec ? endSec * 1000 : null;
  const paidCount = typeof subscription.paid_count === 'number' ? subscription.paid_count : 0;
  const noteTrial = subscription.notes?.trialApplied === 'true' || subscription.notes?.trialApplied === true;
  const isTrialWindow =
    state === 'authenticated' ||
    (noteTrial && paidCount === 0 && typeof subscription.start_at === 'number' && subscription.start_at * 1000 > nowMs);
  const trialPeriod = isTrialWindow ? FREE_TRIAL_ISO_PERIOD : null;
  const offerId = isTrialWindow ? 'razorpay_trial_7d' : null;
  const latestOrderId = typeof subscription.id === 'string' ? subscription.id : '';

  const base = {
    subscriptionState: state,
    productId: mappedTier === 'family_pro' ? 'gharkhata_family_pro_annual' : 'gharkhata_premium_annual',
    basePlanId: 'annual',
    offerId,
    isTrial: isTrialWindow,
    trialPeriod,
    startTimeMs,
    expiryTimeMs,
    needsAcknowledgement: false,
    latestOrderId,
    accountBound,
    isTestPurchase: isTestKey,
  };

  if (state === 'authenticated' || state === 'active') {
    const trialEndMs =
      state === 'authenticated' && typeof subscription.start_at === 'number' && subscription.start_at > 0
        ? subscription.start_at * 1000
        : expiryTimeMs;

    if (typeof trialEndMs === 'number' && trialEndMs <= nowMs) {
      return {
        ...base,
        ok: false,
        httpStatus: 400,
        errorCode: 'EXPIRED',
        error: isTrialWindow ? 'The 7-day free trial period has already ended.' : 'Subscription period has expired.',
        status: 'expired',
        mappedPlan: 'expired',
        expiryTimeMs: trialEndMs,
        renewalStatus: 'expired',
        autoRenewEnabled: false,
      };
    }

    if (typeof trialEndMs !== 'number') {
      // Fail closed if Razorpay did not return a billing period end timestamp for an active subscription
      return {
        ...base,
        ok: false,
        httpStatus: 502,
        errorCode: 'MISSING_EXPIRY',
        error: 'Subscription expiry timestamp is missing from payment provider response.',
        status: 'unknown',
        mappedPlan: null,
        renewalStatus: 'unknown',
        autoRenewEnabled: false,
      };
    }

    return {
      ...base,
      ok: true,
      httpStatus: 200,
      status: 'active',
      mappedPlan: mappedTier,
      expiryTimeMs: trialEndMs,
      renewalStatus: 'auto_renewing',
      autoRenewEnabled: true,
    };
  }

  if (state === 'pending') {
    return {
      ...base,
      ok: true,
      httpStatus: 200,
      status: 'grace_period',
      mappedPlan: mappedTier,
      renewalStatus: 'auto_renewing',
      autoRenewEnabled: true,
    };
  }

  if (state === 'halted') {
    return {
      ...base,
      ok: false,
      httpStatus: 402,
      errorCode: 'PAYMENT_HALTED',
      error: 'Payment failed repeatedly and the subscription is on hold. Please update your payment method.',
      status: 'on_hold',
      mappedPlan: 'expired',
      renewalStatus: 'paused',
      autoRenewEnabled: false,
    };
  }

  if (state === 'paused') {
    return {
      ...base,
      ok: false,
      httpStatus: 400,
      errorCode: 'SUBSCRIPTION_PAUSED',
      error: 'Subscription is currently paused.',
      status: 'expired',
      mappedPlan: 'expired',
      renewalStatus: 'paused',
      autoRenewEnabled: false,
    };
  }

  if (state === 'cancelled') {
    const stillInPaidWindow = typeof expiryTimeMs === 'number' && expiryTimeMs > nowMs;
    if (stillInPaidWindow) {
      return {
        ...base,
        ok: true,
        httpStatus: 200,
        status: 'canceled_active',
        mappedPlan: mappedTier,
        renewalStatus: 'canceled',
        autoRenewEnabled: false,
      };
    }
    return {
      ...base,
      ok: false,
      httpStatus: 400,
      errorCode: 'CANCELED',
      error: 'Subscription has been canceled.',
      status: 'canceled',
      mappedPlan: 'canceled',
      renewalStatus: 'canceled',
      autoRenewEnabled: false,
    };
  }

  if (state === 'completed' || state === 'expired') {
    return {
      ...base,
      ok: false,
      httpStatus: 400,
      errorCode: 'EXPIRED',
      error: 'Subscription has expired.',
      status: 'expired',
      mappedPlan: 'expired',
      renewalStatus: 'expired',
      autoRenewEnabled: false,
    };
  }

  if (state === 'created') {
    return {
      ...base,
      ok: false,
      httpStatus: 402,
      errorCode: 'AWAITING_AUTHORIZATION',
      error: 'Subscription authorization is still pending. Please complete checkout.',
      status: 'pending',
      mappedPlan: null,
      renewalStatus: 'pending',
      autoRenewEnabled: false,
    };
  }

  return {
    ...base,
    ok: false,
    httpStatus: 400,
    errorCode: 'UNRECOGNIZED_STATE',
    error: 'Unrecognized Razorpay subscription state; no entitlement granted.',
    status: 'unknown',
    mappedPlan: null,
    renewalStatus: 'unknown',
    autoRenewEnabled: false,
  };
}

function makeRazorpayAuthHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
}

export async function createRazorpaySubscriptionApi(params: {
  keyId: string;
  keySecret: string;
  planId: string;
  totalCount: number;
  startAtSec?: number;
  notes: Record<string, string>;
}): Promise<RazorpaySubscriptionEntity> {
  const body: Record<string, unknown> = {
    plan_id: params.planId,
    total_count: params.totalCount,
    quantity: 1,
    customer_notify: 1,
    notes: params.notes,
  };
  if (typeof params.startAtSec === 'number' && params.startAtSec > 0) {
    body.start_at = params.startAtSec;
  }
  const resp = await fetch(`${RAZORPAY_API_BASE_URL}/subscriptions`, {
    method: 'POST',
    headers: {
      Authorization: makeRazorpayAuthHeader(params.keyId, params.keySecret),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`RAZORPAY_CREATE_FAILED_${resp.status}`);
  }
  return (await resp.json()) as RazorpaySubscriptionEntity;
}

export async function fetchRazorpaySubscriptionApi(params: {
  keyId: string;
  keySecret: string;
  subscriptionId: string;
}): Promise<RazorpaySubscriptionEntity> {
  if (!isValidRazorpayId(params.subscriptionId, 'sub_')) {
    throw new Error('RAZORPAY_INVALID_SUB_ID');
  }
  const resp = await fetch(`${RAZORPAY_API_BASE_URL}/subscriptions/${encodeURIComponent(params.subscriptionId)}`, {
    method: 'GET',
    headers: {
      Authorization: makeRazorpayAuthHeader(params.keyId, params.keySecret),
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`RAZORPAY_FETCH_FAILED_${resp.status}`);
  }
  return (await resp.json()) as RazorpaySubscriptionEntity;
}

export async function cancelRazorpaySubscriptionApi(params: {
  keyId: string;
  keySecret: string;
  subscriptionId: string;
  cancelAtCycleEnd?: boolean;
}): Promise<RazorpaySubscriptionEntity> {
  if (!isValidRazorpayId(params.subscriptionId, 'sub_')) {
    throw new Error('RAZORPAY_INVALID_SUB_ID');
  }
  const resp = await fetch(
    `${RAZORPAY_API_BASE_URL}/subscriptions/${encodeURIComponent(params.subscriptionId)}/cancel`,
    {
      method: 'POST',
      headers: {
        Authorization: makeRazorpayAuthHeader(params.keyId, params.keySecret),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ cancel_at_cycle_end: params.cancelAtCycleEnd === false ? 0 : 1 }),
      signal: AbortSignal.timeout(15_000),
    }
  );
  if (!resp.ok) {
    throw new Error(`RAZORPAY_CANCEL_FAILED_${resp.status}`);
  }
  return (await resp.json()) as RazorpaySubscriptionEntity;
}

export interface RazorpayWebhookHandlerDeps {
  getConfig: () => ResolvedRazorpayConfig;
  getStore: () => AsyncBillingStore | null;
  fetchSubscription?: typeof fetchRazorpaySubscriptionApi;
  nowMs?: () => number;
  logWarn?: (msg: string) => void;
  logError?: (msg: string) => void;
}

/**
 * Hardened raw-body webhook handler for Razorpay Subscriptions.
 * Guarantees:
 * - Verifies X-Razorpay-Signature against exact raw Buffer using timing-safe HMAC-SHA256
 * - Fails closed (503) when Razorpay or durable store is unconfigured
 * - Atomic event deduplication via /billingEvents/rzp_<eventId>
 * - Re-fetches authoritative subscription state from Razorpay API before updating entitlement
 * - Handles full refunds by marking entitlement revoked
 */
export function createRazorpayWebhookHandler(deps: RazorpayWebhookHandlerDeps) {
  const fetchSub = deps.fetchSubscription ?? fetchRazorpaySubscriptionApi;
  const logWarn = deps.logWarn ?? ((m: string) => console.warn(m));
  const logError = deps.logError ?? ((m: string) => console.error(m));

  return async (req: Request, res: Response): Promise<void> => {
    try {
      const cfg = deps.getConfig();
      if (!cfg.configured) {
        res.status(503).json({
          received: false,
          errorCode: 'RAZORPAY_NOT_CONFIGURED',
          error: 'Razorpay webhook is not configured.',
        });
        return;
      }

      const store = deps.getStore();
      if (!store) {
        res.status(503).json({
          received: false,
          errorCode: 'BILLING_STORE_UNAVAILABLE',
          error: 'Durable production entitlement store is unavailable.',
        });
        return;
      }

      const rawBody = req.body;
      if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
        res.status(400).json({
          received: false,
          errorCode: 'RAW_BODY_REQUIRED',
          error: 'Webhook requires raw JSON request body.',
        });
        return;
      }

      const signature = typeof req.headers['x-razorpay-signature'] === 'string'
        ? req.headers['x-razorpay-signature'].trim()
        : '';
      if (!verifyRazorpayWebhookSignature({ rawBody, signature, webhookSecret: cfg.webhookSecret })) {
        logWarn('[Razorpay Webhook] Rejected invalid signature.');
        res.status(401).json({
          received: false,
          errorCode: 'INVALID_SIGNATURE',
          error: 'Invalid Razorpay webhook signature.',
        });
        return;
      }

      let parsed: RazorpayWebhookPayload;
      try {
        parsed = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhookPayload;
      } catch {
        res.status(400).json({
          received: false,
          errorCode: 'INVALID_JSON',
          error: 'Malformed webhook JSON payload.',
        });
        return;
      }

      const eventName = typeof parsed.event === 'string' ? parsed.event.trim() : '';
      const rawEventId = typeof req.headers['x-razorpay-event-id'] === 'string'
        ? req.headers['x-razorpay-event-id'].trim()
        : '';
      const eventKey = rawEventId
        ? `rzp_${rawEventId}`
        : `rzp_hash_${hashSha256(rawBody.toString('utf8')).slice(0, 48)}`;

      const isFirstDelivery = await store.checkAndMarkRtdnMessage(eventKey, 'web_webhook');
      if (!isFirstDelivery) {
        res.json({ received: true, duplicate: true, event: eventName });
        return;
      }

      const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
      const subIdFromEvent = parsed.payload?.subscription?.entity?.id?.trim() || '';

      // Handle full refund revocation events when subscriptionId is linked via notes
      if (eventName === 'refund.processed' || eventName === 'payment.refunded') {
        const paymentEntity = parsed.payload?.payment?.entity;
        const refundEntity = parsed.payload?.refund?.entity;
        const notesSubId =
          (typeof refundEntity?.notes?.subscriptionId === 'string' ? refundEntity.notes.subscriptionId.trim() : '') ||
          (typeof paymentEntity?.notes?.subscriptionId === 'string' ? paymentEntity.notes.subscriptionId.trim() : '') ||
          subIdFromEvent;
        const isFullRefund =
          eventName === 'refund.processed' ||
          (typeof paymentEntity?.amount === 'number' &&
            typeof paymentEntity?.amount_refunded === 'number' &&
            paymentEntity.amount_refunded >= paymentEntity.amount);

        if (notesSubId && isValidRazorpayId(notesSubId, 'sub_') && isFullRefund) {
          const tokenHash = makeRazorpayTokenHash(notesSubId);
          const ownerUid = await store.getTokenOwner(tokenHash);
          if (ownerUid && ownerUid !== 'deleted_account') {
            const previous = await store.getEntitlement(ownerUid);
            await store.saveEntitlement({
              userId: ownerUid,
              householdId: previous?.householdId ?? null,
              platform: RAZORPAY_BILLING_PLATFORM,
              productId: previous?.productId ?? null,
              basePlanId: previous?.basePlanId ?? 'annual',
              offerId: previous?.offerId ?? null,
              plan: 'expired',
              status: 'revoked',
              isTrial: false,
              hasUsedFreeTrial: Boolean(previous?.hasUsedFreeTrial),
              purchaseTokenHash: tokenHash,
              latestOrderId: notesSubId,
              startTimeMs: previous?.startTimeMs ?? null,
              expiryTimeMs: nowMs,
              renewalStatus: 'canceled',
              autoRenewEnabled: false,
              lastVerifiedAtMs: nowMs,
              verificationSource: 'razorpay_webhook',
              isTestPurchase: cfg.keyId.startsWith('rzp_test_'),
            });
            res.json({ received: true, duplicate: false, event: eventName, ownerUpdated: true, revoked: true });
            return;
          }
        }
        res.json({ received: true, duplicate: false, event: eventName, ownerUpdated: false });
        return;
      }

      if (subIdFromEvent && isValidRazorpayId(subIdFromEvent, 'sub_')) {
        let authoritative: RazorpaySubscriptionEntity;
        try {
          authoritative = await fetchSub({
            keyId: cfg.keyId,
            keySecret: cfg.keySecret,
            subscriptionId: subIdFromEvent,
          });
        } catch {
          logError('[Razorpay Webhook] Authoritative subscription fetch failed.');
          res.status(502).json({
            received: false,
            errorCode: 'RAZORPAY_API_UNAVAILABLE',
            error: 'Could not verify subscription state with Razorpay right now.',
          });
          return;
        }

        const tokenHash = makeRazorpayTokenHash(subIdFromEvent);
        const ownerUid =
          (await store.getTokenOwner(tokenHash)) ||
          (typeof authoritative.notes?.userId === 'string' && isValidFirestoreDocId(authoritative.notes.userId.trim())
            ? authoritative.notes.userId.trim()
            : '');

        if (ownerUid && ownerUid !== 'deleted_account') {
          const previous = await store.getEntitlement(ownerUid);
          const evaluation = evaluateRazorpaySubscription({
            subscription: authoritative,
            planIds: cfg.planIds,
            callerUid: ownerUid,
            isTestKey: cfg.keyId.startsWith('rzp_test_'),
            nowMs,
          });
          const householdIdFromNote =
            typeof authoritative.notes?.householdId === 'string' && isValidFirestoreDocId(authoritative.notes.householdId.trim())
              ? authoritative.notes.householdId.trim()
              : null;

          await store.saveEntitlement(
            buildEntitlementRecord({
              uid: ownerUid,
              householdId: previous?.householdId || householdIdFromNote,
              platform: RAZORPAY_BILLING_PLATFORM,
              tokenHash,
              evaluation,
              source: 'razorpay_webhook',
              previous,
              nowMs,
            })
          );
          res.json({
            received: true,
            duplicate: false,
            event: eventName,
            authoritativeState: evaluation.subscriptionState,
            mappedPlan: evaluation.mappedPlan,
            ownerUpdated: true,
          });
          return;
        }
      }

      res.json({ received: true, duplicate: false, event: eventName, ownerUpdated: false });
    } catch {
      logError('[Razorpay Webhook] Unexpected processing error.');
      res.status(500).json({
        received: false,
        errorCode: 'RAZORPAY_WEBHOOK_ERROR',
        error: 'Failed to process webhook event.',
      });
    }
  };
}
