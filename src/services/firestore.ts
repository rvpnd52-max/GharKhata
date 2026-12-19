import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AttendanceCode,
  BillItem,
  BillingState,
  CurrencyCode,
  DomesticStaff,
  generateInviteCode,
  getCurrentMonthKey,
  getTodayStr,
  GoalTheme,
  LanguageCode,
  PaymentMode,
  slugifyId,
  SubscriptionPlan,
  TransactionType,
} from '../types';
import { DEMO_EXPENSES, DEMO_META } from '../data/demoLedger';

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

const TRIAL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function ensureUserProfile(user: User): Promise<{
  currency: CurrencyCode;
  language: LanguageCode;
  activeHouseholdId?: string;
  billing: BillingState;
}> {
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      let plan = data.plan as SubscriptionPlan | undefined;
      let trialEndsAtTs = data.trialEndsAt as Timestamp | undefined;
      const subscriptionId = typeof data.subscriptionId === 'string' ? data.subscriptionId : '';

      // One-time backfill for existing accounts created before billing state was added
      if (!plan || !trialEndsAtTs || typeof trialEndsAtTs.toMillis !== 'function') {
        const nextTrialEndsAtMs = Date.now() + TRIAL_DAYS * DAY_MS;
        trialEndsAtTs = Timestamp.fromMillis(nextTrialEndsAtMs);
        plan = 'trial';
        await updateDoc(ref, {
          plan,
          trialEndsAt: trialEndsAtTs,
          subscriptionId: '',
          updatedAt: serverTimestamp(),
        });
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
    return {
      currency: 'INR',
      language: 'en',
      billing: {
        plan: 'trial',
        trialEndsAtMs,
        subscriptionId: '',
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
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
  monthlyBudget: number
): Promise<string> {
  const householdId = makeDocId('home');
  const inviteCode = generateInviteCode();
  const cleanName = name.trim().slice(0, 60) || 'Main Home';
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Owner').slice(0, 80);

  const batch = writeBatch(db);
  batch.set(doc(db, 'households', householdId), {
    name: cleanName,
    currency,
    monthlyBudget: Math.max(0, Math.min(monthlyBudget, 100000000)),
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
  const inviteSnap = await getDoc(doc(db, 'invites', code));
  if (!inviteSnap.exists()) {
    throw new Error('No household found for this invite code.');
  }
  const { householdId, householdName } = inviteSnap.data() as {
    householdId: string;
    householdName: string;
  };
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Member').slice(0, 80);

  const batch = writeBatch(db);
  batch.set(doc(db, 'households', householdId, 'members', user.uid), {
    uid: user.uid,
    displayName,
    role: 'member',
    inviteCode: code,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', user.uid, 'householdRefs', householdId), {
    householdId,
    name: householdName.slice(0, 60),
    role: 'member',
    joinedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', user.uid), {
    activeHouseholdId: householdId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { householdId, name: householdName };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}/members/${user.uid}`);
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
    amount: Math.min(Math.max(Number(input.amount), 0.01), 100000000),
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
    await setDoc(doc(db, 'households', householdId, 'transactions', txId), payload);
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
    amount: Math.min(Math.max(Number(input.amount), 0.01), 100000000),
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
    await updateDoc(doc(db, 'households', householdId, 'transactions', txId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/transactions/${txId}`);
  }
}

export async function deleteTransaction(householdId: string, txId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'households', householdId, 'transactions', txId));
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
    await setDoc(doc(db, path), {
      category: category.trim().slice(0, 40),
      limit: Math.max(0, Math.min(limit, 100000000)),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteBudget(householdId: string, categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'households', householdId, 'budgets', categoryId));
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
    await setDoc(doc(db, 'households', householdId, 'goals', goalId), {
      name: input.name.trim().slice(0, 60),
      targetAmount: Math.max(1, Math.min(input.targetAmount, 100000000)),
      savedAmount: Math.max(0, Math.min(input.savedAmount, 100000000)),
      targetDate: /^\d{4}-\d{2}-\d{2}$/.test(input.targetDate) ? input.targetDate : getTodayStr(),
      theme: input.theme,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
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
    await updateDoc(doc(db, 'households', householdId, 'goals', goalId), {
      savedAmount: Math.max(0, Math.min(newSavedAmount, 100000000)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/goals/${goalId}`);
  }
}

export async function deleteGoal(householdId: string, goalId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'households', householdId, 'goals', goalId));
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
    rate: Math.max(1, Math.min(input.rate, 1000000)),
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.contactHint && input.contactHint.trim()) {
    payload.contactHint = input.contactHint.trim().slice(0, 40);
  }
  try {
    await setDoc(doc(db, 'households', householdId, 'staff', staffId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `households/${householdId}/staff/${staffId}`);
  }
}

export async function deleteStaffMember(householdId: string, staffId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'households', householdId, 'staff', staffId));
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
    await setDoc(doc(db, path), {
      monthKey,
      days,
      paid,
      paidAmount: Math.max(0, Math.min(paidAmount, 10000000)),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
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
    amount: Math.max(0, Math.min(input.amount, 100000000)),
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
    await setDoc(doc(db, 'households', householdId, 'bills', billId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `households/${householdId}/bills/${billId}`);
  }
}

export async function markBillPaidAndLog(
  householdId: string,
  uid: string,
  memberName: string,
  bill: BillItem
): Promise<void> {
  const monthKey = getCurrentMonthKey();
  const txId = makeDocId('tx');
  const batch = writeBatch(db);
  batch.update(doc(db, 'households', householdId, 'bills', bill.id), {
    status: 'paid',
    lastPaidMonth: monthKey,
    updatedAt: serverTimestamp(),
  });
  if (bill.amount > 0) {
    const today = getTodayStr();
    batch.set(doc(db, 'households', householdId, 'transactions', txId), {
      type: 'expense',
      amount: bill.amount,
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
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}/bills/${bill.id}`);
  }
}

export async function toggleBillStatus(
  householdId: string,
  billId: string,
  nextStatus: 'upcoming' | 'paid'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'households', householdId, 'bills', billId), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/bills/${billId}`);
  }
}

export async function deleteBillItem(householdId: string, billId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'households', householdId, 'bills', billId));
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
