export type FirebaseEnvironment = 'development' | 'production';

export const PRODUCTION_FIREBASE_PROJECT_ID = 'gharkhata-production-f8d3b';
export const PRODUCTION_FIRESTORE_DATABASE_ID = '(default)';
export const PRODUCTION_FIRESTORE_REGION = 'asia-south1';

export const REQUIRED_PROD_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export interface FirebaseClientEnv {
  VITE_FIREBASE_ENV?: string;
  VITE_FIREBASE_API_KEY?: string;
  VITE_FIREBASE_AUTH_DOMAIN?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_STORAGE_BUCKET?: string;
  VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  VITE_FIREBASE_APP_ID?: string;
  VITE_FIREBASE_MEASUREMENT_ID?: string;
  VITE_FIREBASE_DATABASE_ID?: string;
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
}

export interface DevFirebaseConfigInput extends FirebaseWebConfig {
  firestoreDatabaseId?: string;
}

export interface ResolvedFirebaseRuntimeConfig {
  environment: FirebaseEnvironment;
  config: FirebaseWebConfig;
  databaseId: string;
  projectId: string;
}

function cleanValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function isPlaceholderConfigValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^(REPLACE_WITH_|MY_|YOUR_|TODO|CHANGEME)/i.test(trimmed)) return true;
  if (/^<[^>]+>$/.test(trimmed)) return true;
  return false;
}

/**
 * Resolves the Firebase Web SDK configuration strictly by environment.
 * - development (default when VITE_FIREBASE_ENV is unset): uses devFallbackConfig unchanged.
 * - production (VITE_FIREBASE_ENV=production): requires all VITE_FIREBASE_* values,
 *   never falls back to devFallbackConfig, enforces projectId === gharkhata-production-f8d3b,
 *   and enforces Firestore databaseId === (default).
 */
export function resolveFirebaseRuntimeConfig(
  env: FirebaseClientEnv,
  devFallbackConfig: DevFirebaseConfigInput | null
): ResolvedFirebaseRuntimeConfig {
  const rawMode = cleanValue(env.VITE_FIREBASE_ENV).toLowerCase();
  const environment: FirebaseEnvironment =
    rawMode === '' || rawMode === 'development'
      ? 'development'
      : rawMode === 'production'
      ? 'production'
      : (() => {
          throw new Error(
            `[Firebase Config] Invalid VITE_FIREBASE_ENV value "${rawMode}". Expected "development" or "production".`
          );
        })();

  if (environment === 'development') {
    if (!devFallbackConfig || !cleanValue(devFallbackConfig.projectId) || !cleanValue(devFallbackConfig.apiKey)) {
      throw new Error(
        '[Firebase Config] Development Firebase configuration (firebase-applet-config.json) is missing or incomplete.'
      );
    }
    const databaseId = cleanValue(devFallbackConfig.firestoreDatabaseId) || '(default)';
    const config: FirebaseWebConfig = {
      apiKey: devFallbackConfig.apiKey,
      authDomain: devFallbackConfig.authDomain,
      projectId: devFallbackConfig.projectId,
      storageBucket: devFallbackConfig.storageBucket,
      messagingSenderId: devFallbackConfig.messagingSenderId,
      appId: devFallbackConfig.appId,
      ...(cleanValue(devFallbackConfig.measurementId) ? { measurementId: devFallbackConfig.measurementId } : {}),
    };
    return {
      environment: 'development',
      config,
      databaseId,
      projectId: config.projectId,
    };
  }

  // Strict production mode — NEVER falls back to development config.
  const missingKeys: string[] = [];
  for (const key of REQUIRED_PROD_FIREBASE_ENV_KEYS) {
    const val = cleanValue(env[key]);
    if (!val || isPlaceholderConfigValue(val)) {
      missingKeys.push(key);
    }
  }

  if (missingKeys.length > 0) {
    throw new Error(
      `[Firebase Config] Production mode requires valid Firebase Web SDK environment variables. Missing or placeholder values for: ${missingKeys.join(', ')}.`
    );
  }

  const projectId = cleanValue(env.VITE_FIREBASE_PROJECT_ID);
  const authDomain = cleanValue(env.VITE_FIREBASE_AUTH_DOMAIN);
  const storageBucket = cleanValue(env.VITE_FIREBASE_STORAGE_BUCKET);
  const apiKey = cleanValue(env.VITE_FIREBASE_API_KEY);
  const messagingSenderId = cleanValue(env.VITE_FIREBASE_MESSAGING_SENDER_ID);
  const appId = cleanValue(env.VITE_FIREBASE_APP_ID);
  const measurementId = cleanValue(env.VITE_FIREBASE_MEASUREMENT_ID);
  const databaseId = cleanValue(env.VITE_FIREBASE_DATABASE_ID) || PRODUCTION_FIRESTORE_DATABASE_ID;

  if (projectId !== PRODUCTION_FIREBASE_PROJECT_ID) {
    throw new Error(
      `[Firebase Config] Production build must target "${PRODUCTION_FIREBASE_PROJECT_ID}". Got "${projectId}".`
    );
  }

  if (devFallbackConfig && projectId === cleanValue(devFallbackConfig.projectId)) {
    throw new Error('[Firebase Config] Refusing to start production mode with the development Firebase project.');
  }

  if (databaseId !== PRODUCTION_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `[Firebase Config] Production Firestore must use "${PRODUCTION_FIRESTORE_DATABASE_ID}". Got "${databaseId}".`
    );
  }

  if (
    devFallbackConfig &&
    (authDomain === cleanValue(devFallbackConfig.authDomain) ||
      storageBucket === cleanValue(devFallbackConfig.storageBucket) ||
      apiKey === cleanValue(devFallbackConfig.apiKey) ||
      appId === cleanValue(devFallbackConfig.appId))
  ) {
    throw new Error(
      '[Firebase Config] Production Firebase Web SDK values cannot reuse development project settings.'
    );
  }

  const config: FirebaseWebConfig = {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
    ...(measurementId && !isPlaceholderConfigValue(measurementId) ? { measurementId } : {}),
  };

  return {
    environment: 'production',
    config,
    databaseId,
    projectId,
  };
}

/**
 * Defense-in-depth assertion verifying Firebase Auth and Firestore share the exact same project.
 */
export function assertFirebaseProjectMatch(
  authProjectId: string | undefined,
  firestoreProjectId: string | undefined,
  expectedProjectId: string
): void {
  if (!authProjectId || !firestoreProjectId) {
    throw new Error('[Firebase Config] Firebase Auth or Firestore initialized without a projectId.');
  }
  if (authProjectId !== expectedProjectId || firestoreProjectId !== expectedProjectId) {
    throw new Error(
      `[Firebase Config] Firebase project mismatch detected between Auth (${authProjectId}), Firestore (${firestoreProjectId}), and expected project (${expectedProjectId}).`
    );
  }
}
