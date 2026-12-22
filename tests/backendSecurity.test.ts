import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCOUNT_DELETE_CONFIRM_PHRASE,
  validateAccountDeletionRequest,
} from '../server/accountDeletion.ts';
import {
  getFirebaseAdminServices,
  PRODUCTION_FIREBASE_PROJECT_ID,
  resetFirebaseAdminCacheForTests,
  resolveBackendFirebaseEnv,
} from '../server/firebaseAdmin.ts';
import { createRateLimiter } from '../server/rateLimit.ts';

test('validateAccountDeletionRequest rejects missing confirmation, stale auth_time, and invalid uid', () => {
  const nowSec = 1_750_000_000;

  // Invalid UID
  const badUid = validateAccountDeletionRequest({
    uid: '../admin',
    confirmPhrase: ACCOUNT_DELETE_CONFIRM_PHRASE,
    authTimeSec: nowSec - 10,
    nowSec,
  });
  assert.equal(badUid.ok, false);
  if (!badUid.ok) assert.equal(badUid.httpStatus, 401);

  // Wrong confirmation phrase
  const badConfirm = validateAccountDeletionRequest({
    uid: 'user_abc_123',
    confirmPhrase: 'YES',
    authTimeSec: nowSec - 10,
    nowSec,
  });
  assert.equal(badConfirm.ok, false);
  if (!badConfirm.ok) {
    assert.equal(badConfirm.httpStatus, 400);
    assert.equal(badConfirm.errorCode, 'CONFIRMATION_REQUIRED');
  }

  // Missing auth_time
  const missingAuthTime = validateAccountDeletionRequest({
    uid: 'user_abc_123',
    confirmPhrase: ACCOUNT_DELETE_CONFIRM_PHRASE,
    authTimeSec: undefined,
    nowSec,
  });
  assert.equal(missingAuthTime.ok, false);
  if (!missingAuthTime.ok) {
    assert.equal(missingAuthTime.httpStatus, 403);
    assert.equal(missingAuthTime.errorCode, 'REAUTH_REQUIRED');
  }

  // Stale auth_time (> 10 min)
  const stale = validateAccountDeletionRequest({
    uid: 'user_abc_123',
    confirmPhrase: ACCOUNT_DELETE_CONFIRM_PHRASE,
    authTimeSec: nowSec - 601,
    nowSec,
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) {
    assert.equal(stale.httpStatus, 403);
    assert.equal(stale.errorCode, 'REAUTH_REQUIRED');
  }

  // Valid fresh request
  const ok = validateAccountDeletionRequest({
    uid: 'user_abc_123',
    confirmPhrase: ACCOUNT_DELETE_CONFIRM_PHRASE,
    authTimeSec: nowSec - 60,
    nowSec,
  });
  assert.equal(ok.ok, true);
});

test('getFirebaseAdminServices stays disabled in development and refuses non-production project IDs', () => {
  resetFirebaseAdminCacheForTests();
  const devStatus = getFirebaseAdminServices({
    projectId: PRODUCTION_FIREBASE_PROJECT_ID,
    isProductionEnv: false,
  });
  assert.equal(devStatus.enabled, false);
  assert.equal(devStatus.mode, 'disabled');

  resetFirebaseAdminCacheForTests();
  const wrongProj = getFirebaseAdminServices({
    projectId: 'wrong-dev-project',
    isProductionEnv: true,
  });
  assert.equal(wrongProj.enabled, false);
  assert.equal(wrongProj.mode, 'disabled');
  assert.match(wrongProj.reason, /gharkhata-production-f8d3b/);

  resetFirebaseAdminCacheForTests();
});

test('createRateLimiter enforces per-key limits and emits Retry-After / 429', () => {
  const limiter = createRateLimiter({ name: 'test_bucket', windowMs: 60_000, max: 2 });
  const makeRes = () => {
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let payload: unknown = null;
    return {
      headers,
      get statusCode() { return statusCode; },
      get payload() { return payload; },
      setHeader(k: string, v: string) { headers[k] = v; },
      status(code: number) { statusCode = code; return this; },
      json(body: unknown) { payload = body; return this; },
    };
  };

  const req = { ip: '127.0.0.1', authUid: 'u1' } as unknown as Parameters<typeof limiter>[0];

  let nextCalls = 0;
  const r1 = makeRes();
  limiter(req, r1 as unknown as Parameters<typeof limiter>[1], () => { nextCalls += 1; });
  assert.equal(nextCalls, 1);
  assert.equal(r1.headers['X-RateLimit-Remaining'], '1');

  const r2 = makeRes();
  limiter(req, r2 as unknown as Parameters<typeof limiter>[1], () => { nextCalls += 1; });
  assert.equal(nextCalls, 2);
  assert.equal(r2.headers['X-RateLimit-Remaining'], '0');

  const r3 = makeRes();
  limiter(req, r3 as unknown as Parameters<typeof limiter>[1], () => { nextCalls += 1; });
  assert.equal(nextCalls, 2);
  assert.equal(r3.statusCode, 429);
  assert.ok(Number(r3.headers['Retry-After']) >= 1);
  assert.equal((r3.payload as { errorCode: string }).errorCode, 'RATE_LIMITED');
});

test('resolveBackendFirebaseEnv isolates Dev preview from misplaced prod env vars and locks prod strictly', () => {
  const devWithProdEnv = resolveBackendFirebaseEnv({
    nodeEnv: 'development',
    firebaseEnv: 'production',
    envProjectId: PRODUCTION_FIREBASE_PROJECT_ID,
    devConfigProjectId: 'jittery-cascade-jlhpf',
  });
  assert.equal(devWithProdEnv.isProdFirebaseBackend, false);
  assert.equal(devWithProdEnv.firebaseProjectId, 'jittery-cascade-jlhpf');
  assert.equal(devWithProdEnv.overrodeProdEnvInDev, true);
  assert.ok(devWithProdEnv.warning);

  const prodClean = resolveBackendFirebaseEnv({
    nodeEnv: 'production',
    firebaseEnv: 'production',
    envProjectId: PRODUCTION_FIREBASE_PROJECT_ID,
    devConfigProjectId: 'jittery-cascade-jlhpf',
  });
  assert.equal(prodClean.isProdFirebaseBackend, true);
  assert.equal(prodClean.firebaseProjectId, PRODUCTION_FIREBASE_PROJECT_ID);
  assert.equal(prodClean.warning, null);

  const prodRefusesDev = resolveBackendFirebaseEnv({
    nodeEnv: 'production',
    firebaseEnv: 'production',
    envProjectId: 'jittery-cascade-jlhpf',
    devConfigProjectId: 'jittery-cascade-jlhpf',
  });
  assert.equal(prodRefusesDev.isProdFirebaseBackend, true);
  assert.equal(prodRefusesDev.firebaseProjectId, '');
  assert.ok(prodRefusesDev.warning);

  const prodMissing = resolveBackendFirebaseEnv({
    nodeEnv: 'production',
    firebaseEnv: 'production',
    envProjectId: '',
    devConfigProjectId: '',
  });
  assert.equal(prodMissing.isProdFirebaseBackend, true);
  assert.equal(prodMissing.firebaseProjectId, '');

  const devExplicitOptIn = resolveBackendFirebaseEnv({
    nodeEnv: 'development',
    firebaseEnv: 'production',
    envProjectId: PRODUCTION_FIREBASE_PROJECT_ID,
    devConfigProjectId: 'jittery-cascade-jlhpf',
    allowProdInDev: true,
  });
  assert.equal(devExplicitOptIn.isProdFirebaseBackend, true);
  assert.equal(devExplicitOptIn.firebaseProjectId, PRODUCTION_FIREBASE_PROJECT_ID);
});
