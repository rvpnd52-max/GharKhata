import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

/**
 * Comprehensive static & policy verification suite for firestore.rules.
 *
 * NOTE: Runtime Firestore Emulator evaluation (@firebase/rules-unit-testing) requires
 * Java, which is not installed in this container. Run the emulator suite externally
 * once Java/Firebase Emulator Suite is available.
 */
const rules = fs.readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8')) as {
  firestore: Record<string, unknown>;
};

test('firestore.rules uses rules_version 2 and opens with global default-deny catch-all', () => {
  assert.match(rules, /^rules_version = '2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('every collection path in firebase-blueprint.json has an explicit match block in firestore.rules', () => {
  const expectedSegments = Object.keys(blueprint.firestore).map((p) => {
    const parts = p.split('/').filter(Boolean);
    return parts[parts.length - 2]; // collection name
  });
  for (const col of new Set(expectedSegments)) {
    assert.ok(
      rules.includes(`match /${col}/{`),
      `Expected match block for collection "${col}" in firestore.rules`
    );
  }
});

test('users profile blocks listing, deletion, self-upgrade of billing fields, and unsafe photoURL schemes', () => {
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow list: if false;/);
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow delete: if false;/);
  assert.match(rules, /incoming\(\)\.plan == existing\(\)\.plan/);
  assert.match(rules, /incoming\(\)\.trialEndsAt == existing\(\)\.trialEndsAt/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['displayName', 'photoURL', 'currency', 'language', 'activeHouseholdId', 'updatedAt'\]\)/);
  assert.match(rules, /data\.photoURL == '' \|\| data\.photoURL\.matches\('\^https:\/\/\.\*'\)/);
});

test('privateTransactions are strictly isolated to the owning user', () => {
  const block = rules.slice(rules.indexOf('match /privateTransactions/{txId}'));
  const section = block.slice(0, block.indexOf('\n    }\n'));
  assert.match(section, /allow get:[\s\S]*?request\.auth\.uid == userId/);
  assert.match(section, /allow list:[\s\S]*?request\.auth\.uid == userId/);
  assert.match(section, /allow create:[\s\S]*?request\.auth\.uid == userId/);
  assert.match(section, /allow update:[\s\S]*?request\.auth\.uid == userId/);
  assert.match(section, /allow delete:[\s\S]*?request\.auth\.uid == userId/);
  assert.match(section, /incoming\(\)\.memberId == request\.auth\.uid/);
  assert.match(section, /incoming\(\)\.createdBy == request\.auth\.uid/);
});

test('invites prevent listing, updates, and dangling codes not matching household active inviteCode', () => {
  const start = rules.indexOf('match /invites/{inviteCode}');
  const section = rules.slice(start, rules.indexOf('\n    }\n', start));
  assert.match(section, /allow list: if false;/);
  assert.match(section, /allow update: if false;/);
  assert.match(section, /getAfter\(\/databases\/\$\(database\)\/documents\/households\/\$\(incoming\(\)\.householdId\)\)\.data\.inviteCode == inviteCode/);
  assert.match(section, /isHouseholdAdminOrOwner\(existing\(\)\.householdId\)/);
});

test('members prevent self-promotion to admin or owner and protect owner from removal', () => {
  const start = rules.indexOf('match /members/{memberId}');
  const section = rules.slice(start, rules.indexOf('\n      // Transactions Ledger', start));
  // Create enforces role == 'member' when joining via invite
  assert.match(section, /incoming\(\)\.role == 'member'/);
  assert.match(section, /exists\(\/databases\/\$\(database\)\/documents\/invites\/\$\(incoming\(\)\.inviteCode\)\)/);
  assert.match(section, /get\(\/databases\/\$\(database\)\/documents\/households\/\$\(householdId\)\)\.data\.inviteCode == incoming\(\)\.inviteCode/);
  // Self update cannot alter role
  assert.match(section, /memberId == request\.auth\.uid && incoming\(\)\.role == existing\(\)\.role && incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['displayName'\]\)/);
  // Owner role changes restricted to ['admin', 'member'] and never owner
  assert.match(section, /isHouseholdOwner\(householdId\)[\s\S]*?memberId != get\(\/databases\/\$\(database\)\/documents\/households\/\$\(householdId\)\)\.data\.ownerId[\s\S]*?incoming\(\)\.role in \['admin', 'member'\]/);
  // Owner cannot be deleted from members
  assert.match(section, /allow delete:[\s\S]*?memberId != get\(\/databases\/\$\(database\)\/documents\/households\/\$\(householdId\)\)\.data\.ownerId/);
});

