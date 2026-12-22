import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertFirebaseProjectMatch,
  isPlaceholderConfigValue,
  PRODUCTION_FIREBASE_PROJECT_ID,
  PRODUCTION_FIRESTORE_DATABASE_ID,
  resolveFirebaseRuntimeConfig,
} from '../src/utils/firebaseConfig.ts';

const MOCK_DEV_CONFIG = {
  apiKey: 'dev-placeholder-key',
  authDomain: 'dev-example.firebaseapp.com',
  projectId: 'dev-example-project',
  storageBucket: 'dev-example.firebasestorage.app',
  messagingSenderId: '111111111111',
  appId: '1:111111111111:web:devplaceholder',
  firestoreDatabaseId: 'dev-named-db',
};

const MOCK_PROD_ENV = {
  VITE_FIREBASE_ENV: 'production',
  VITE_FIREBASE_API_KEY: 'prod-test-key',
  VITE_FIREBASE_AUTH_DOMAIN: `${PRODUCTION_FIREBASE_PROJECT_ID}.firebaseapp.com`,
  VITE_FIREBASE_PROJECT_ID: PRODUCTION_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_STORAGE_BUCKET: `${PRODUCTION_FIREBASE_PROJECT_ID}.firebasestorage.app`,
  VITE_FIREBASE_MESSAGING_SENDER_ID: '222222222222',
  VITE_FIREBASE_APP_ID: '1:222222222222:web:prodplaceholder',
};

test('development mode uses devFallbackConfig and preserves named Firestore databaseId', () => {
  const result = resolveFirebaseRuntimeConfig({}, MOCK_DEV_CONFIG);
  assert.equal(result.environment, 'development');
  assert.equal(result.projectId, MOCK_DEV_CONFIG.projectId);
  assert.equal(result.databaseId, MOCK_DEV_CONFIG.firestoreDatabaseId);
  assert.equal(result.config.apiKey, MOCK_DEV_CONFIG.apiKey);
});

test('production mode uses dedicated project ID and defaults Firestore databaseId to (default)', () => {
  const result = resolveFirebaseRuntimeConfig(MOCK_PROD_ENV, null);
  assert.equal(result.environment, 'production');
  assert.equal(result.projectId, PRODUCTION_FIREBASE_PROJECT_ID);
  assert.equal(result.databaseId, PRODUCTION_FIRESTORE_DATABASE_ID);
  assert.equal(result.config.projectId, PRODUCTION_FIREBASE_PROJECT_ID);
  assert.equal(result.config.measurementId, undefined);
});

test('production mode includes optional measurementId when provided', () => {
  const result = resolveFirebaseRuntimeConfig(
    { ...MOCK_PROD_ENV, VITE_FIREBASE_MEASUREMENT_ID: 'G-TEST123456' },
    null
  );
  assert.equal(result.config.measurementId, 'G-TEST123456');
});

test('production mode fails clearly when required VITE_FIREBASE_* env vars are missing or placeholders', () => {
  assert.throws(
    () =>
      resolveFirebaseRuntimeConfig(
        {
          VITE_FIREBASE_ENV: 'production',
          VITE_FIREBASE_PROJECT_ID: PRODUCTION_FIREBASE_PROJECT_ID,
          VITE_FIREBASE_API_KEY: 'REPLACE_WITH_API_KEY',
        },
        MOCK_DEV_CONFIG
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /VITE_FIREBASE_API_KEY/);
      assert.match(err.message, /VITE_FIREBASE_AUTH_DOMAIN/);
      assert.match(err.message, /VITE_FIREBASE_STORAGE_BUCKET/);
      assert.match(err.message, /VITE_FIREBASE_MESSAGING_SENDER_ID/);
      assert.match(err.message, /VITE_FIREBASE_APP_ID/);
      return true;
    }
  );
});

test('production mode rejects wrong projectId, dev databaseId, and reused dev SDK fields', () => {
  assert.throws(
    () =>
      resolveFirebaseRuntimeConfig(
        { ...MOCK_PROD_ENV, VITE_FIREBASE_PROJECT_ID: MOCK_DEV_CONFIG.projectId },
        MOCK_DEV_CONFIG
      ),
    /gharkhata-production-f8d3b/
  );

  assert.throws(
    () =>
      resolveFirebaseRuntimeConfig(
        { ...MOCK_PROD_ENV, VITE_FIREBASE_DATABASE_ID: MOCK_DEV_CONFIG.firestoreDatabaseId },
        MOCK_DEV_CONFIG
      ),
    /\(default\)/
  );

  assert.throws(
    () =>
      resolveFirebaseRuntimeConfig(
        { ...MOCK_PROD_ENV, VITE_FIREBASE_API_KEY: MOCK_DEV_CONFIG.apiKey },
        MOCK_DEV_CONFIG
      ),
    /cannot reuse development/
  );
});

test('invalid VITE_FIREBASE_ENV throws a clear startup error', () => {
  assert.throws(
    () => resolveFirebaseRuntimeConfig({ VITE_FIREBASE_ENV: 'staging' }, MOCK_DEV_CONFIG),
    /Invalid VITE_FIREBASE_ENV/
  );
});

test('isPlaceholderConfigValue detects empty and placeholder tokens', () => {
  assert.equal(isPlaceholderConfigValue(''), true);
  assert.equal(isPlaceholderConfigValue('REPLACE_WITH_KEY'), true);
  assert.equal(isPlaceholderConfigValue('YOUR_APP_ID'), true);
  assert.equal(isPlaceholderConfigValue('<APP_ID>'), true);
  assert.equal(isPlaceholderConfigValue('valid-value-123'), false);
});

test('assertFirebaseProjectMatch ensures Auth and Firestore share the exact same project', () => {
  assert.doesNotThrow(() =>
    assertFirebaseProjectMatch(
      PRODUCTION_FIREBASE_PROJECT_ID,
      PRODUCTION_FIREBASE_PROJECT_ID,
      PRODUCTION_FIREBASE_PROJECT_ID
    )
  );
  assert.throws(
    () =>
      assertFirebaseProjectMatch(
        PRODUCTION_FIREBASE_PROJECT_ID,
        MOCK_DEV_CONFIG.projectId,
        PRODUCTION_FIREBASE_PROJECT_ID
      ),
    /mismatch/
  );
});
