/**
 * Runtime Firestore Security Rules test suite using @firebase/rules-unit-testing.
 *
 * Requires Java + Firebase Emulator Suite (run via Cloud Shell or CI):
 *   npm run test:rules:emulator
 *
 * This suite runs strictly against the local emulator project "demo-gharkhata-rules"
 * and never touches Development or Production Firestore databases.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-gharkhata-rules';
let testEnv: RulesTestEnvironment;

function verifiedCtx(uid: string) {
  return testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true });
}

function unverifiedCtx(uid: string) {
  return testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: false });
}

function futureTimestamp(days = 7) {
  return Timestamp.fromDate(new Date(Date.now() + days * 86_400_000));
}

function pastTimestamp(days = 7) {
  return Timestamp.fromDate(new Date(Date.now() - days * 86_400_000));
}

function makeUserDoc(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    displayName: `User ${uid}`,
    email: `${uid}@example.com`,
    photoURL: 'https://example.com/avatar.png',
    currency: 'INR',
    language: 'en',
    plan: 'free',
    trialEndsAt: pastTimestamp(1),
    createdAt: Timestamp.fromDate(new Date(Date.now() - 86_400_000)),
    updatedAt: Timestamp.fromDate(new Date(Date.now() - 86_400_000)),
    ...overrides,
  };
}

function makeHouseholdDoc(ownerId: string, inviteCode: string, overrides: Record<string, unknown> = {}) {
  return {
    name: 'Test Home',
    currency: 'INR',
    monthlyBudget: 50000,
    maxMembers: 2,
    memberCount: 1,
    ownerId,
    inviteCode,
    createdAt: Timestamp.fromDate(new Date(Date.now() - 86_400_000)),
    updatedAt: Timestamp.fromDate(new Date(Date.now() - 86_400_000)),
    ...overrides,
  };
}

function makeTxDoc(createdBy: string, overrides: Record<string, unknown> = {}) {
  return {
    type: 'expense',
    amount: 450,
    category: 'Groceries',
    note: 'Vegetables',
    paymentMode: 'UPI',
    date: '2026-12-10',
    monthKey: '2026-12',
    memberId: createdBy,
    memberName: 'Owner',
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

async function seedHouseholds() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'owner1'), makeUserDoc('owner1', { plan: 'free' }));
    await setDoc(doc(db, 'users', 'owner2'), makeUserDoc('owner2', { plan: 'trial', trialEndsAt: futureTimestamp(14) }));
    await setDoc(doc(db, 'users', 'admin1'), makeUserDoc('admin1'));
    await setDoc(doc(db, 'users', 'member1'), makeUserDoc('member1'));
    await setDoc(doc(db, 'users', 'member2'), makeUserDoc('member2'));
    await setDoc(doc(db, 'users', 'outsider'), makeUserDoc('outsider'));
    await setDoc(doc(db, 'users', 'expired1'), makeUserDoc('expired1', { plan: 'expired' }));
    await setDoc(doc(db, 'users', 'pro1'), makeUserDoc('pro1', { plan: 'free' }));

    await setDoc(doc(db, 'subscriptions', 'pro1'), {
      userId: 'pro1',
      plan: 'family_pro',
      status: 'active',
    });

    // Household 1 (max 2, currently 2 members: owner1 + admin1? Let's keep 3-state scenario clean)
    await setDoc(doc(db, 'households', 'h1'), makeHouseholdDoc('owner1', 'HOME11', { maxMembers: 4, memberCount: 3 }));
    await setDoc(doc(db, 'households', 'h1', 'members', 'owner1'), {
      uid: 'owner1',
      displayName: 'Owner 1',
      role: 'owner',
      joinedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h1', 'members', 'admin1'), {
      uid: 'admin1',
      displayName: 'Admin 1',
      role: 'admin',
      joinedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h1', 'members', 'member1'), {
      uid: 'member1',
      displayName: 'Member 1',
      role: 'member',
      joinedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'invites', 'HOME11'), {
      householdId: 'h1',
      householdName: 'Test Home',
      ownerId: 'owner1',
      enforcesMemberCap: true,
      createdAt: Timestamp.now(),
    });

    // Household 1 sample subcollection docs
    await setDoc(doc(db, 'households', 'h1', 'transactions', 'tx1'), makeTxDoc('owner1', { createdAt: Timestamp.now(), updatedAt: Timestamp.now() }));
    await setDoc(doc(db, 'households', 'h1', 'budgets', 'groceries'), {
      category: 'Groceries',
      limit: 10000,
      updatedBy: 'owner1',
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h1', 'goals', 'goal1'), {
      name: 'Emergency Fund',
      targetAmount: 100000,
      savedAmount: 20000,
      targetDate: '2027-12-31',
      theme: 'emergency',
      createdBy: 'owner1',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h1', 'staff', 'staff1'), {
      name: 'Cook',
      role: 'Cook',
      rateType: 'monthly',
      rate: 5000,
      createdBy: 'owner1',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h1', 'staff', 'staff1', 'muster', '2026-12'), {
      monthKey: '2026-12',
      days: { '1': 'P' },
      paid: false,
      paidAmount: 0,
      updatedBy: 'owner1',
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h1', 'bills', 'bill1'), {
      title: 'Electricity',
      kind: 'bill',
      category: 'Utilities',
      amount: 1800,
      dueDate: '2026-12-28',
      cycle: 'monthly',
      status: 'upcoming',
      lastPaidMonth: '2026-11',
      createdBy: 'owner1',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });

    // Household 2 (capped at 2, already full with owner2 + member2)
    await setDoc(doc(db, 'households', 'h2'), makeHouseholdDoc('owner2', 'HOME22', { maxMembers: 2, memberCount: 2 }));
    await setDoc(doc(db, 'households', 'h2', 'members', 'owner2'), {
      uid: 'owner2',
      displayName: 'Owner 2',
      role: 'owner',
      joinedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h2', 'members', 'member2'), {
      uid: 'member2',
      displayName: 'Member 2',
      role: 'member',
      joinedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'invites', 'HOME22'), {
      householdId: 'h2',
      householdName: 'Home 2',
      ownerId: 'owner2',
      enforcesMemberCap: true,
      createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'households', 'h2', 'transactions', 'tx2'), makeTxDoc('owner2', { createdAt: Timestamp.now(), updatedAt: Timestamp.now() }));

    // Private transaction for owner1
    await setDoc(doc(db, 'users', 'owner1', 'privateTransactions', 'ptx1'), makeTxDoc('owner1', { createdAt: Timestamp.now(), updatedAt: Timestamp.now() }));
  });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedHouseholds();
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

describe('Firestore Rules Runtime Verification', () => {
  it('blocks unauthenticated and unverified writes and unauthorized reads', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anonDb, 'households', 'h1')));
    await assertFails(getDoc(doc(anonDb, 'users', 'owner1')));
    await assertFails(getDocs(collection(anonDb, 'invites')));

    const unvDb = unverifiedCtx('owner1').firestore();
    await assertFails(
      setDoc(doc(unvDb, 'households', 'h1', 'transactions', 'tx_unv'), makeTxDoc('owner1'))
    );
  });

  it('enforces strict cross-household isolation across all subcollections', async () => {
    const h1MemberDb = verifiedCtx('member1').firestore();
    await assertSucceeds(getDoc(doc(h1MemberDb, 'households', 'h1')));
    await assertSucceeds(getDoc(doc(h1MemberDb, 'households', 'h1', 'transactions', 'tx1')));
    await assertFails(getDoc(doc(h1MemberDb, 'households', 'h2')));
    await assertFails(getDoc(doc(h1MemberDb, 'households', 'h2', 'transactions', 'tx2')));
    await assertFails(getDocs(collection(h1MemberDb, 'households', 'h2', 'members')));
    await assertFails(getDocs(collection(h1MemberDb, 'households', 'h2', 'budgets')));
    await assertFails(getDocs(collection(h1MemberDb, 'households', 'h2', 'goals')));
    await assertFails(getDocs(collection(h1MemberDb, 'households', 'h2', 'staff')));
    await assertFails(getDocs(collection(h1MemberDb, 'households', 'h2', 'bills')));
    await assertFails(
      setDoc(doc(h1MemberDb, 'households', 'h2', 'transactions', 'tx_evil'), makeTxDoc('member1'))
    );
  });

  it('isolates privateTransactions strictly to the owning user', async () => {
    const owner1Db = verifiedCtx('owner1').firestore();
    const member1Db = verifiedCtx('member1').firestore();
    await assertSucceeds(getDoc(doc(owner1Db, 'users', 'owner1', 'privateTransactions', 'ptx1')));
    await assertFails(getDoc(doc(member1Db, 'users', 'owner1', 'privateTransactions', 'ptx1')));
    await assertFails(getDocs(collection(member1Db, 'users', 'owner1', 'privateTransactions')));
  });

  it('protects user profiles, photoURL schemes, and billing fields', async () => {
    const owner1Db = verifiedCtx('owner1').firestore();
    await assertFails(getDocs(collection(owner1Db, 'users')));
    await assertFails(deleteDoc(doc(owner1Db, 'users', 'owner1')));
    await assertFails(updateDoc(doc(owner1Db, 'users', 'owner1'), { plan: 'family_pro', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(owner1Db, 'users', 'owner1'), { trialEndsAt: futureTimestamp(365), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(owner1Db, 'users', 'owner1'), { photoURL: 'javascript:alert(1)', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(owner1Db, 'users', 'owner1'), { photoURL: 'https://example.com/new.png', updatedAt: serverTimestamp() }));

    // Subscriptions, billingTokens, billingEvents are read-only or denied to clients
    const pro1Db = verifiedCtx('pro1').firestore();
    await assertSucceeds(getDoc(doc(pro1Db, 'subscriptions', 'pro1')));
    await assertFails(getDoc(doc(owner1Db, 'subscriptions', 'pro1')));
    await assertFails(setDoc(doc(pro1Db, 'subscriptions', 'pro1'), { userId: 'pro1', plan: 'family_pro', status: 'active' }));
    await assertFails(setDoc(doc(pro1Db, 'billingTokens', 'abc'), { userId: 'pro1' }));
    await assertFails(getDoc(doc(pro1Db, 'billingEvents', 'evt1')));
  });

  it('prevents invite listing, updates, and dangling invite creation', async () => {
    const owner1Db = verifiedCtx('owner1').firestore();
    await assertFails(getDocs(collection(owner1Db, 'invites')));
    await assertSucceeds(getDoc(doc(owner1Db, 'invites', 'HOME11')));
    await assertFails(updateDoc(doc(owner1Db, 'invites', 'HOME11'), { householdName: 'Hijacked' }));
    await assertFails(
      setDoc(doc(owner1Db, 'invites', 'FAKE99'), {
        householdId: 'h1',
        householdName: 'Test Home',
        ownerId: 'owner1',
        enforcesMemberCap: true,
        createdAt: serverTimestamp(),
      })
    );
  });

  it('enforces plan member caps and blocks expired/canceled users from 8 members', async () => {
    // Expired user cannot create household with maxMembers > 2
    const expiredDb = verifiedCtx('expired1').firestore();
    const expiredBatch = writeBatch(expiredDb);
    expiredBatch.set(doc(expiredDb, 'households', 'h_exp'), makeHouseholdDoc('expired1', 'EXP111', { maxMembers: 8, memberCount: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    expiredBatch.set(doc(expiredDb, 'households', 'h_exp', 'members', 'expired1'), { uid: 'expired1', displayName: 'Exp', role: 'owner', joinedAt: serverTimestamp() });
    await assertFails(expiredBatch.commit());

    // Server-verified family_pro user CAN create household with maxMembers = 8
    const proDb = verifiedCtx('pro1').firestore();
    const proBatch = writeBatch(proDb);
    proBatch.set(doc(proDb, 'households', 'h_pro'), makeHouseholdDoc('pro1', 'PRO111', { maxMembers: 8, memberCount: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    proBatch.set(doc(proDb, 'households', 'h_pro', 'members', 'pro1'), { uid: 'pro1', displayName: 'Pro', role: 'owner', joinedAt: serverTimestamp() });
    proBatch.set(doc(proDb, 'invites', 'PRO111'), { householdId: 'h_pro', householdName: 'Test Home', ownerId: 'pro1', enforcesMemberCap: true, createdAt: serverTimestamp() });
    await assertSucceeds(proBatch.commit());

    // 3rd member cannot join full h2 (memberCount 2 == maxMembers 2)
    const outsiderDb = verifiedCtx('outsider').firestore();
    const joinFullBatch = writeBatch(outsiderDb);
    joinFullBatch.set(doc(outsiderDb, 'households', 'h2', 'members', 'outsider'), {
      uid: 'outsider',
      displayName: 'Outsider',
      role: 'member',
      inviteCode: 'HOME22',
      joinedAt: serverTimestamp(),
    });
    joinFullBatch.update(doc(outsiderDb, 'households', 'h2'), {
      memberCount: 3,
      updatedAt: serverTimestamp(),
    });
    await assertFails(joinFullBatch.commit());
  });

  it('prevents arbitrary owner/admin memberCount updates without deleting a member', async () => {
    const owner1Db = verifiedCtx('owner1').firestore();
    // Arbitrary decrement without deleting member doc MUST fail
    await assertFails(updateDoc(doc(owner1Db, 'households', 'h1'), { memberCount: 1, updatedAt: serverTimestamp() }));
    await assertFails(
      updateDoc(doc(owner1Db, 'households', 'h1'), {
        memberCount: 2,
        lastRemovedMemberId: 'member1',
        updatedAt: serverTimestamp(),
      })
    );
    // Arbitrary increment MUST fail
    await assertFails(updateDoc(doc(owner1Db, 'households', 'h1'), { memberCount: 4, updatedAt: serverTimestamp() }));

    // Atomic removal WITH member delete + matching lastRemovedMemberId SUCCEEDS
    const validRemove = writeBatch(owner1Db);
    validRemove.delete(doc(owner1Db, 'households', 'h1', 'members', 'member1'));
    validRemove.update(doc(owner1Db, 'households', 'h1'), {
      memberCount: 2,
      lastRemovedMemberId: 'member1',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(validRemove.commit());

    // Replaying decrement with already-removed member1 MUST fail
    await assertFails(
      updateDoc(doc(owner1Db, 'households', 'h1'), {
        memberCount: 1,
        lastRemovedMemberId: 'member1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('enforces household roles and protects owner from removal', async () => {
    const member1Db = verifiedCtx('member1').firestore();
    const admin1Db = verifiedCtx('admin1').firestore();
    const owner1Db = verifiedCtx('owner1').firestore();

    // Member cannot self-promote
    await assertFails(updateDoc(doc(member1Db, 'households', 'h1', 'members', 'member1'), { role: 'admin' }));
    await assertFails(updateDoc(doc(member1Db, 'households', 'h1', 'members', 'member1'), { role: 'owner' }));
    // Admin cannot remove owner
    const removeOwner = writeBatch(admin1Db);
    removeOwner.delete(doc(admin1Db, 'households', 'h1', 'members', 'owner1'));
    removeOwner.update(doc(admin1Db, 'households', 'h1'), { memberCount: 2, lastRemovedMemberId: 'owner1', updatedAt: serverTimestamp() });
    await assertFails(removeOwner.commit());
    // Owner can toggle member <-> admin
    await assertSucceeds(updateDoc(doc(owner1Db, 'households', 'h1', 'members', 'member1'), { role: 'admin' }));
    assert.ok(true);
  });

  it('validates transaction date/monthKey consistency and bill lastPaidMonth format', async () => {
    const owner1Db = verifiedCtx('owner1').firestore();
    await assertFails(
      setDoc(
        doc(owner1Db, 'households', 'h1', 'transactions', 'tx_bad_month'),
        makeTxDoc('owner1', { date: '2026-11-10', monthKey: '2026-12' })
      )
    );
    await assertSucceeds(
      setDoc(
        doc(owner1Db, 'households', 'h1', 'transactions', 'tx_ok'),
        makeTxDoc('owner1', { date: '2026-12-15', monthKey: '2026-12' })
      )
    );
    await assertFails(
      updateDoc(doc(owner1Db, 'households', 'h1', 'bills', 'bill1'), {
        lastPaidMonth: 'invalid',
        updatedAt: serverTimestamp(),
      })
    );
  });
});
