import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  type AuthedRequest,
  createRequireFirebaseAuth,
  extractSafeAuthErrorCode,
} from '../server/authMiddleware.ts';

function makeMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  return {
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  };
}

function makeMockReq(authorization?: string): AuthedRequest {
  return {
    headers: authorization !== undefined ? { authorization } : {},
  } as unknown as AuthedRequest;
}

const TEST_SENSITIVE_TOKEN = 'fake.id.token-never-log-xyz987';
const TEST_SENSITIVE_EMAIL = 'private-user@example.test';
const TEST_SENSITIVE_UID = 'uid_private_abc_123';

test('production uses Firebase Admin verifyIdToken(token) and populates AuthedRequest fields on valid token', async () => {
  const logs: string[] = [];
  let adminVerifyCalls = 0;
  let devVerifyCalls = 0;
  let nextCalled = false;

  const middleware = createRequireFirebaseAuth({
    getIsProdFirebaseBackend: () => true,
    getFirebaseProjectId: () => 'gharkhata-production-f8d3b',
    isAdminEnabled: () => true,
    getAdminAuth: () => ({
      async verifyIdToken(idToken: string) {
        adminVerifyCalls += 1;
        assert.equal(idToken, TEST_SENSITIVE_TOKEN);
        assert.equal(arguments.length, 1, 'middleware must call verifyIdToken(token) without checkRevoked');
        return {
          uid: TEST_SENSITIVE_UID,
          email: TEST_SENSITIVE_EMAIL,
          email_verified: true,
          auth_time: 1_800_000_123,
        };
      },
    }),
    verifyDevIdToken: async () => {
      devVerifyCalls += 1;
      throw new Error('Dev verifier must not be called in production');
    },
    logWarn: (msg) => logs.push(msg),
  });

  const req = makeMockReq(`Bearer ${TEST_SENSITIVE_TOKEN}`);
  const res = makeMockRes();
  await middleware(req, res as unknown as Parameters<typeof middleware>[1], () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(adminVerifyCalls, 1);
  assert.equal(devVerifyCalls, 0);
  assert.equal(req.authUid, TEST_SENSITIVE_UID);
  assert.equal(req.authEmail, TEST_SENSITIVE_EMAIL);
  assert.equal(req.authEmailVerified, true);
  assert.equal(req.authTimeSec, 1_800_000_123);
  assert.equal(req.authIdToken, TEST_SENSITIVE_TOKEN);
  assert.equal(logs.length, 0);
});

test('production returns 401 on invalid/expired token and logs only safe Firebase error code', async () => {
  const errorCases: Array<{ err: unknown; expectedCode: string }> = [
    {
      err: Object.assign(
        new Error(`Expired token ${TEST_SENSITIVE_TOKEN} for ${TEST_SENSITIVE_EMAIL} (${TEST_SENSITIVE_UID})`),
        { code: 'auth/id-token-expired' }
      ),
      expectedCode: 'auth/id-token-expired',
    },
    {
      err: Object.assign(
        new Error(`Malformed Bearer ${TEST_SENSITIVE_TOKEN}`),
        { code: 'auth/argument-error' }
      ),
      expectedCode: 'auth/argument-error',
    },
    {
      err: new Error(`Unexpected failure ${TEST_SENSITIVE_TOKEN} ${TEST_SENSITIVE_EMAIL}`),
      expectedCode: 'auth/verification-failed',
    },
  ];

  for (const tc of errorCases) {
    const logs: string[] = [];
    let nextCalled = false;
    const middleware = createRequireFirebaseAuth({
      getIsProdFirebaseBackend: () => true,
      getFirebaseProjectId: () => 'gharkhata-production-f8d3b',
      isAdminEnabled: () => true,
      getAdminAuth: () => ({
        async verifyIdToken() {
          throw tc.err;
        },
      }),
      verifyDevIdToken: async () => {
        throw new Error('Must not fall back to dev verifier in production');
      },
      logWarn: (msg) => logs.push(msg),
    });

    const req = makeMockReq(`Bearer ${TEST_SENSITIVE_TOKEN}`);
    const res = makeMockRes();
    await middleware(req, res as unknown as Parameters<typeof middleware>[1], () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
    assert.equal(logs.length, 1);
    assert.ok(logs[0].includes(tc.expectedCode));
    const joined = logs.join('\n') + JSON.stringify(res.body);
    assert.equal(joined.includes(TEST_SENSITIVE_TOKEN), false, 'token must never be logged or returned');
    assert.equal(joined.includes('Bearer '), false, 'Authorization header must never be logged');
    assert.equal(joined.includes(TEST_SENSITIVE_EMAIL), false, 'email must never be logged');
    assert.equal(joined.includes(TEST_SENSITIVE_UID), false, 'UID must never be logged');
  }
});

test('production fails closed with 503 when Admin SDK or Auth instance is unavailable', async () => {
  const scenarios = [
    { isAdminEnabled: false, adminAuth: null },
    {
      isAdminEnabled: true,
      adminAuth: null,
    },
    {
      isAdminEnabled: false,
      adminAuth: {
        async verifyIdToken() {
          return { uid: TEST_SENSITIVE_UID };
        },
      },
    },
  ];

  for (const s of scenarios) {
    let devVerifyCalls = 0;
    let nextCalled = false;
    const logs: string[] = [];

    const middleware = createRequireFirebaseAuth({
      getIsProdFirebaseBackend: () => true,
      getFirebaseProjectId: () => 'gharkhata-production-f8d3b',
      isAdminEnabled: () => s.isAdminEnabled,
      getAdminAuth: () => s.adminAuth,
      verifyDevIdToken: async () => {
        devVerifyCalls += 1;
        return { uid: TEST_SENSITIVE_UID, emailVerified: true };
      },
      logWarn: (msg) => logs.push(msg),
    });

    const req = makeMockReq(`Bearer ${TEST_SENSITIVE_TOKEN}`);
    const res = makeMockRes();
    await middleware(req, res as unknown as Parameters<typeof middleware>[1], () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 503);
    assert.equal(devVerifyCalls, 0, 'must never bypass Admin SDK in production');
    assert.equal(logs.join('\n').includes(TEST_SENSITIVE_TOKEN), false);
  }
});

test('development environment preserves custom verifyFirebaseIdToken() fallback without requiring Admin SDK', async () => {
  let adminVerifyCalls = 0;
  let devVerifyCalls = 0;
  let nextCalled = false;

  const middleware = createRequireFirebaseAuth({
    getIsProdFirebaseBackend: () => false,
    getFirebaseProjectId: () => 'jittery-cascade-jlhpf',
    isAdminEnabled: () => false,
    getAdminAuth: () => ({
      async verifyIdToken() {
        adminVerifyCalls += 1;
        return { uid: 'should-not-run' };
      },
    }),
    verifyDevIdToken: async (token, projectId) => {
      devVerifyCalls += 1;
      assert.equal(token, TEST_SENSITIVE_TOKEN);
      assert.equal(projectId, 'jittery-cascade-jlhpf');
      return {
        uid: TEST_SENSITIVE_UID,
        email: TEST_SENSITIVE_EMAIL,
        emailVerified: true,
        authTimeSec: 1_800_000_456,
      };
    },
    logWarn: () => {},
  });

  const req = makeMockReq(`Bearer ${TEST_SENSITIVE_TOKEN}`);
  const res = makeMockRes();
  await middleware(req, res as unknown as Parameters<typeof middleware>[1], () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(devVerifyCalls, 1);
  assert.equal(adminVerifyCalls, 0);
  assert.equal(req.authUid, TEST_SENSITIVE_UID);
  assert.equal(req.authEmail, TEST_SENSITIVE_EMAIL);
  assert.equal(req.authEmailVerified, true);
  assert.equal(req.authTimeSec, 1_800_000_456);
  assert.equal(req.authIdToken, TEST_SENSITIVE_TOKEN);
});

test('missing bearer token returns 401 and extractSafeAuthErrorCode sanitizes untrusted codes', async () => {
  const middleware = createRequireFirebaseAuth({
    getIsProdFirebaseBackend: () => true,
    getFirebaseProjectId: () => 'gharkhata-production-f8d3b',
    isAdminEnabled: () => true,
    getAdminAuth: () => ({
      async verifyIdToken() {
        return { uid: TEST_SENSITIVE_UID };
      },
    }),
    verifyDevIdToken: async () => ({ uid: TEST_SENSITIVE_UID, emailVerified: false }),
    logWarn: () => {},
  });

  for (const header of [undefined, '', 'Basic abc', 'Bearer   ']) {
    let nextCalled = false;
    const res = makeMockRes();
    await middleware(makeMockReq(header), res as unknown as Parameters<typeof middleware>[1], () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  }

  assert.equal(extractSafeAuthErrorCode({ code: 'auth/id-token-revoked' }), 'auth/id-token-revoked');
  assert.equal(extractSafeAuthErrorCode({ code: 'auth/bad token with secrets' }), 'auth/verification-failed');
  assert.equal(extractSafeAuthErrorCode({ code: 'NOT_FIREBASE' }), 'auth/verification-failed');
  assert.equal(extractSafeAuthErrorCode(null), 'auth/verification-failed');
});

test('account deletion endpoint preserves server-side verifyIdToken(token, true) revocation check', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(
    serverSource,
    /app\.post\('\/api\/account\/delete'[\s\S]*?adminServices\.auth\.verifyIdToken\(req\.authIdToken,\s*true\)/
  );
});
