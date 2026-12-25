import crypto from 'crypto';

export const FREE_TRIAL_DAYS = 7;
export const FREE_TRIAL_ISO_PERIOD = 'P7D';
export const SUPPORTED_BILLING_PLATFORM = 'android_google_play' as const;
export type BillingPlatform = 'android_google_play' | 'web_razorpay';

export type PlayProductId = 'gharkhata_premium_annual' | 'gharkhata_family_pro_annual';
export type PaidPlanId = 'premium' | 'family_pro';
export type MappedEntitlementPlan = PaidPlanId | 'canceled' | 'expired' | null;
export type BillingLifecycleStatus =
  | 'active'
  | 'grace_period'
  | 'canceled_active'
  | 'pending'
  | 'on_hold'
  | 'canceled'
  | 'expired'
  | 'revoked'
  | 'unknown';
export type RenewalStatus = 'auto_renewing' | 'non_renewing' | 'canceled' | 'paused' | 'expired' | 'pending' | 'unknown';
export type VerificationSource =
  | 'google_play_api_v3'
  | 'google_play_rtdn'
  | 'razorpay_api'
  | 'razorpay_webhook'
  | 'web_webhook'
  | 'none';

export const PLAY_PRODUCT_TO_PLAN: Record<PlayProductId, PaidPlanId> = {
  gharkhata_premium_annual: 'premium',
  gharkhata_family_pro_annual: 'family_pro',
};

export interface PlaySubscriptionLineItem {
  productId?: string;
  expiryTime?: string;
  autoRenewingPlan?: {
    autoRenewEnabled?: boolean;
  };
  offerDetails?: {
    basePlanId?: string;
    offerId?: string;
    offerTags?: string[];
  };
}

export interface PlaySubscriptionV2Response {
  kind?: string;
  startTime?: string;
  regionCode?: string;
  subscriptionState?: string;
  latestOrderId?: string;
  acknowledgementState?: string;
  lineItems?: PlaySubscriptionLineItem[];
  externalAccountIdentifiers?: {
    externalAccountId?: string;
    obfuscatedExternalAccountId?: string;
    obfuscatedExternalProfileId?: string;
  };
  canceledStateContext?: {
    userInitiatedCancellation?: unknown;
    systemInitiatedCancellation?: unknown;
    developerInitiatedCancellation?: unknown;
    replacementCancellation?: unknown;
  };
  testPurchase?: Record<string, unknown>;
}

export interface EvaluatedPlayEntitlement {
  ok: boolean;
  httpStatus: number;
  errorCode?: string;
  error?: string;
  subscriptionState: string;
  status: BillingLifecycleStatus;
  productId: string | null;
  basePlanId: string | null;
  offerId: string | null;
  isTrial: boolean;
  trialPeriod: string | null;
  mappedPlan: MappedEntitlementPlan;
  startTimeMs: number | null;
  expiryTimeMs: number | null;
  renewalStatus: RenewalStatus;
  needsAcknowledgement: boolean;
  latestOrderId: string;
  autoRenewEnabled: boolean;
  accountBound: boolean;
  isTestPurchase: boolean;
}

/**
 * Canonical durable Firestore record shape for `/subscriptions/{userId}`.
 * NEVER stores raw purchaseToken, only its SHA-256 hash (`purchaseTokenHash`).
 * Client rules enforce read-only access for the owner; writes are server-only.
 */
export interface SubscriptionEntitlementRecord {
  userId: string;
  householdId: string | null;
  platform: BillingPlatform;
  productId: string | null;
  basePlanId: string | null;
  offerId: string | null;
  plan: 'free' | 'premium' | 'family_pro' | 'expired' | 'canceled';
  status: BillingLifecycleStatus;
  isTrial: boolean;
  hasUsedFreeTrial: boolean;
  purchaseTokenHash: string | null;
  latestOrderId: string;
  startTimeMs: number | null;
  expiryTimeMs: number | null;
  renewalStatus: RenewalStatus;
  autoRenewEnabled: boolean;
  lastVerifiedAtMs: number;
  verificationSource: VerificationSource;
  isTestPurchase: boolean;
}

