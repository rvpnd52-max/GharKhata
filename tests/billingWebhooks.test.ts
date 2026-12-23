import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import {
  EphemeralBillingGuard,
  hashSha256,
  type PlaySubscriptionV2Response,
} from '../server/billingSecurity.ts';
import {
  createDisabledWebWebhookHandler,
  createPlayRtdnWebhookHandler,
  type GoogleJwksResponse,
  type PlayRtdnEnvConfig,
  resolveRtdnAuthConfig,
} from '../server/billingWebhooks.ts';
import {
  type AsyncBillingStore,
  EphemeralAsyncBillingStore,
} from '../server/firestoreBillingStore.ts';

// Ephemeral RSA key pairs generated strictly in memory for unit/route tests (no hardcoded keys).
const TEST_PRIMARY_KEYPAIR = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_WRONG_KEYPAIR = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'test-google-oidc-kid-1';

const TEST_JWKS: GoogleJwksResponse = {
  keys: [
    {
      ...(TEST_PRIMARY_KEYPAIR.publicKey.export({ format: 'jwk' }) as crypto.JsonWebKey),
      kid: TEST_KID,
      kty: 'RSA',
      alg: 'RS256',
      use: 'sig',
    },
  ],
};

// Placeholder test identifiers (NOT real production package names, accounts, or secrets)
const TEST_AUDIENCE = 'https://example.test/api/billing/play-rtdn-webhook';
const TEST_SERVICE_ACCOUNT = 'pubsub-push-test@example-test.iam.gserviceaccount.com';
const TEST_PACKAGE_NAME = 'com.example.gharkhata.test';
const TEST_PURCHASE_TOKEN = 'test-purchase-token-never-log-1234567890';
const TEST_STATIC_TOKEN = 'test-legacy-static-token-never-log-abcdef';
const TEST_WEBHOOK_SECRET = 'test-web-webhook-secret-never-log-987654';
const TEST_OWNER_UID = 'user_rtdn_owner_1';
const FIXED_NOW_SEC = 1_800_000_000;
const FIXED_NOW_MS = FIXED_NOW_SEC * 1000;

