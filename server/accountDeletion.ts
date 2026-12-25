import type { Auth } from 'firebase-admin/auth';
import { FieldValue, type CollectionReference, type Firestore } from 'firebase-admin/firestore';

export const ACCOUNT_DELETE_CONFIRM_PHRASE = 'DELETE_MY_ACCOUNT';
export const MAX_REAUTH_AGE_SECONDS = 600; // 10 minutes

export interface AccountDeleteResult {
  ok: boolean;
  httpStatus: number;
  errorCode?: string;
  error?: string;
  deletedHouseholds?: number;
  leftHouseholds?: number;
  deletedPrivateEntries?: number;
  authDeleted?: boolean;
}

async function deleteCollectionInChunks(db: Firestore, ref: CollectionReference, chunkSize = 400): Promise<number> {
  let deleted = 0;
  while (true) {
    const snap = await ref.limit(chunkSize).get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < chunkSize) break;
  }
  return deleted;
}

/**
 * Pure validation guard for account deletion prerequisites.
 * Testable without requiring a live Firestore or Auth connection.
 */
export function validateAccountDeletionRequest(params: {
  uid: string;
  confirmPhrase: unknown;
  authTimeSec?: number;
  nowSec?: number;
}): { ok: true } | { ok: false; httpStatus: number; errorCode: string; error: string } {
  const { uid, confirmPhrase, authTimeSec, nowSec = Math.floor(Date.now() / 1000) } = params;
  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'INVALID_USER',
      error: 'Valid signed-in user required.',
    };
  }
  if (confirmPhrase !== ACCOUNT_DELETE_CONFIRM_PHRASE) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'CONFIRMATION_REQUIRED',
      error: `Please confirm account deletion by sending confirm: "${ACCOUNT_DELETE_CONFIRM_PHRASE}".`,
    };
  }
  if (typeof authTimeSec !== 'number' || !Number.isFinite(authTimeSec) || nowSec - authTimeSec > MAX_REAUTH_AGE_SECONDS) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'REAUTH_REQUIRED',
      error: 'Please sign out and sign back in with Google before permanently deleting your account (recent login required within 10 minutes).',
    };
  }
  return { ok: true };
}

/**
 * Performs safe, server-side deletion of the authenticated user's data and Firebase Auth account.
 *
 * Safeguards:
 * - Never accepts a UID from the request body — operates strictly on verified caller UID.
 * - Requires fresh authentication (auth_time <= 10 min) and explicit confirmation phrase.
 * - Blocks deletion if the user owns any shared household with other active members (409)
 *   so family members do not lose their shared ledger silently.
 * - Deletes solo owned households recursively (including muster sheets & active invite doc).
 * - Removes user from joined households and atomically decrements memberCount when tracked.
 * - Anonymizes SHA-256 billing token locks (removes userId PII while preventing token replay).
 * - Deletes subscriptions/{uid}, privateTransactions, householdRefs, users/{uid}, and Auth user.
 */