export interface PlayServiceAccountCredentials {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export function hashSha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (!a || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isValidFirestoreDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function isValidAndroidPackageName(pkg: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg) && pkg.length <= 150;
}

/**
 * Detects whether a Google Play subscriptionsv2 line item represents a 7-day free trial offer.
 * Relies strictly on Google Play's returned offerDetails & start/expiry window — never client flags.
 */
export function isPlayFreeTrialOffer(item: PlaySubscriptionLineItem, startTimeMs: number | null, expiryTimeMs: number | null): boolean {
  const offerId = (item.offerDetails?.offerId || '').toLowerCase();
  const tags = Array.isArray(item.offerDetails?.offerTags)
    ? item.offerDetails!.offerTags.map((t) => String(t).toLowerCase())
    : [];
  const taggedTrial =
    offerId.includes('trial') || offerId.includes('7d') || tags.some((t) => t.includes('trial') || t === 'p7d');

  if (!taggedTrial) return false;
  if (typeof startTimeMs === 'number' && typeof expiryTimeMs === 'number' && expiryTimeMs > startTimeMs) {
    const durationDays = (expiryTimeMs - startTimeMs) / (24 * 60 * 60 * 1000);
    // Allow small clock/renewal skew around the 7-day trial window
    if (durationDays <= 10) return true;
    // If duration exceeded the trial window, the user has converted to the paid annual cycle
    return false;
  }
  return true;
}

/**
 * Server-side check for whether a user account may receive the 7-day free trial.
 * Google Play enforces per-Google-account eligibility at checkout, and our backend
 * adds a second guard per GharKhata account so trials cannot be abused repeatedly.
 */
export function isUserEligibleForFreeTrial(record: SubscriptionEntitlementRecord | null): boolean {
  if (!record) return true;
  if (record.hasUsedFreeTrial) return false;
  if (record.isTrial) return false;
  if (
    record.status === 'active' ||
    record.status === 'grace_period' ||
    record.status === 'canceled_active' ||
    record.status === 'canceled' ||
    record.status === 'expired' ||
    record.status === 'revoked' ||
    record.status === 'on_hold'
  ) {
    return false;
  }
  return true;
}

/**
 * Maps Google Play RTDN notificationType integers to canonical lifecycle descriptions.
 * Authoritative entitlement state is always re-fetched via subscriptionsv2.get before acting.
 */
export const PLAY_RTDN_LIFECYCLE_MAP: Record<
  number,
  { status: string; mappedPlan: MappedEntitlementPlan }
> = {
  1: { status: 'SUBSCRIPTION_RECOVERED', mappedPlan: null },
  2: { status: 'SUBSCRIPTION_RENEWED', mappedPlan: null },
  3: { status: 'SUBSCRIPTION_CANCELED', mappedPlan: 'canceled' },
  4: { status: 'SUBSCRIPTION_PURCHASED', mappedPlan: null },
  5: { status: 'SUBSCRIPTION_ON_HOLD', mappedPlan: 'expired' },
  6: { status: 'SUBSCRIPTION_IN_GRACE_PERIOD', mappedPlan: null },
  7: { status: 'SUBSCRIPTION_RESTARTED', mappedPlan: null },
  8: { status: 'SUBSCRIPTION_PRICE_CHANGE_CONFIRMED', mappedPlan: null },
  9: { status: 'SUBSCRIPTION_DEFERRED', mappedPlan: null },
  10: { status: 'SUBSCRIPTION_PAUSED', mappedPlan: 'expired' },
  11: { status: 'SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED', mappedPlan: null },
  12: { status: 'SUBSCRIPTION_REVOKED', mappedPlan: 'expired' },
  13: { status: 'SUBSCRIPTION_EXPIRED', mappedPlan: 'expired' },
  20: { status: 'SUBSCRIPTION_PENDING_PURCHASE_CANCELED', mappedPlan: 'expired' },
};

/**
 * Pure server-side evaluation of a Google Play Developer API subscriptionsv2 payload.
 * Never trusts client-claimed plan, price, trial status, or expiry. Fails closed on unknown states.
 */
export function evaluatePlaySubscription(
  payload: PlaySubscriptionV2Response,
  expectedProductId: string,
  callerUid: string,
  nowMs = Date.now()
): EvaluatedPlayEntitlement {
  const state = String(payload.subscriptionState || 'SUBSCRIPTION_STATE_UNSPECIFIED');
  const lineItems = Array.isArray(payload.lineItems) ? payload.lineItems : [];
  const matchingItem = lineItems.find((item) => item.productId === expectedProductId);
  const startTimeMsRaw = payload.startTime ? Date.parse(payload.startTime) : null;
  const startTimeMs =
    typeof startTimeMsRaw === 'number' && Number.isFinite(startTimeMsRaw) ? startTimeMsRaw : null;
  const isTestPurchase = Boolean(payload.testPurchase);

  if (!matchingItem || !(expectedProductId in PLAY_PRODUCT_TO_PLAN)) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'PRODUCT_MISMATCH',
      error: 'Google Play purchase does not contain the requested subscription product.',
      subscriptionState: state,
      status: 'unknown',
      productId: matchingItem?.productId || null,
      basePlanId: matchingItem?.offerDetails?.basePlanId || null,
      offerId: matchingItem?.offerDetails?.offerId || null,
      isTrial: false,
      trialPeriod: null,
      mappedPlan: null,
      startTimeMs,
      expiryTimeMs: null,
      renewalStatus: 'unknown',
      needsAcknowledgement: false,
      latestOrderId: (payload.latestOrderId || '').slice(0, 120),
      autoRenewEnabled: false,
      accountBound: false,
      isTestPurchase,
    };
  }

  const targetPlan = PLAY_PRODUCT_TO_PLAN[expectedProductId as PlayProductId];
  const basePlanId = matchingItem.offerDetails?.basePlanId || null;
  const offerId = matchingItem.offerDetails?.offerId || null;
  const expiryTimeMsRaw = matchingItem.expiryTime ? Date.parse(matchingItem.expiryTime) : null;
  const expiryTimeMs =
    typeof expiryTimeMsRaw === 'number' && Number.isFinite(expiryTimeMsRaw) ? expiryTimeMsRaw : null;
  const hasFutureExpiry = typeof expiryTimeMs === 'number' && expiryTimeMs > nowMs;
  const autoRenewEnabled = Boolean(matchingItem.autoRenewingPlan?.autoRenewEnabled);
  const acked = payload.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
  const isTrial = isPlayFreeTrialOffer(matchingItem, startTimeMs, expiryTimeMs);
  const trialPeriod = isTrial ? FREE_TRIAL_ISO_PERIOD : null;

  // Enforce account binding when Google Play includes obfuscatedExternalAccountId
  const obfuscated = payload.externalAccountIdentifiers?.obfuscatedExternalAccountId?.trim() || '';
  let accountBound = false;
  if (obfuscated) {
    const uidHash = hashSha256(callerUid);
    const matches =
      timingSafeStringEqual(obfuscated, uidHash) || timingSafeStringEqual(obfuscated, callerUid);
    if (!matches) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: 'ACCOUNT_MISMATCH',
        error: 'This Google Play purchase is bound to a different GharKhata account.',
        subscriptionState: state,
        status: 'unknown',
        productId: expectedProductId,
        basePlanId,
        offerId,
        isTrial: false,
        trialPeriod: null,
        mappedPlan: null,
        startTimeMs,
        expiryTimeMs,
        renewalStatus: 'unknown',
        needsAcknowledgement: false,
        latestOrderId: (payload.latestOrderId || '').slice(0, 120),
        autoRenewEnabled,
        accountBound: false,
        isTestPurchase,
      };
    }
    accountBound = true;
  }

  const base = {
    subscriptionState: state,
    productId: expectedProductId,
    basePlanId,
    offerId,
    isTrial,
    trialPeriod,
    startTimeMs,
    expiryTimeMs,
    latestOrderId: (payload.latestOrderId || '').slice(0, 120),
    autoRenewEnabled,
    accountBound,
    isTestPurchase,
  };

  switch (state) {
    case 'SUBSCRIPTION_STATE_ACTIVE':
      if (!hasFutureExpiry) {
        return {
          ...base,
          ok: false,
          httpStatus: 400,
          errorCode: isTrial ? 'TRIAL_EXPIRED' : 'EXPIRED',
          error: isTrial
            ? 'The 7-day free trial period has already ended.'
            : 'Subscription expiry timestamp has already passed.',
          status: 'expired',
          mappedPlan: 'expired',
          renewalStatus: 'expired',
          needsAcknowledgement: false,
        };
      }
      return {
        ...base,
        ok: true,
        httpStatus: 200,
        status: 'active',
        mappedPlan: targetPlan,
        renewalStatus: autoRenewEnabled ? 'auto_renewing' : 'non_renewing',
        needsAcknowledgement: !acked,
      };

    case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
      return {
        ...base,
        ok: true,
        httpStatus: 200,
        status: 'grace_period',
        mappedPlan: targetPlan,
        renewalStatus: autoRenewEnabled ? 'auto_renewing' : 'non_renewing',
        needsAcknowledgement: false,
      };

    case 'SUBSCRIPTION_STATE_CANCELED': {
      if (payload.canceledStateContext?.developerInitiatedCancellation) {
        return {
          ...base,
          ok: false,
          httpStatus: 200,
          errorCode: 'SUBSCRIPTION_REVOKED',
          error: 'This subscription was refunded or revoked in Google Play.',
          status: 'revoked',
          mappedPlan: 'expired',
          renewalStatus: 'canceled',
          needsAcknowledgement: false,
        };
      }
      return {
        ...base,
        ok: hasFutureExpiry,
        httpStatus: 200,
        status: hasFutureExpiry ? 'canceled_active' : 'canceled',
        mappedPlan: hasFutureExpiry ? targetPlan : 'canceled',
        renewalStatus: 'canceled',
        needsAcknowledgement: false,
      };
    }

    case 'SUBSCRIPTION_STATE_PENDING':
      return {
        ...base,
        ok: false,
        httpStatus: 202,
        errorCode: 'PAYMENT_PENDING',
        error: 'Payment is pending in Google Play. Paid features will unlock once Google confirms settlement.',
        status: 'pending',
        mappedPlan: null,
        renewalStatus: 'pending',
        needsAcknowledgement: false,
      };

    case 'SUBSCRIPTION_STATE_ON_HOLD':
    case 'SUBSCRIPTION_STATE_PAUSED':
      return {
        ...base,
        ok: false,
        httpStatus: 200,
        errorCode: 'SUBSCRIPTION_ON_HOLD',
        error: 'Subscription is on hold or paused in Google Play.',
        status: 'on_hold',
        mappedPlan: 'expired',
        renewalStatus: state === 'SUBSCRIPTION_STATE_PAUSED' ? 'paused' : 'non_renewing',
        needsAcknowledgement: false,
      };

    case 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED':
    case 'SUBSCRIPTION_STATE_EXPIRED':
      return {
        ...base,
        ok: false,
        httpStatus: 200,
        errorCode: isTrial ? 'TRIAL_EXPIRED' : 'SUBSCRIPTION_EXPIRED',
        error: isTrial ? 'The 7-day free trial has expired.' : 'Subscription has expired or was revoked.',
        status: 'expired',
        mappedPlan: 'expired',
        renewalStatus: 'expired',
        needsAcknowledgement: false,
      };

    default:
      return {
        ...base,
        ok: false,
        httpStatus: 400,
        errorCode: 'UNKNOWN_STATE',
        error: 'Unrecognized Google Play subscription state; no entitlement granted.',
        status: 'unknown',
        mappedPlan: null,
        renewalStatus: 'unknown',
        needsAcknowledgement: false,
      };
  }
}