function signTestJwt(params: {
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  privateKey?: crypto.KeyObject;
}): string {
  const header = { alg: 'RS256', typ: 'JWT', kid: TEST_KID, ...params.header };
  const payload = {
    iss: 'https://accounts.google.com',
    aud: TEST_AUDIENCE,
    sub: '123456789012345678901',
    email: TEST_SERVICE_ACCOUNT,
    email_verified: true,
    iat: FIXED_NOW_SEC - 30,
    exp: FIXED_NOW_SEC + 300,
    ...params.claims,
  };
  const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sigB64 = signer.sign(params.privateKey ?? TEST_PRIMARY_KEYPAIR.privateKey).toString('base64url');
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

function makePubSubEnvelope(messageId: string, dataObj: Record<string, unknown>) {
  return {
    message: {
      messageId,
      data: Buffer.from(JSON.stringify(dataObj), 'utf8').toString('base64'),
    },
    subscription: 'projects/example-test/subscriptions/rtdn-push',
  };
}

function makeActivePlayResponse(overrides: Partial<PlaySubscriptionV2Response> = {}): PlaySubscriptionV2Response {
  return {
    startTime: new Date(FIXED_NOW_MS - 3600_000).toISOString(),
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    latestOrderId: 'GPA.TEST-0001-0002',
    lineItems: [
      {
        productId: 'gharkhata_family_pro_annual',
        expiryTime: new Date(FIXED_NOW_MS + 365 * 86_400_000).toISOString(),
        autoRenewingPlan: { autoRenewEnabled: true },
      },
    ],
    externalAccountIdentifiers: {
      obfuscatedExternalAccountId: hashSha256(TEST_OWNER_UID),
    },
    ...overrides,
  };
}

async function withWebhookTestServer(params: {
  env?: Partial<PlayRtdnEnvConfig>;
  store?: AsyncBillingStore | null;
  fetchPlaySubscription?: (
    packageName: string,
    purchaseToken: string,
    serviceAccountJson: string
  ) => Promise<PlaySubscriptionV2Response>;
  run: (ctx: {
    baseUrl: string;
    logs: string[];
    store: AsyncBillingStore | null;
    playCalls: Array<{ packageName: string; purchaseToken: string }>;
  }) => Promise<void>;
}) {
  const logs: string[] = [];
  const playCalls: Array<{ packageName: string; purchaseToken: string }> = [];
  const defaultGuard = new EphemeralBillingGuard();
  const store = params.store === undefined ? new EphemeralAsyncBillingStore(defaultGuard) : params.store;

  const env: PlayRtdnEnvConfig = {
    isProduction: true,
    oidcAudience: TEST_AUDIENCE,
    oidcServiceAccountEmail: TEST_SERVICE_ACCOUNT,
    expectedPackageName: TEST_PACKAGE_NAME,
    playServiceAccountJson: '{"client_email":"test@example.invalid","private_key":"unused"}',
    ...params.env,
  };

  const app = express();
  app.use(express.json({ limit: '512kb' }));
  app.post(
    '/api/billing/play-rtdn-webhook',
    createPlayRtdnWebhookHandler({
      getEnv: () => env,
      getStore: () => store,
      fetchGoogleJwks: async () => TEST_JWKS,
      fetchPlaySubscription: async (packageName, purchaseToken, serviceAccountJson) => {
        playCalls.push({ packageName, purchaseToken });
        if (params.fetchPlaySubscription) {
          return params.fetchPlaySubscription(packageName, purchaseToken, serviceAccountJson);
        }
        return makeActivePlayResponse();
      },
      nowSec: () => FIXED_NOW_SEC,
      nowMs: () => FIXED_NOW_MS,
      logWarn: (msg) => logs.push(msg),
      logError: (msg) => logs.push(msg),
    })
  );
  app.post('/api/billing/webhook', createDisabledWebWebhookHandler());

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await params.run({ baseUrl, logs, store, playCalls });
    const joinedLogs = logs.join('\n');
    assert.equal(joinedLogs.includes(TEST_PURCHASE_TOKEN), false, 'purchaseToken must never appear in logs');
    assert.equal(joinedLogs.includes(TEST_STATIC_TOKEN), false, 'static token must never appear in logs');
    assert.equal(joinedLogs.includes(TEST_WEBHOOK_SECRET), false, 'webhook secret must never appear in logs');
    assert.equal(joinedLogs.includes('Bearer '), false, 'Bearer tokens must never appear in logs');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('RTDN webhook rejects missing OIDC token, invalid signature, wrong issuer, expired JWT, wrong audience, wrong service account, and unverified email', async () => {
  await withWebhookTestServer({
    env: { legacyStaticToken: TEST_STATIC_TOKEN, allowLegacyStaticToken: true },
    run: async ({ baseUrl, logs, playCalls }) => {
      const validBody = makePubSubEnvelope('msg-auth-check', {
        packageName: TEST_PACKAGE_NAME,
        subscriptionNotification: {
          notificationType: 2,
          subscriptionId: 'gharkhata_family_pro_annual',
          purchaseToken: TEST_PURCHASE_TOKEN,
        },
      });

      const cases: Array<{ name: string; headers: Record<string, string>; expectedCode: string }> = [
        { name: 'missing OIDC token', headers: {}, expectedCode: 'OIDC_TOKEN_MISSING' },
        {
          name: 'legacy static token ignored when OIDC is configured',
          headers: { 'x-rtdn-token': TEST_STATIC_TOKEN },
          expectedCode: 'OIDC_TOKEN_MISSING',
        },
        {
          name: 'invalid signature',
          headers: { Authorization: `Bearer ${signTestJwt({ privateKey: TEST_WRONG_KEYPAIR.privateKey })}` },
          expectedCode: 'OIDC_INVALID_SIGNATURE',
        },
        {
          name: 'wrong issuer',
          headers: { Authorization: `Bearer ${signTestJwt({ claims: { iss: 'https://evil.example.com' } })}` },
          expectedCode: 'OIDC_INVALID_ISSUER',
        },
        {
          name: 'expired JWT',
          headers: {
            Authorization: `Bearer ${signTestJwt({ claims: { iat: FIXED_NOW_SEC - 600, exp: FIXED_NOW_SEC - 1 } })}`,
          },
          expectedCode: 'OIDC_TOKEN_EXPIRED',
        },
        {
          name: 'wrong audience',
          headers: {
            Authorization: `Bearer ${signTestJwt({ claims: { aud: 'https://other-service.example.com' } })}`,
          },
          expectedCode: 'OIDC_AUDIENCE_MISMATCH',
        },
        {
          name: 'wrong service account',
          headers: {
            Authorization: `Bearer ${signTestJwt({
              claims: { email: 'unauthorized@example-test.iam.gserviceaccount.com' },
            })}`,
          },
          expectedCode: 'OIDC_SERVICE_ACCOUNT_MISMATCH',
        },
        {
          name: 'unverified email claim',
          headers: {
            Authorization: `Bearer ${signTestJwt({ claims: { email_verified: false } })}`,
          },
          expectedCode: 'OIDC_EMAIL_NOT_VERIFIED',
        },
        {
          name: 'unknown signing key id',
          headers: {
            Authorization: `Bearer ${signTestJwt({ header: { kid: 'unknown-kid' } })}`,
          },
          expectedCode: 'OIDC_UNKNOWN_SIGNING_KEY',
        },
      ];

      for (const tc of cases) {
        const res = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...tc.headers },
          body: JSON.stringify(validBody),
        });
        assert.equal(res.status, 401, `${tc.name} should return 401`);
        const rawText = await res.text();
        assert.equal(rawText.includes(TEST_PURCHASE_TOKEN), false);
        assert.equal(rawText.includes(TEST_STATIC_TOKEN), false);
        const body = JSON.parse(rawText) as { received: boolean; errorCode: string };
        assert.equal(body.received, false, tc.name);
        assert.equal(body.errorCode, tc.expectedCode, tc.name);
        if (tc.headers.Authorization) {
          assert.equal(logs.join('\n').includes(tc.headers.Authorization.slice(7)), false);
        }
      }

      assert.equal(playCalls.length, 0, 'Unauthenticated notifications must never call Google Play API');
    },
  });
});