export async function executeServerAccountDeletion(params: {
  adminDb: Firestore;
  adminAuth: Auth;
  uid: string;
  cancelActiveRazorpaySubscription?: (subscriptionId: string) => Promise<void>;
}): Promise<AccountDeleteResult> {
  const { adminDb, adminAuth, uid, cancelActiveRazorpaySubscription } = params;

  const refsSnap = await adminDb.collection('users').doc(uid).collection('householdRefs').get();
  const householdIds = new Set<string>(refsSnap.docs.map((d) => d.id));

  // Also check any households directly owned by uid in case householdRefs was out of sync
  const ownedSnap = await adminDb.collection('households').where('ownerId', '==', uid).get();
  ownedSnap.docs.forEach((d) => householdIds.add(d.id));

  const soloOwnedIds: string[] = [];
  const joinedIds: string[] = [];

  // Phase 1: Safety check BEFORE deleting anything
  for (const hId of householdIds) {
    const hSnap = await adminDb.collection('households').doc(hId).get();
    if (!hSnap.exists) continue;
    const hData = hSnap.data() || {};
    if (hData.ownerId === uid) {
      const membersSnap = await hSnap.ref.collection('members').limit(2).get();
      const hasOtherMembers = membersSnap.docs.some((m) => m.id !== uid);
      if (hasOtherMembers) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: 'SHARED_HOUSEHOLD_EXISTS',
          error:
            'You own a shared household that still has other family members. Please remove other members or delete the household before deleting your account.',
        };
      }
      soloOwnedIds.push(hId);
    } else {
      joinedIds.push(hId);
    }
  }

  // Phase 2: Delete solo owned households and all subcollections
  let deletedHouseholds = 0;
  for (const hId of soloOwnedIds) {
    const hRef = adminDb.collection('households').doc(hId);
    const hSnap = await hRef.get();
    const inviteCode = typeof hSnap.data()?.inviteCode === 'string' ? hSnap.data()!.inviteCode : '';

    const staffSnap = await hRef.collection('staff').get();
    for (const sDoc of staffSnap.docs) {
      await deleteCollectionInChunks(adminDb, sDoc.ref.collection('muster'));
    }
    await deleteCollectionInChunks(adminDb, hRef.collection('staff'));
    await deleteCollectionInChunks(adminDb, hRef.collection('transactions'));
    await deleteCollectionInChunks(adminDb, hRef.collection('budgets'));
    await deleteCollectionInChunks(adminDb, hRef.collection('goals'));
    await deleteCollectionInChunks(adminDb, hRef.collection('bills'));
    await deleteCollectionInChunks(adminDb, hRef.collection('members'));

    if (inviteCode && /^[A-Z0-9]{6,12}$/.test(inviteCode)) {
      await adminDb.collection('invites').doc(inviteCode).delete().catch(() => undefined);
    }
    await hRef.delete();
    deletedHouseholds += 1;
  }

  // Phase 3: Remove user membership from households owned by others
  let leftHouseholds = 0;
  for (const hId of joinedIds) {
    const hRef = adminDb.collection('households').doc(hId);
    const mRef = hRef.collection('members').doc(uid);
    await adminDb.runTransaction(async (tx) => {
      const hSnap = await tx.get(hRef);
      const mSnap = await tx.get(mRef);
      if (mSnap.exists) {
        tx.delete(mRef);
        leftHouseholds += 1;
        const count = hSnap.data()?.memberCount;
        if (hSnap.exists && typeof count === 'number' && count > 1) {
          tx.update(hRef, {
            memberCount: count - 1,
            lastRemovedMemberId: uid,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
    });
  }

  // Phase 4: Delete personal user subcollections, profile, and subscription record
  const userRef = adminDb.collection('users').doc(uid);
  const deletedPrivateEntries = await deleteCollectionInChunks(adminDb, userRef.collection('privateTransactions'));
  await deleteCollectionInChunks(adminDb, userRef.collection('householdRefs'));
  await userRef.delete().catch(() => undefined);
  const subRef = adminDb.collection('subscriptions').doc(uid);
  const subSnap = await subRef.get().catch(() => null);
  if (subSnap?.exists && cancelActiveRazorpaySubscription) {
    const subData = subSnap.data() || {};
    const isActiveRzp =
      subData.platform === 'web_razorpay' &&
      typeof subData.latestOrderId === 'string' &&
      subData.latestOrderId.startsWith('sub_') &&
      (subData.status === 'active' || subData.status === 'grace_period' || subData.status === 'pending');
    if (isActiveRzp) {
      await cancelActiveRazorpaySubscription(subData.latestOrderId).catch((err) => {
        console.warn('[Account Deletion] Failed to cancel Razorpay subscription:', err instanceof Error ? err.message : 'unknown');
      });
    }
  }
  await subRef.delete().catch(() => undefined);

  // Phase 5: Anonymize billing token hash locks (removes userId PII while keeping replay protection)
  const tokenLocksSnap = await adminDb.collection('billingTokens').where('userId', '==', uid).get();
  if (!tokenLocksSnap.empty) {
    const batch = adminDb.batch();
    tokenLocksSnap.docs.forEach((d) => batch.update(d.ref, { userId: 'deleted_account' }));
    await batch.commit();
  }

  // Phase 6: Delete Firebase Auth user record last
  await adminAuth.deleteUser(uid);

  return {
    ok: true,
    httpStatus: 200,
    deletedHouseholds,
    leftHouseholds,
    deletedPrivateEntries,
    authDeleted: true,
  };
}