export function buildEntitlementRecord(params: {
  uid: string;
  householdId?: string | null;
  platform?: BillingPlatform;
  tokenHash: string | null;
  evaluation: EvaluatedPlayEntitlement;
  source: VerificationSource;
  previous?: SubscriptionEntitlementRecord | null;
  nowMs?: number;
}): SubscriptionEntitlementRecord {
  const {
    uid,
    householdId = null,
    platform = SUPPORTED_BILLING_PLATFORM,
    tokenHash,
    evaluation,
    source,
    previous = null,
    nowMs = Date.now(),
  } = params;
  const plan: SubscriptionEntitlementRecord['plan'] =
    evaluation.mappedPlan === 'premium' ||
    evaluation.mappedPlan === 'family_pro' ||
    evaluation.mappedPlan === 'expired' ||
    evaluation.mappedPlan === 'canceled'
      ? evaluation.mappedPlan
      : 'free';

  const hadTrialBefore = Boolean(previous?.hasUsedFreeTrial || previous?.isTrial);
  const usedTrialNow = evaluation.isTrial || (Boolean(evaluation.offerId) && evaluation.offerId!.toLowerCase().includes('trial'));

  return {
    userId: uid,
    householdId: householdId && isValidFirestoreDocId(householdId) ? householdId : previous?.householdId ?? null,
    platform,
    productId: evaluation.productId,
    basePlanId: evaluation.basePlanId,
    offerId: evaluation.offerId,
    plan,
    status: evaluation.status,
    isTrial: evaluation.isTrial,
    hasUsedFreeTrial: hadTrialBefore || usedTrialNow,
    purchaseTokenHash: tokenHash,
    latestOrderId: evaluation.latestOrderId,
    startTimeMs: evaluation.startTimeMs,
    expiryTimeMs: evaluation.expiryTimeMs,
    renewalStatus: evaluation.renewalStatus,
    autoRenewEnabled: evaluation.autoRenewEnabled,
    lastVerifiedAtMs: nowMs,
    verificationSource: source,
    isTestPurchase: evaluation.isTestPurchase,
  };
}