test('RTDN webhook fails closed when OIDC configuration, package config, or durable store is missing', async () => {
  // Missing OIDC config in production (even if static token exists without explicit opt-in)
  assert.equal(
    resolveRtdnAuthConfig({
      isProduction: true,
      legacyStaticToken: TEST_STATIC_TOKEN,
      allowLegacyStaticToken: false,
    }).mode,
    'misconfigured'
  );
  // Incomplete OIDC config (only audience set)
  assert.equal(
    resolveRtdnAuthConfig({
      isProduction: true,
      oidcAudience: TEST_AUDIENCE,
    }).mode,
    'misconfigured'
  );

  await withWebhookTestServer({
    env: { oidcAudience: '', oidcServiceAccountEmail: '', legacyStaticToken: TEST_STATIC_TOKEN, allowLegacyStaticToken: false },
    run: async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-rtdn-token': TEST_STATIC_TOKEN },
        body: JSON.stringify(makePubSubEnvelope('msg-no-auth', { packageName: TEST_PACKAGE_NAME })),
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { received: boolean; errorCode: string };
      assert.equal(body.received, false);
      assert.equal(body.errorCode, 'RTDN_AUTH_NOT_CONFIGURED');
    },
  });

  await withWebhookTestServer({
    env: { expectedPackageName: '' },
    run: async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signTestJwt({})}` },
        body: JSON.stringify(makePubSubEnvelope('msg-no-pkg-cfg', { packageName: TEST_PACKAGE_NAME })),
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { errorCode: string };
      assert.equal(body.errorCode, 'RTDN_PACKAGE_NOT_CONFIGURED');
    },
  });

  await withWebhookTestServer({
    store: null,
    run: async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signTestJwt({})}` },
        body: JSON.stringify(makePubSubEnvelope('msg-no-store', { packageName: TEST_PACKAGE_NAME })),
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { errorCode: string };
      assert.equal(body.errorCode, 'BILLING_STORE_UNAVAILABLE');
    },
  });
});

test('RTDN webhook rejects missing or mismatched packageName before deduplicating or calling Play API', async () => {
  await withWebhookTestServer({
    run: async ({ baseUrl, playCalls }) => {
      const authHeader = `Bearer ${signTestJwt({})}`;

      const missingPkgRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify(
          makePubSubEnvelope('msg-missing-pkg', {
            subscriptionNotification: {
              notificationType: 4,
              subscriptionId: 'gharkhata_family_pro_annual',
              purchaseToken: TEST_PURCHASE_TOKEN,
            },
          })
        ),
      });
      assert.equal(missingPkgRes.status, 400);
      assert.equal(((await missingPkgRes.json()) as { errorCode: string }).errorCode, 'RTDN_PACKAGE_MISSING');

      const mismatchRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify(
          makePubSubEnvelope('msg-mismatch-pkg', {
            packageName: 'com.other.app.package',
            subscriptionNotification: {
              notificationType: 4,
              subscriptionId: 'gharkhata_family_pro_annual',
              purchaseToken: TEST_PURCHASE_TOKEN,
            },
          })
        ),
      });
      assert.equal(mismatchRes.status, 400);
      assert.equal(((await mismatchRes.json()) as { errorCode: string }).errorCode, 'RTDN_PACKAGE_MISMATCH');

      assert.equal(playCalls.length, 0);
    },
  });
});

