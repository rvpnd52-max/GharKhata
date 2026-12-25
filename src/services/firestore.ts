import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  awaitOfflineSafe,
  db,
  firebaseEnvironment,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  AttendanceCode,
  BillItem,
  BillingState,
  CurrencyCode,
  DomesticStaff,
  FAMILY_PRO_MAX_MEMBERS,
  FREE_PLAN_MAX_MEMBERS,
  generateInviteCode,
  getCurrentMonthKey,
  getTodayStr,
  GoalTheme,
  HouseholdRole,
  LanguageCode,
  PaymentMode,
  slugifyId,
  SubscriptionPlan,
  TransactionType,
} from '../types';
import { DEMO_EXPENSES, DEMO_META } from '../data/demoLedger';
import { sanitizeAmount } from '../utils/validation';
import { advanceBillDueDate } from '../utils/billSchedule';

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

const TRIAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function ensureUserProfile(user: User): Promise<{
  currency: CurrencyCode;
  language: LanguageCode;
  activeHouseholdId?: string;
  billing: BillingState;
}> {
  const ref = doc(db, 'users', user.uid);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  if (snap.exists()) {
    const data = snap.data();
    const validPlans: SubscriptionPlan[] = [
      'trial',
      'free',
      'active',
      'premium',
      'family_pro',
      'expired',
      'canceled',
    ];
    let plan = validPlans.includes(data.plan as SubscriptionPlan)
      ? (data.plan as SubscriptionPlan)
      : undefined;
    let trialEndsAtTs = data.trialEndsAt as Timestamp | undefined;
    const subscriptionId = typeof data.subscriptionId === 'string' ? data.subscriptionId : '';

    // One-time backfill for existing accounts created before billing state was added
    if (!plan || !trialEndsAtTs || typeof trialEndsAtTs.toMillis !== 'function') {
      const nextTrialEndsAtMs = Date.now() + TRIAL_DAYS * DAY_MS;
      trialEndsAtTs = Timestamp.fromMillis(nextTrialEndsAtMs);
      plan = 'trial';
      const patch: Record<string, unknown> = {
        plan,
        trialEndsAt: trialEndsAtTs,
        updatedAt: serverTimestamp(),
      };
      if (!('subscriptionId' in data)) {
        patch.subscriptionId = '';
      }
      try {
        await updateDoc(ref, patch);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    }

    return {
      currency: (data.currency as CurrencyCode) || 'INR',
      language: (data.language as LanguageCode) || 'en',
      activeHouseholdId: data.activeHouseholdId || undefined,
      billing: {
        plan,
        trialEndsAtMs: trialEndsAtTs.toMillis(),
        subscriptionId,
      },
    };
  }

  const cleanName = (user.displayName || user.email?.split('@')[0] || 'Family Member').slice(0, 80);
  const trialEndsAtMs = Date.now() + TRIAL_DAYS * DAY_MS;
  try {
    await setDoc(ref, {
      uid: user.uid,
      displayName: cleanName,
      email: (user.email || '').slice(0, 120),
      photoURL: (user.photoURL || '').slice(0, 500),
      currency: 'INR',
      language: 'en',
      plan: 'trial',
      trialEndsAt: Timestamp.fromMillis(trialEndsAtMs),
      subscriptionId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
  }
  return {
    currency: 'INR',
    language: 'en',
    billing: {
      plan: 'trial',
      trialEndsAtMs,
      subscriptionId: '',
    },
  };
}

export async function markTrialExpired(uid: string): Promise<void> {
  const ref = doc(db, 'users', uid);
  try {
    await updateDoc(ref, {
      plan: 'expired',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if server time slightly precedes local clock or plan already transitioned
  }
}

export async function updateUserPrefs(
  uid: string,
  prefs: Partial<{ currency: CurrencyCode; language: LanguageCode; activeHouseholdId: string; displayName: string }>
): Promise<void> {
  const ref = doc(db, 'users', uid);
  try {
    await updateDoc(ref, {
      ...prefs,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function createHousehold(
  user: User,
  name: string,
  currency: CurrencyCode,
  monthlyBudget: number,
  maxMembers: number = FAMILY_PRO_MAX_MEMBERS
): Promise<string> {
  // Guarantee users/{uid} exists with billing fields before batch.update(users/{uid})
  const profile = await ensureUserProfile(user);
  const isExpiredOrFree =
    profile.billing.plan === 'free' ||
    profile.billing.plan === 'expired' ||
    profile.billing.plan === 'canceled' ||
    (profile.billing.plan === 'trial' && profile.billing.trialEndsAtMs <= Date.now());
  const planCeiling = isExpiredOrFree ? FREE_PLAN_MAX_MEMBERS : FAMILY_PRO_MAX_MEMBERS;

  const householdId = makeDocId('home');
  const inviteCode = generateInviteCode();
  const cleanName = name.trim().slice(0, 60) || 'Main Home';
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Owner').slice(0, 80);
  const requestedMax = Number.isFinite(maxMembers) ? Math.round(maxMembers) : planCeiling;
  const cappedMax = Math.max(1, Math.min(requestedMax, planCeiling));
  const safeBudget = Number.isFinite(monthlyBudget)
    ? Math.max(0, Math.min(monthlyBudget, 100000000))
    : 0;

  const batch = writeBatch(db);
  batch.set(doc(db, 'households', householdId), {
    name: cleanName,
    currency,
    monthlyBudget: safeBudget,
    maxMembers: cappedMax,
    memberCount: 1,
    ownerId: user.uid,
    inviteCode,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'households', householdId, 'members', user.uid), {
    uid: user.uid,
    displayName,
    role: 'owner',
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'invites', inviteCode), {
    householdId,
    householdName: cleanName,
    ownerId: user.uid,
    enforcesMemberCap: true,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', user.uid, 'householdRefs', householdId), {
    householdId,
    name: cleanName,
    role: 'owner',
    joinedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', user.uid), {
    activeHouseholdId: householdId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return householdId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}`);
  }
}

export async function joinHouseholdByCode(user: User, rawCode: string): Promise<{ householdId: string; name: string }> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6,12}$/.test(code)) {
    throw new Error('Please enter a valid 6-character invite code.');
  }
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Member').slice(0, 80);

  try {
    return await runTransaction(db, async (tx) => {
      const inviteRef = doc(db, 'invites', code);
      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists()) {
        throw new Error('No household found for this invite code.');
      }
      const { householdId, householdName, enforcesMemberCap } = inviteSnap.data() as {
        householdId: string;
        householdName: string;
        enforcesMemberCap?: boolean;
      };

      const memberRef = doc(db, 'households', householdId, 'members', user.uid);
      const existingMember = await tx.get(memberRef);
      if (existingMember.exists()) {
        return { householdId, name: householdName };
      }

      tx.set(memberRef, {
        uid: user.uid,
        displayName,
        role: 'member',
        inviteCode: code,
        joinedAt: serverTimestamp(),
      });
      // For households tracking memberCount, atomically increment inside the same transaction so
      // Firestore Security Rules enforce memberCount < maxMembers under concurrent joins.
      if (enforcesMemberCap === true) {
        tx.update(doc(db, 'households', householdId), {
          memberCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      tx.set(doc(db, 'users', user.uid, 'householdRefs', householdId), {
        householdId,
        name: householdName.slice(0, 60),
        role: 'member',
        joinedAt: serverTimestamp(),
      });
      tx.update(doc(db, 'users', user.uid), {
        activeHouseholdId: householdId,
        updatedAt: serverTimestamp(),
      });

      return { householdId, name: householdName };
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'No household found for this invite code.') {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `invites/${code}`);
  }
}

export async function updateHouseholdBudget(householdId: string, monthlyBudget: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'households', householdId), {
      monthlyBudget: Math.max(0, Math.min(monthlyBudget, 100000000)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}`);
  }
}

export async function updateMemberRole(
  householdId: string,
  memberId: string,
  role: Extract<HouseholdRole, 'admin' | 'member'>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'households', householdId, 'members', memberId), { role });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/members/${memberId}`);
  }
}

export async function removeHouseholdMember(
  householdId: string,
  memberId: string,
  trackMemberCount = false,
  options?: { isSelfLeave?: boolean }
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const householdRef = doc(db, 'households', householdId);
      const memberRef = doc(db, 'households', householdId, 'members', memberId);
      const [householdSnap, memberSnap] = await Promise.all([
        tx.get(householdRef),
        tx.get(memberRef),
      ]);
      if (!memberSnap.exists()) {
        return;
      }
      tx.delete(memberRef);

      const liveCount = householdSnap.exists() ? householdSnap.data().memberCount : undefined;
      if (trackMemberCount || typeof liveCount === 'number') {
        const nextCount = typeof liveCount === 'number' && liveCount > 1 ? liveCount - 1 : undefined;
        if (nextCount !== undefined) {
          // Production rules bind memberCount decrement to the exact member deleted via lastRemovedMemberId.
          // Development preview keeps the legacy payload shape until updated rules are deployed to Dev.
          const updatePayload: Record<string, unknown> = {
            memberCount: nextCount,
            updatedAt: serverTimestamp(),
          };
          if (firebaseEnvironment === 'production') {
            updatePayload.lastRemovedMemberId = memberId;
          }
          tx.update(householdRef, updatePayload);
        }
      }

      if (options?.isSelfLeave) {
        tx.delete(doc(db, 'users', memberId, 'householdRefs', householdId));
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/members/${memberId}`);
  }
}

export async function regenerateInviteCode(
  householdId: string,
  householdName: string,
  ownerId: string,
  oldInviteCode: string,
  enforcesMemberCap = false
): Promise<string> {
  const nextCode = generateInviteCode();
  const batch = writeBatch(db);
  const invitePayload: Record<string, unknown> = {
    householdId,
    householdName: householdName.slice(0, 60),
    ownerId,
    createdAt: serverTimestamp(),
  };
  if (enforcesMemberCap) {
    invitePayload.enforcesMemberCap = true;
  }
  batch.set(doc(db, 'invites', nextCode), invitePayload);
  batch.update(doc(db, 'households', householdId), {
    inviteCode: nextCode,
    updatedAt: serverTimestamp(),
  });
  if (oldInviteCode && /^[A-Z0-9]{6,12}$/.test(oldInviteCode) && oldInviteCode !== nextCode) {
    batch.delete(doc(db, 'invites', oldInviteCode));
  }
  try {
    await batch.commit();
    return nextCode;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}/inviteCode`);
  }
}

export async function addPrivateTransaction(
  uid: string,
  input: {
    type: TransactionType;
    amount: number;
    category: string;
    note: string;
    paymentMode: PaymentMode;
    date: string;
    memberName: string;
    receiptRef?: string;
  }
): Promise<string> {
  const txId = makeDocId('ptx');
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : getTodayStr();
  const payload: Record<string, unknown> = {
    type: input.type,
    amount: sanitizeAmount(input.amount, 0.01, 100000000),
    category: input.category.trim().slice(0, 40) || 'Other',
    note: input.note.trim().slice(0, 200),
    paymentMode: input.paymentMode,
    date: dateStr,
    monthKey: dateStr.slice(0, 7),
    memberId: uid,
    memberName: input.memberName.trim().slice(0, 80) || 'Me',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.receiptRef && input.receiptRef.trim()) {
    payload.receiptRef = input.receiptRef.trim().slice(0, 120);
  }
  try {
    await awaitOfflineSafe(setDoc(doc(db, 'users', uid, 'privateTransactions', txId), payload));
    return txId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/privateTransactions/${txId}`);
  }
}

export async function updatePrivateTransaction(
  uid: string,
  txId: string,
  input: {
    type: TransactionType;
    amount: number;
    category: string;
    note: string;
    paymentMode: PaymentMode;
    date: string;
    memberName: string;
    receiptRef?: string;
  }
): Promise<void> {
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : getTodayStr();
  const payload: Record<string, unknown> = {
    type: input.type,
    amount: sanitizeAmount(input.amount, 0.01, 100000000),
    category: input.category.trim().slice(0, 40) || 'Other',
    note: input.note.trim().slice(0, 200),
    paymentMode: input.paymentMode,
    date: dateStr,
    monthKey: dateStr.slice(0, 7),
    memberId: uid,
    memberName: input.memberName.trim().slice(0, 80) || 'Me',
    receiptRef: (input.receiptRef || '').trim().slice(0, 120),
    updatedAt: serverTimestamp(),
  };
  try {
    await awaitOfflineSafe(updateDoc(doc(db, 'users', uid, 'privateTransactions', txId), payload));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/privateTransactions/${txId}`);
  }
}

export async function deletePrivateTransaction(uid: string, txId: string): Promise<void> {
  try {
    await awaitOfflineSafe(deleteDoc(doc(db, 'users', uid, 'privateTransactions', txId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/privateTransactions/${txId}`);
  }
}

export async function deleteAllPrivateTransactions(uid: string): Promise<number> {
  const path = `users/${uid}/privateTransactions`;
  try {
    let deletedCount = 0;
    // Delete in chunks of 400 to respect Firestore writeBatch limits
    while (true) {
      const snap = await getDocs(query(collection(db, path), limit(400)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deletedCount += snap.size;
      if (snap.size < 400) break;
    }
    return deletedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addTransaction(
  householdId: string,
  uid: string,
  input: {
    type: TransactionType;
    amount: number;
    category: string;
    note: string;
    paymentMode: PaymentMode;
    date: string;
    memberId: string;
    memberName: string;
    receiptRef?: string;
  }
): Promise<string> {
  const txId = makeDocId('tx');
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : getTodayStr();
  const payload: Record<string, unknown> = {
    type: input.type,
    amount: sanitizeAmount(input.amount, 0.01, 100000000),
    category: input.category.trim().slice(0, 40) || 'Other',
    note: input.note.trim().slice(0, 200),
    paymentMode: input.paymentMode,
    date: dateStr,
    monthKey: dateStr.slice(0, 7),
    memberId: input.memberId.slice(0, 128),
    memberName: input.memberName.trim().slice(0, 80) || 'Member',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.receiptRef && input.receiptRef.trim()) {
    payload.receiptRef = input.receiptRef.trim().slice(0, 120);
  }
  try {
    await awaitOfflineSafe(
      setDoc(doc(db, 'households', householdId, 'transactions', txId), payload)
    );
    return txId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `households/${householdId}/transactions/${txId}`);
  }
}

export async function updateTransaction(
  householdId: string,
  txId: string,
  input: {
    type: TransactionType;
    amount: number;
    category: string;
    note: string;
    paymentMode: PaymentMode;
    date: string;
    memberId: string;
    memberName: string;
    receiptRef?: string;
  }
): Promise<void> {
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : getTodayStr();
  const payload: Record<string, unknown> = {
    type: input.type,
    amount: sanitizeAmount(input.amount, 0.01, 100000000),
    category: input.category.trim().slice(0, 40) || 'Other',
    note: input.note.trim().slice(0, 200),
    paymentMode: input.paymentMode,
    date: dateStr,
    monthKey: dateStr.slice(0, 7),
    memberId: input.memberId.slice(0, 128),
    memberName: input.memberName.trim().slice(0, 80) || 'Member',
    receiptRef: (input.receiptRef || '').trim().slice(0, 120),
    updatedAt: serverTimestamp(),
  };
  try {
    await awaitOfflineSafe(
      updateDoc(doc(db, 'households', householdId, 'transactions', txId), payload)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/transactions/${txId}`);
  }
}

export async function deleteTransaction(householdId: string, txId: string): Promise<void> {
  try {
    await awaitOfflineSafe(deleteDoc(doc(db, 'households', householdId, 'transactions', txId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/transactions/${txId}`);
  }
}

export async function upsertBudget(
  householdId: string,
  uid: string,
  category: string,
  limit: number
): Promise<void> {
  const catId = slugifyId(category);
  const path = `households/${householdId}/budgets/${catId}`;
  try {
    await awaitOfflineSafe(
      setDoc(doc(db, path), {
        category: category.trim().slice(0, 40),
        limit: sanitizeAmount(limit, 0, 100000000, 0),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteBudget(householdId: string, categoryId: string): Promise<void> {
  try {
    await awaitOfflineSafe(deleteDoc(doc(db, 'households', householdId, 'budgets', categoryId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/budgets/${categoryId}`);
  }
}

export async function addGoal(
  householdId: string,
  uid: string,
  input: { name: string; targetAmount: number; savedAmount: number; targetDate: string; theme: GoalTheme }
): Promise<void> {
  const goalId = makeDocId('goal');
  try {
    await awaitOfflineSafe(
      setDoc(doc(db, 'households', householdId, 'goals', goalId), {
        name: input.name.trim().slice(0, 60),
        targetAmount: sanitizeAmount(input.targetAmount, 1, 100000000),
        savedAmount: sanitizeAmount(input.savedAmount, 0, 100000000, 0),
        targetDate: /^\d{4}-\d{2}-\d{2}$/.test(input.targetDate) ? input.targetDate : getTodayStr(),
        theme: input.theme,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `households/${householdId}/goals/${goalId}`);
  }
}

export async function contributeToGoal(
  householdId: string,
  goalId: string,
  newSavedAmount: number
): Promise<void> {
  try {
    await awaitOfflineSafe(
      updateDoc(doc(db, 'households', householdId, 'goals', goalId), {
        savedAmount: sanitizeAmount(newSavedAmount, 0, 100000000, 0),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/goals/${goalId}`);
  }
}

export async function deleteGoal(householdId: string, goalId: string): Promise<void> {
  try {
    await awaitOfflineSafe(deleteDoc(doc(db, 'households', householdId, 'goals', goalId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/goals/${goalId}`);
  }
}

export async function addStaffMember(
  householdId: string,
  uid: string,
  input: { name: string; role: string; rateType: 'monthly' | 'daily'; rate: number; contactHint?: string }
): Promise<void> {
  const staffId = makeDocId('stf');
  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 60),
    role: input.role.trim().slice(0, 40),
    rateType: input.rateType,
    rate: sanitizeAmount(input.rate, 1, 1000000),
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.contactHint && input.contactHint.trim()) {
    payload.contactHint = input.contactHint.trim().slice(0, 40);
  }
  try {
    await awaitOfflineSafe(setDoc(doc(db, 'households', householdId, 'staff', staffId), payload));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `households/${householdId}/staff/${staffId}`);
  }
}

export async function deleteStaffMember(householdId: string, staffId: string): Promise<void> {
  try {
    await awaitOfflineSafe(deleteDoc(doc(db, 'households', householdId, 'staff', staffId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/staff/${staffId}`);
  }
}

export async function saveMusterSheet(
  householdId: string,
  staffId: string,
  monthKey: string,
  uid: string,
  days: Record<string, AttendanceCode>,
  paid: boolean,
  paidAmount: number
): Promise<void> {
  const path = `households/${householdId}/staff/${staffId}/muster/${monthKey}`;
  try {
    await awaitOfflineSafe(
      setDoc(doc(db, path), {
        monthKey,
        days,
        paid,
        paidAmount: sanitizeAmount(paidAmount, 0, 10000000, 0),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function addBillItem(
  householdId: string,
  uid: string,
  input: Omit<BillItem, 'id'>
): Promise<void> {
  const billId = makeDocId('bill');
  const payload: Record<string, unknown> = {
    title: input.title.trim().slice(0, 80),
    kind: input.kind,
    category: input.category.trim().slice(0, 40),
    amount: sanitizeAmount(input.amount, 0, 100000000, 0),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : getTodayStr(),
    cycle: input.cycle,
    status: input.status,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.vendor && input.vendor.trim()) {
    payload.vendor = input.vendor.trim().slice(0, 60);
  }
  try {
    await awaitOfflineSafe(setDoc(doc(db, 'households', householdId, 'bills', billId), payload));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `households/${householdId}/bills/${billId}`);
  }
}

export async function markBillPaidAndLog(
  householdId: string,
  uid: string,
  memberName: string,
  bill: BillItem
): Promise<{ nextDueDate: string; advanced: boolean }> {
  const monthKey = getCurrentMonthKey();
  const txId = makeDocId('tx');
  const batch = writeBatch(db);
  const isRecurring = bill.kind === 'bill' && bill.cycle !== 'once';
  const nextDueDate = isRecurring ? advanceBillDueDate(bill.dueDate, bill.cycle) : bill.dueDate;
  const advanced = isRecurring && nextDueDate !== bill.dueDate;
  const safeAmount = sanitizeAmount(bill.amount, 0, 10_000_000, 0);

  batch.update(doc(db, 'households', householdId, 'bills', bill.id), {
    status: advanced ? 'upcoming' : 'paid',
    dueDate: nextDueDate,
    lastPaidMonth: monthKey,
    updatedAt: serverTimestamp(),
  });
  if (safeAmount > 0) {
    const today = getTodayStr();
    batch.set(doc(db, 'households', householdId, 'transactions', txId), {
      type: 'expense',
      amount: safeAmount,
      category: bill.category || 'Bills & Utilities',
      note: `${bill.title} (${bill.vendor || bill.cycle})`.slice(0, 200),
      paymentMode: 'UPI',
      date: today,
      monthKey: today.slice(0, 7),
      memberId: uid,
      memberName: memberName.slice(0, 80),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await awaitOfflineSafe(batch.commit());
    return { nextDueDate, advanced };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}/bills/${bill.id}`);
    return { nextDueDate, advanced };
  }
}

export async function toggleBillStatus(
  householdId: string,
  billId: string,
  nextStatus: 'upcoming' | 'paid'
): Promise<void> {
  try {
    await awaitOfflineSafe(
      updateDoc(doc(db, 'households', householdId, 'bills', billId), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/bills/${billId}`);
  }
}

export async function deleteBillItem(householdId: string, billId: string): Promise<void> {
  try {
    await awaitOfflineSafe(deleteDoc(doc(db, 'households', householdId, 'bills', billId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/bills/${billId}`);
  }
}

// Guarded user-triggered sample dataset from provided December 2026 ledger (idempotent gk-01..gk-20 IDs)
export async function seedStarterHouseholdData(
  householdId: string,
  uid: string,
  _memberName: string
): Promise<void> {
  const batch = writeBatch(db);
  const col = (sub: string, id: string) => doc(collection(db, 'households', householdId, sub), id);

  batch.update(doc(db, 'households', householdId), {
    monthlyBudget: DEMO_META.monthlyBudget,
    updatedAt: serverTimestamp(),
  });

  DEMO_EXPENSES.forEach((item) => {
    batch.set(col('transactions', item.id), {
      type: 'expense',
      amount: item.amount,
      category: item.category,
      note: item.title,
      paymentMode: item.paymentMode,
      date: item.date,
      monthKey: item.date.slice(0, 7),
      memberId: uid,
      memberName: item.member,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}/seed`);
  }
}

export async function clearSampleHouseholdData(householdId: string): Promise<void> {
  const batch = writeBatch(db);
  DEMO_EXPENSES.forEach((item) => {
    batch.delete(doc(db, 'households', householdId, 'transactions', item.id));
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `households/${householdId}/transactions/sample`);
  }
}

export type { DomesticStaff };