export interface SubscriptionEntitlementStore {
  readonly mode: 'ephemeral_memory' | 'firestore_admin';
  readonly durable: boolean;
  claimOrVerifyToken(tokenHash: string, uid: string): { allowed: boolean; ownerUid: string };
  getTokenOwner(tokenHash: string): string | null;
  checkAndMarkRtdnMessage(messageId: string): boolean;
  saveEntitlement(record: SubscriptionEntitlementRecord): void;
  getEntitlement(uid: string): SubscriptionEntitlementRecord | null;
}

export class EphemeralBillingGuard implements SubscriptionEntitlementStore {
  readonly mode = 'ephemeral_memory' as const;
  readonly durable = false;
  private readonly tokenBindings = new Map<string, string>();
  private readonly processedRtdnIds = new Set<string>();
  private readonly entitlements = new Map<string, SubscriptionEntitlementRecord>();

  claimOrVerifyToken(tokenHash: string, uid: string): { allowed: boolean; ownerUid: string } {
    const existing = this.tokenBindings.get(tokenHash);
    if (existing && existing !== uid) {
      return { allowed: false, ownerUid: existing };
    }
    if (!existing) {
      this.tokenBindings.set(tokenHash, uid);
    }
    return { allowed: true, ownerUid: existing || uid };
  }

