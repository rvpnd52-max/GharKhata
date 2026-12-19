# Security Specification — GharKhata Family Expense Tracker

## 1. Data Invariants
1. User PII (`email`, `photoURL`) is isolated strictly inside `/users/{userId}` and readable/writable only by `request.auth.uid == userId`.
2. Shared household member records inside `/households/{householdId}/members/{memberId}` contain only `uid`, `displayName`, `role`, optional `inviteCode`, and `joinedAt`.
3. Every subcollection operation under `/households/{householdId}` validates membership against `/households/{householdId}/members/$(request.auth.uid)` (Master Gate).
4. Joining a household as a `member` requires a valid `inviteCode` matching an existing `/invites/{inviteCode}` document whose `householdId` equals the target household.
5. All `create` writes enforce exact `hasAll` + `hasOnly` key allowlists, verified `request.auth.token.email_verified == true`, exact server timestamp `request.time`, and bounded numeric/string lengths.
6. All `update` writes start with `isValid[Entity](incoming())`, enforce immutable ownership/creation fields, and allowlist changed fields with `affectedKeys().hasOnly(...)`.
7. No collection grants unrestricted `list` access. `/invites` forbids `list` completely (single-doc `get` only).
8. Path IDs are validated with `isValidId()` on single-document operations (`get`, `create`, `update`, `delete`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified email spoof**: Write to `/households/h1/transactions/t1` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Cross-user PII read**: `get /users/otherUid` as authenticated user -> `PERMISSION_DENIED`.
3. **Invite enumeration**: `list /invites` -> `PERMISSION_DENIED`.
4. **Forged household membership**: `create /households/h1/members/attacker` with `role: 'owner'` or invalid `inviteCode` -> `PERMISSION_DENIED`.
5. **Shadow field injection**: `create /households/h1/transactions/t1` with extra key `isAdmin: true` -> `PERMISSION_DENIED`.
6. **Negative/zero amount poisoning**: `create /households/h1/transactions/t1` with `amount: -500` -> `PERMISSION_DENIED`.
7. **Timestamp forgery**: `create /households/h1/transactions/t1` with client-supplied past `createdAt` -> `PERMISSION_DENIED`.
8. **Immutability breach**: `update /households/h1/transactions/t1` modifying `createdBy` or `createdAt` -> `PERMISSION_DENIED`.
9. **Oversized string DoS**: `create /households/h1/transactions/t1` with 10,000-character `note` -> `PERMISSION_DENIED`.
10. **Path ID poisoning**: `create /households/h1/transactions/invalid id!@#` -> `PERMISSION_DENIED`.
11. **Non-member subcollection read**: `list /households/otherHome/transactions` as non-member -> `PERMISSION_DENIED`.
12. **Privilege escalation on member update**: `update /households/h1/members/self` changing `role` from `'member'` to `'owner'` -> `PERMISSION_DENIED`.