test('RTDN webhook accepts valid OIDC notification, updates entitlement from authoritative Play API, deduplicates replays, and handles test notifications safely', async () => {
  await withWebhookTestServer({
    run: async ({ baseUrl, store, playCalls }) => {
      assert.ok(store);
      const tokenHash = hashSha256(TEST_PURCHASE_TOKEN);
      await store.claimOrVerifyToken(tokenHash, TEST_OWNER_UID, 'gharkhata_family_pro_annual');

      const validJwt = signTestJwt({});
      const notificationBody = makePubSubEnvelope('msg-valid-001', {
        packageName: TEST_PACKAGE_NAME,
        subscriptionNotification: {
          notificationType: 2, // SUBSCRIPTION_RENEWED
          subscriptionId: 'gharkhata_family_pro_annual',
          purchaseToken: TEST_PURCHASE_TOKEN,
        },
      });

      // 1. Valid delivery updates entitlement strictly from Play Developer API
      const firstRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${validJwt}` },
        body: JSON.stringify(notificationBody),
      });
      assert.equal(firstRes.status, 200);
      const firstRaw = await firstRes.text();
      assert.equal(firstRaw.includes(TEST_PURCHASE_TOKEN), false, 'purchaseToken must never be echoed');
      assert.equal(firstRaw.includes(validJwt), false, 'JWT must never be echoed');
      const firstJson = JSON.parse(firstRaw) as Record<string, unknown>;
      assert.equal(firstJson.received, true);
      assert.equal(firstJson.duplicate, false);
      assert.equal(firstJson.authoritativeState, 'SUBSCRIPTION_STATE_ACTIVE');
      assert.equal(firstJson.mappedPlan, 'family_pro');
      assert.equal(firstJson.ownerUpdated, true);
      assert.equal(playCalls.length, 1);

      const saved = await store.getEntitlement(TEST_OWNER_UID);
      assert.ok(saved);
      assert.equal(saved.plan, 'family_pro');
      assert.equal(saved.verificationSource, 'google_play_rtdn');

      // 2. Duplicate replay returns duplicate: true and does NOT call Play API again
      const dupRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${validJwt}` },
        body: JSON.stringify(notificationBody),
      });
      assert.equal(dupRes.status, 200);
      const dupJson = (await dupRes.json()) as Record<string, unknown>;
      assert.equal(dupJson.received, true);
      assert.equal(dupJson.duplicate, true);
      assert.equal(playCalls.length, 1, 'Duplicate message must not re-query Play Developer API');

      // 3. Test notification is acknowledged safely with no Play API call or entitlement mutation
      const testNoteBody = makePubSubEnvelope('msg-test-note-1', {
        packageName: TEST_PACKAGE_NAME,
        testNotification: { version: '1.0' },
      });
      const testRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${validJwt}` },
        body: JSON.stringify(testNoteBody),
      });
      assert.equal(testRes.status, 200);
      const testJson = (await testRes.json()) as Record<string, unknown>;
      assert.equal(testJson.received, true);
      assert.equal(testJson.duplicate, false);
      assert.equal(testJson.testNotification, true);
      assert.equal(testJson.entitlementUpdated, false);
      assert.equal(playCalls.length, 1);

      // 4. Duplicate test notification is deduplicated
      const testDupRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${validJwt}` },
        body: JSON.stringify(testNoteBody),
      });
      assert.equal(testDupRes.status, 200);
      assert.equal(((await testDupRes.json()) as { duplicate: boolean }).duplicate, true);
    },
  });
});

