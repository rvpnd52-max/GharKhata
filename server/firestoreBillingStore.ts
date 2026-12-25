import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type {
  BillingLifecycleStatus,
  EphemeralBillingGuard,
  RenewalStatus,
  SubscriptionEntitlementRecord,
  VerificationSource,
} from './billingSecurity.ts';
import { SUPPORTED_BILLING_PLATFORM } from './billingSecurity.ts';

export interface AsyncBillingStore {
  readonly mode: 'firestore_admin' | 'ephemeral_memory';
  readonly durable: boolean;
  getTokenOwner(tokenHash: string): Promise<string | null>;
  claimOrVerifyToken(
    tokenHash: string,
    uid: string,
    productId?: string | null
  ): Promise<{ allowed: boolean; ownerUid: string }>;
  checkAndMarkRtdnMessage(
    messageId: string,
    source: 'google_play_rtdn' | 'web_webhook',
    notificationType?: number
  ): Promise<boolean>;
  saveEntitlement(record: SubscriptionEntitlementRecord): Promise<void>;
  getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null>;
  verifyHouseholdMembership?(uid: string, householdId: string): Promise<boolean>;
}

/**
 * Converts a Firestore `/subscriptions/{userId}` document into SubscriptionEntitlementRecord.
 */
function fromFirestoreEntitlement(
  uid: string,
  data: Record<string, unknown>
): SubscriptionEntitlementRecord {
  const toMs = (val: unknown): number | null => {
    if (val instanceof Timestamp) return val.toMillis();
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    return null;
  };
  return {
    userId: typeof data.userId === 'string' ? data.userId : uid,
    householdId: typeof data.householdId === 'string' ? data.householdId : null,
    platform: data.platform === 'web_razorpay' ? 'web_razorpay' : SUPPORTED_BILLING_PLATFORM,
    productId: typeof data.productId === 'string' ? data.productId : null,
    basePlanId: typeof data.basePlanId === 'string' ? data.basePlanId : null,
    offerId: typeof data.offerId === 'string' ? data.offerId : null,
    plan:
      data.plan === 'premium' ||
      data.plan === 'family_pro' ||
      data.plan === 'expired' ||
      data.plan === 'canceled' ||
      data.plan === 'free'
        ? data.plan
        : 'free',
    status: (typeof data.status === 'string' ? data.status : 'unknown') as BillingLifecycleStatus,
    isTrial: data.isTrial === true,
    hasUsedFreeTrial: data.hasUsedFreeTrial === true,
    purchaseTokenHash: typeof data.purchaseTokenHash === 'string' ? data.purchaseTokenHash : null,
    latestOrderId: typeof data.latestOrderId === 'string' ? data.latestOrderId : '',
    startTimeMs: toMs(data.startDate),
    expiryTimeMs: toMs(data.expiryDate),
    renewalStatus: (typeof data.renewalStatus === 'string' ? data.renewalStatus : 'unknown') as RenewalStatus,
    autoRenewEnabled: data.autoRenewEnabled === true,
    lastVerifiedAtMs: toMs(data.lastVerifiedAt) ?? Date.now(),
    verificationSource: (typeof data.verificationSource === 'string'
      ? data.verificationSource
      : 'none') as VerificationSource,
    isTestPurchase: data.isTestPurchase === true,
  };
}

/**
 * Durable multi-instance Firestore Admin store for Cloud Run production.
 * Collections used (all locked against client writes in firestore.rules):
 * - /subscriptions/{userId}: authoritative entitlement snapshot (owner read-only)
 * - /billingTokens/{tokenHash}: atomic purchase-token SHA-256 uniqueness lock (zero client access)
 * - /billingEvents/{eventId}: atomic webhook/RTDN idempotency ledger (zero client access)
 */
export class FirestoreAdminBillingStore implements AsyncBillingStore {
  readonly mode = 'firestore_admin' as const;
  readonly durable = true;
  private readonly db: Firestore;

  constructor(db: Firestore) {
    this.db = db;
  }

  async getTokenOwner(tokenHash: string): Promise<string | null> {
    const snap = await this.db.collection('billingTokens').doc(tokenHash).get();
    if (!snap.exists) return null;
    const owner = snap.data()?.userId;
    return typeof owner === 'string' && owner.trim() ? owner.trim() : null;
  }