  getTokenOwner(tokenHash: string): string | null {
    return this.tokenBindings.get(tokenHash) || null;
  }

  checkAndMarkRtdnMessage(messageId: string): boolean {
    if (this.processedRtdnIds.has(messageId)) {
      return false;
    }
    this.processedRtdnIds.add(messageId);
    if (this.processedRtdnIds.size > 10_000) {
      const first = this.processedRtdnIds.values().next().value;
      if (first) this.processedRtdnIds.delete(first);
    }
    return true;
  }

  saveEntitlement(record: SubscriptionEntitlementRecord): void {
    this.entitlements.set(record.userId, record);
  }

  getEntitlement(uid: string): SubscriptionEntitlementRecord | null {
    return this.entitlements.get(uid) || null;
  }
}

export function selectBestEntitlement(
  candidates: EvaluatedPlayEntitlement[]
): EvaluatedPlayEntitlement | null {
  const rank = (e: EvaluatedPlayEntitlement): number => {
    if (!e.ok) return 0;
    const planScore = e.mappedPlan === 'family_pro' ? 20 : e.mappedPlan === 'premium' ? 10 : 0;
    const statusScore =
      e.status === 'active' ? 3 : e.status === 'grace_period' ? 2 : e.status === 'canceled_active' ? 1 : 0;
    return planScore + statusScore;
  };
  const valid = candidates.filter((c) => c.ok);
  if (valid.length === 0) return null;
  return valid.sort((a, b) => {
    const diff = rank(b) - rank(a);
    if (diff !== 0) return diff;
    return (b.expiryTimeMs || 0) - (a.expiryTimeMs || 0);
  })[0];
}

// ------------------------------------------------------------------
// Firebase ID Token Verification (RS256 via Google public X.509 certs)
// Works on ANY Firebase project with ZERO IAM permissions.
// ------------------------------------------------------------------
let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;
let lastCertsFetchAt = 0;

function makeAuthError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