test('RTDN webhook never grants entitlements from payload alone when Play API reports expired or credentials are absent', async () => {
  // Play API says EXPIRED despite notification claiming SUBSCRIPTION_PURCHASED (4)
  await withWebhookTestServer({
    fetchPlaySubscription: async () =>
      makeActivePlayResponse({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }),
    run: async ({ baseUrl, store }) => {
      assert.ok(store);
      await store.claimOrVerifyToken(hashSha256(TEST_PURCHASE_TOKEN), TEST_OWNER_UID, 'gharkhata_family_pro_annual');

      const res = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signTestJwt({})}` },
        body: JSON.stringify(
          makePubSubEnvelope('msg-authoritative-expired', {
            packageName: TEST_PACKAGE_NAME,
            subscriptionNotification: {
              notificationType: 4, // Claims purchased
              subscriptionId: 'gharkhata_family_pro_annual',
              purchaseToken: TEST_PURCHASE_TOKEN,
            },
          })
        ),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.authoritativeState, 'SUBSCRIPTION_STATE_EXPIRED');
      assert.equal(body.mappedPlan, 'expired');
      const saved = await store.getEntitlement(TEST_OWNER_UID);
      assert.equal(saved?.plan, 'expired');
    },
  });

  // Without Play Developer API credentials, no entitlement is granted or mutated
  await withWebhookTestServer({
    env: { playServiceAccountJson: '' },
    run: async ({ baseUrl, store, playCalls }) => {
      assert.ok(store);
      await store.claimOrVerifyToken(hashSha256(TEST_PURCHASE_TOKEN), TEST_OWNER_UID, 'gharkhata_family_pro_annual');

      const res = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signTestJwt({})}` },
        body: JSON.stringify(
          makePubSubEnvelope('msg-no-play-creds', {
            packageName: TEST_PACKAGE_NAME,
            subscriptionNotification: {
              notificationType: 4,
              subscriptionId: 'gharkhata_family_pro_annual',
              purchaseToken: TEST_PURCHASE_TOKEN,
            },
          })
        ),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.mappedPlan, null);
      assert.equal(body.ownerUpdated, false);
      assert.equal(playCalls.length, 0);
      assert.equal(await store.getEntitlement(TEST_OWNER_UID), null);
    },
  });
});

test('RTDN legacy static token fallback only works when explicitly opted in and OIDC is unset', async () => {
  await withWebhookTestServer({
    env: {
      oidcAudience: '',
      oidcServiceAccountEmail: '',
      legacyStaticToken: TEST_STATIC_TOKEN,
      allowLegacyStaticToken: true,
      playServiceAccountJson: '',
    },
    run: async ({ baseUrl }) => {
      const payload = makePubSubEnvelope('msg-legacy-note', {
        packageName: TEST_PACKAGE_NAME,
        testNotification: { version: '1.0' },
      });

      const badRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-rtdn-token': 'wrong-token' },
        body: JSON.stringify(payload),
      });
      assert.equal(badRes.status, 401);

      const okRes = await fetch(`${baseUrl}/api/billing/play-rtdn-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-rtdn-token': TEST_STATIC_TOKEN },
        body: JSON.stringify(payload),
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as { received: boolean; testNotification: boolean };
      assert.equal(okJson.received, true);
      assert.equal(okJson.testNotification, true);
    },
  });
});

test('Web payment webhook /api/billing/webhook is unconditionally disabled even when secrets and valid HMAC signatures are sent', async () => {
  const prevSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.PAYMENT_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
  try {
    await withWebhookTestServer({
      run: async ({ baseUrl, store }) => {
        const rawPayload = JSON.stringify({
          event: 'subscription.activated',
          subscriptionId: 'sub_fake_web_123',
        });
        const hmac = crypto
          .createHmac('sha256', TEST_WEBHOOK_SECRET)
          .update(rawPayload)
          .digest('hex');

        const res = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-webhook-signature': hmac,
            'x-razorpay-signature': hmac,
          },
          body: rawPayload,
        });

        assert.equal(res.status, 503);
        const text = await res.text();
        assert.equal(text.includes(TEST_WEBHOOK_SECRET), false);
        assert.equal(text.includes(hmac), false);
        const body = JSON.parse(text) as { received: boolean; disabled: boolean; errorCode: string };
        assert.equal(body.received, false);
        assert.equal(body.disabled, true);
        assert.equal(body.errorCode, 'WEB_CHECKOUT_DISABLED');
        assert.equal(await store?.getEntitlement(TEST_OWNER_UID), null);
      },
    });
  } finally {
    if (prevSecret === undefined) {
      delete process.env.PAYMENT_WEBHOOK_SECRET;
    } else {
      process.env.PAYMENT_WEBHOOK_SECRET = prevSecret;
    }
  }
});