test('allowedMaxMembersForUser checks server-verified subscriptions and blocks expired/canceled plans from 8 members', () => {
  const start = rules.indexOf('function allowedMaxMembersForUser');
  const section = rules.slice(start, rules.indexOf('\n    }\n', start));
  assert.match(section, /\/subscriptions\/\$\(uid\)/);
  assert.match(section, /plan == 'family_pro'[\s\S]*?\? 8/);
  assert.match(section, /plan == 'premium' \? 4 : 2/);
  assert.match(section, /plan == 'trial'[\s\S]*?trialEndsAt > request\.time/);
  assert.match(section, /: 2\);/);
  // Should NOT allow generic fallback to 8 anymore
  assert.doesNotMatch(section, /== 'free'\s*\?\s*2\s*:\s*8/);
});

test('transactions enforce date/monthKey consistency, bills validate lastPaidMonth, and all household subcollections require membership', () => {
  assert.match(rules, /data\.date\[0:7\] == data\.monthKey/);
  assert.match(rules, /data\.lastPaidMonth == '' \|\| isValidMonthKey\(data\.lastPaidMonth\)/);
  assert.match(rules, /incoming\(\)\.memberCount <= householdEffectiveMax\(existing\(\)\)/);
  assert.match(rules, /incoming\(\)\.memberCount is int[\s\S]*?incoming\(\)\.memberCount >= 1[\s\S]*?incoming\(\)\.memberCount <= householdEffectiveMax\(existing\(\)\)/);
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/households\/\$\(householdId\)\/members\/\$\(incoming\(\)\.lastRemovedMemberId\)\)/);
  assert.match(rules, /!existsAfter\(\/databases\/\$\(database\)\/documents\/households\/\$\(householdId\)\/members\/\$\(incoming\(\)\.lastRemovedMemberId\)\)/);
  assert.match(rules, /getAfter\(\/databases\/\$\(database\)\/documents\/households\/\$\(householdId\)\)\.data\.lastRemovedMemberId == memberId/);

  for (const col of ['transactions', 'budgets', 'goals', 'staff', 'muster', 'bills']) {
    const start = rules.indexOf(`match /${col}/{`);
    assert.ok(start > 0, `Missing ${col}`);
    const nextMatch = rules.indexOf('\n      match /', start + 1);
    const snippet = rules.slice(start, nextMatch > start ? nextMatch : start + 2000);
    assert.match(snippet, /allow get:[\s\S]*?isHouseholdMember\(householdId\)/, `${col} get must check membership`);
    assert.match(snippet, /allow list:[\s\S]*?isHouseholdMember\(householdId\)/, `${col} list must check membership`);
    assert.match(snippet, /allow delete:[\s\S]*?isHouseholdMember\(householdId\)/, `${col} delete must check membership`);
  }
});

test('subscriptions, billingTokens, and billingEvents strictly forbid all client writes', () => {
  const subStart = rules.indexOf('match /subscriptions/{userId}');
  const subSec = rules.slice(subStart, rules.indexOf('\n    }\n', subStart));
  assert.match(subSec, /allow get:.*request\.auth\.uid == userId/);
  assert.match(subSec, /allow list: if false;/);
  assert.match(subSec, /allow create, update, delete: if false;/);

  const tokStart = rules.indexOf('match /billingTokens/{tokenHash}');
  const tokSec = rules.slice(tokStart, rules.indexOf('\n    }\n', tokStart));
  assert.match(tokSec, /allow read, write: if false;/);

  const evtStart = rules.indexOf('match /billingEvents/{eventId}');
  const evtSec = rules.slice(evtStart, rules.indexOf('\n    }\n', evtStart));
  assert.match(evtSec, /allow read, write: if false;/);
});

test('no blanket signed-in reads or client-delegated list rules exist', () => {
  assert.doesNotMatch(rules, /allow\s+(read|get|list)\s*:\s*if\s+isSignedIn\(\)\s*;/);
});