async function fetchGoogleAuthCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedCerts).length > 0 && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  if (forceRefresh && Object.keys(cachedCerts).length > 0 && now - lastCertsFetchAt < 60_000) {
    return cachedCerts;
  }
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!resp.ok) {
    throw makeAuthError('auth/certs-unavailable', 'Could not fetch Firebase Auth signing certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = certs;
  lastCertsFetchAt = now;
  cachedCertsExpiresAt = now + ttlSec * 1000;
  return certs;
}

function base64UrlToBuffer(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : '';
  return Buffer.from(normalized + pad, 'base64');
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string
): Promise<{ uid: string; email?: string; emailVerified: boolean; authTimeSec?: number }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw makeAuthError('auth/argument-error', 'Malformed Firebase ID token.');
  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf8')) as typeof header;
    payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf8')) as typeof payload;
  } catch {
    throw makeAuthError('auth/argument-error', 'Malformed Firebase ID token.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw makeAuthError('auth/argument-error', 'Unsupported token algorithm or missing key ID.');
  }

  let certs = await fetchGoogleAuthCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGoogleAuthCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw makeAuthError('auth/unknown-signing-key', 'Unknown Firebase signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(certPem, base64UrlToBuffer(sigB64));
  if (!validSig) {
    throw makeAuthError('auth/invalid-signature', 'Invalid Firebase ID token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== expectedProjectId) {
    throw makeAuthError('auth/invalid-audience', 'Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    throw makeAuthError('auth/invalid-issuer', 'Token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw makeAuthError('auth/argument-error', 'Missing token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw makeAuthError('auth/id-token-expired', 'Firebase ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw makeAuthError('auth/invalid-iat', 'Token issued-at timestamp is invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
    authTimeSec: typeof payload.auth_time === 'number' && Number.isFinite(payload.auth_time) ? payload.auth_time : undefined,
  };
}

// ------------------------------------------------------------------
// Google Play Developer API v3 Client (Service Account RS256 OAuth2)
// ------------------------------------------------------------------
let cachedPlayToken = '';
let cachedPlayTokenExpiresAt = 0;

function bufferToBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getGooglePlayAccessToken(serviceAccountJson: string): Promise<string> {
  const now = Date.now();
  if (cachedPlayToken && now < cachedPlayTokenExpiresAt - 60_000) {
    return cachedPlayToken;
  }
  const creds = JSON.parse(serviceAccountJson) as PlayServiceAccountCredentials;
  if (!creds.client_email || !creds.private_key) {
    throw new Error('Invalid GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: missing client_email or private_key.');
  }

  const tokenUri = creds.token_uri || 'https://oauth2.googleapis.com/token';
  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const headerB64 = bufferToBase64Url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claimB64 = bufferToBase64Url(
    Buffer.from(
      JSON.stringify({
        iss: creds.client_email,
        scope: 'https://www.googleapis.com/auth/androidpublisher',
        aud: tokenUri,
        iat,
        exp,
      })
    )
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${claimB64}`);
  signer.end();
  const signature = bufferToBase64Url(signer.sign(creds.private_key));
  const assertion = `${headerB64}.${claimB64}.${signature}`;

  const resp = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!resp.ok) {
    throw new Error(`Google OAuth token exchange failed with status ${resp.status}.`);
  }
  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Google OAuth token response missing access_token.');
  }
  cachedPlayToken = data.access_token;
  cachedPlayTokenExpiresAt = now + Number(data.expires_in || 3600) * 1000;
  return cachedPlayToken;
}

export async function fetchPlaySubscriptionV2(
  packageName: string,
  purchaseToken: string,
  serviceAccountJson: string
): Promise<PlaySubscriptionV2Response> {
  const accessToken = await getGooglePlayAccessToken(serviceAccountJson);
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
    packageName
  )}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`Google Play subscriptionsv2.get failed with status ${resp.status}.`);
  }
  return (await resp.json()) as PlaySubscriptionV2Response;
}

export async function acknowledgePlaySubscription(
  packageName: string,
  subscriptionId: string,
  purchaseToken: string,
  serviceAccountJson: string
): Promise<void> {
  const accessToken = await getGooglePlayAccessToken(serviceAccountJson);
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
    packageName
  )}/purchases/subscriptions/${encodeURIComponent(
    subscriptionId
  )}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  if (!resp.ok) {
    throw new Error(`Google Play subscriptions.acknowledge failed with status ${resp.status}.`);
  }
}