  async claimOrVerifyToken(
    tokenHash: string,
    uid: string,
    productId?: string | null
  ): Promise<{ allowed: boolean; ownerUid: string }> {
    const ref = this.db.collection('billingTokens').doc(tokenHash);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const existingOwner = String(snap.data()?.userId || '');
        if (existingOwner && existingOwner !== uid) {
          return { allowed: false, ownerUid: existingOwner };
        }
        return { allowed: true, ownerUid: existingOwner || uid };
      }
      tx.set(ref, {
        userId: uid,
        ...(productId ? { productId: productId.slice(0, 80) } : {}),
        claimedAt: FieldValue.serverTimestamp(),
      });
      return { allowed: true, ownerUid: uid };
    });
  }

  async checkAndMarkRtdnMessage(
    messageId: string,
    source: 'google_play_rtdn' | 'web_webhook',
    notificationType?: number
  ): Promise<boolean> {
    const safeDocId = messageId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const ref = this.db.collection('billingEvents').doc(safeDocId);
    try {
      await ref.create({
        source,
        ...(typeof notificationType === 'number' ? { notificationType } : {}),
        processedAt: FieldValue.serverTimestamp(),
      });
      return true;
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      const msg = err instanceof Error ? err.message : String(err);
      if (code === 6 || code === 'already-exists' || msg.includes('ALREADY_EXISTS')) {
        return false;
      }
      throw err;
    }
  }

  async saveEntitlement(record: SubscriptionEntitlementRecord): Promise<void> {
    const subRef = this.db.collection('subscriptions').doc(record.userId);
    const payload: Record<string, unknown> = {
      userId: record.userId,
      householdId: record.householdId || null,
      platform: record.platform,
      productId: record.productId || null,
      basePlanId: record.basePlanId || null,
      offerId: record.offerId || null,
      plan: record.plan,
      status: record.status,
      isTrial: record.isTrial,
      hasUsedFreeTrial: record.hasUsedFreeTrial,
      purchaseTokenHash: record.purchaseTokenHash || null,
      latestOrderId: record.latestOrderId.slice(0, 120),
      startDate: typeof record.startTimeMs === 'number' ? Timestamp.fromMillis(record.startTimeMs) : null,
      expiryDate: typeof record.expiryTimeMs === 'number' ? Timestamp.fromMillis(record.expiryTimeMs) : null,
      renewalStatus: record.renewalStatus,
      autoRenewEnabled: record.autoRenewEnabled,
      lastVerifiedAt: Timestamp.fromMillis(record.lastVerifiedAtMs),
      verificationSource: record.verificationSource,
      isTestPurchase: record.isTestPurchase,
    };
    if (record.isTrial && typeof record.expiryTimeMs === 'number') {
      payload.trialEndsAt = Timestamp.fromMillis(record.expiryTimeMs);
    }

    // Mirror entitlement summary onto users/{uid} safely on the server so existing
    // client UI & Firestore rules see the authoritative server-verified plan state.
    const userRef = this.db.collection('users').doc(record.userId);
    const mirroredPlan =
      record.status === 'active' || record.status === 'grace_period' || record.status === 'canceled_active'
        ? record.plan
        : record.status === 'canceled'
        ? 'canceled'
        : 'expired';

    await this.db.runTransaction(async (tx) => {
      tx.set(subRef, payload, { merge: true });
      const userSnap = await tx.get(userRef);
      if (userSnap.exists) {
        tx.update(userRef, {
          plan: mirroredPlan,
          subscriptionId: record.latestOrderId.slice(0, 120),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });
  }

  async getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null> {
    const snap = await this.db.collection('subscriptions').doc(uid).get();
    if (!snap.exists) return null;
    return fromFirestoreEntitlement(uid, (snap.data() || {}) as Record<string, unknown>);
  }

  async verifyHouseholdMembership(uid: string, householdId: string): Promise<boolean> {
    const hRef = this.db.collection('households').doc(householdId);
    const hSnap = await hRef.get();
    if (!hSnap.exists) return false;
    if (hSnap.data()?.ownerId === uid) return true;
    const mSnap = await hRef.collection('members').doc(uid).get();
    return mSnap.exists;
  }
}

/**
 * Wraps the in-memory preview guard for Development ONLY.
 * Never used in Cloud Run production (production requires FirestoreAdminBillingStore).
 */
export class EphemeralAsyncBillingStore implements AsyncBillingStore {
  readonly mode = 'ephemeral_memory' as const;
  readonly durable = false;
  private readonly guard: EphemeralBillingGuard;

  constructor(guard: EphemeralBillingGuard) {
    this.guard = guard;
  }

  async getTokenOwner(tokenHash: string): Promise<string | null> {
    return this.guard.getTokenOwner(tokenHash);
  }

  async claimOrVerifyToken(
    tokenHash: string,
    uid: string
  ): Promise<{ allowed: boolean; ownerUid: string }> {
    return this.guard.claimOrVerifyToken(tokenHash, uid);
  }

  async checkAndMarkRtdnMessage(messageId: string): Promise<boolean> {
    return this.guard.checkAndMarkRtdnMessage(messageId);
  }

  async saveEntitlement(record: SubscriptionEntitlementRecord): Promise<void> {
    this.guard.saveEntitlement(record);
  }

  async getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null> {
    return this.guard.getEntitlement(uid);
  }

  async verifyHouseholdMembership(_uid: string, _householdId: string): Promise<boolean> {
    // Ephemeral dev preview store does not connect to Firestore Admin SDK.
    return false;
  }
}
