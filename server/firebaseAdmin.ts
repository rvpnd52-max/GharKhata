import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const PRODUCTION_FIREBASE_PROJECT_ID = 'gharkhata-production-f8d3b';
export const PRODUCTION_FIRESTORE_DATABASE_ID = '(default)';

export interface AdminServicesStatus {
  enabled: boolean;
  app: App | null;
  db: Firestore | null;
  auth: Auth | null;
  mode: 'firestore_admin' | 'disabled';
  reason: string;
}

export interface ResolvedBackendFirebaseEnv {
  isProdFirebaseBackend: boolean;
  firebaseProjectId: string;
  overrodeProdEnvInDev: boolean;
  warning: string | null;
}

/**
 * Resolves which Firebase project the Express backend should verify tokens and run Admin SDK against.
 *
 * Isolation rules:
 * - Production container (NODE_ENV === 'production'): strictly uses production project ID
 *   (`gharkhata-production-f8d3b`), refuses any Development project ID, and fails closed if missing.
 * - Development preview (NODE_ENV !== 'production'): keeps backend aligned with `firebase-applet-config.json`
 *   so frontend Google Sign-In tokens always match backend verification, even if production-only
 *   FIREBASE_ENV/FIREBASE_PROJECT_ID variables were accidentally set in the workspace environment.
 *   Set ALLOW_PROD_FIREBASE_IN_DEV=true only when intentionally testing production locally.
 */
export function resolveBackendFirebaseEnv(params: {
  nodeEnv?: string;
  firebaseEnv?: string;
  envProjectId?: string;
  devConfigProjectId?: string;
  allowProdInDev?: boolean;
}): ResolvedBackendFirebaseEnv {
  const isProdNode = (params.nodeEnv || '').trim().toLowerCase() === 'production';
  const rawFirebaseEnv = (params.firebaseEnv || '').trim().toLowerCase();
  const envProjectId = (params.envProjectId || '').trim();
  const devConfigProjectId = (params.devConfigProjectId || '').trim();

  if (isProdNode) {
    if (envProjectId && devConfigProjectId && envProjectId === devConfigProjectId) {
      return {
        isProdFirebaseBackend: true,
        firebaseProjectId: '',
        overrodeProdEnvInDev: false,
        warning: 'Refusing to use development Firebase projectId in production mode.',
      };
    }
    if (envProjectId && envProjectId !== PRODUCTION_FIREBASE_PROJECT_ID) {
      return {
        isProdFirebaseBackend: true,
        firebaseProjectId: '',
        overrodeProdEnvInDev: false,
        warning: `Unexpected production FIREBASE_PROJECT_ID. Expected "${PRODUCTION_FIREBASE_PROJECT_ID}". Protected routes paused.`,
      };
    }
    return {
      isProdFirebaseBackend: true,
      firebaseProjectId: envProjectId,
      overrodeProdEnvInDev: false,
      warning: envProjectId ? null : 'Missing FIREBASE_PROJECT_ID in production mode. Protected routes paused.',
    };
  }

  // Non-production (Development preview)
  if (params.allowProdInDev && rawFirebaseEnv === 'production') {
    return {
      isProdFirebaseBackend: true,
      firebaseProjectId: envProjectId === PRODUCTION_FIREBASE_PROJECT_ID ? envProjectId : '',
      overrodeProdEnvInDev: false,
      warning:
        envProjectId === PRODUCTION_FIREBASE_PROJECT_ID
          ? null
          : `ALLOW_PROD_FIREBASE_IN_DEV=true requires FIREBASE_PROJECT_ID="${PRODUCTION_FIREBASE_PROJECT_ID}".`,
    };
  }

  const hadProdEnvInDev =
    rawFirebaseEnv === 'production' ||
    (Boolean(envProjectId) && envProjectId === PRODUCTION_FIREBASE_PROJECT_ID);

  if (devConfigProjectId) {
    return {
      isProdFirebaseBackend: false,
      firebaseProjectId: devConfigProjectId,
      overrodeProdEnvInDev: hadProdEnvInDev,
      warning: hadProdEnvInDev
        ? 'Ignoring production FIREBASE_ENV/FIREBASE_PROJECT_ID in NODE_ENV=development preview so backend matches Development Firebase frontend. Configure production values exclusively in Cloud Run.'
        : null,
    };
  }

  return {
    isProdFirebaseBackend: rawFirebaseEnv === 'production',
    firebaseProjectId: envProjectId,
    overrodeProdEnvInDev: false,
    warning: null,
  };
}

let cachedStatus: AdminServicesStatus | null = null;

/**
 * Initializes the Firebase Admin SDK strictly for the user-owned production project
 * using Application Default Credentials (Cloud Run runtime service account).
 *
 * Security guarantees:
 * - Never reads, embeds, or requires service account JSON key files.
 * - Never initializes against the AI Studio Development Starter Tier project.
 * - Connects strictly to the production `(default)` Firestore database.
 */
export function getFirebaseAdminServices(options: {
  projectId: string;
  isProductionEnv: boolean;
  databaseId?: string;
}): AdminServicesStatus {
  if (cachedStatus) return cachedStatus;

  const { projectId, isProductionEnv, databaseId = PRODUCTION_FIRESTORE_DATABASE_ID } = options;

  if (!isProductionEnv) {
    cachedStatus = {
      enabled: false,
      app: null,
      db: null,
      auth: null,
      mode: 'disabled',
      reason: 'Development environment uses client SDK + ephemeral preview billing guard (no Admin IAM required).',
    };
    return cachedStatus;
  }

  if (!projectId || projectId !== PRODUCTION_FIREBASE_PROJECT_ID) {
    cachedStatus = {
      enabled: false,
      app: null,
      db: null,
      auth: null,
      mode: 'disabled',
      reason: `Production Admin SDK requires FIREBASE_PROJECT_ID="${PRODUCTION_FIREBASE_PROJECT_ID}".`,
    };
    return cachedStatus;
  }

  try {
    // Initialize singleton using Cloud Run runtime service account (Application Default Credentials)
    const app = getApps().length ? getApp() : initializeApp({ projectId });
    const db =
      !databaseId || databaseId === '(default)'
        ? getFirestore(app)
        : getFirestore(app, databaseId);
    const auth = getAuth(app);

    cachedStatus = {
      enabled: true,
      app,
      db,
      auth,
      mode: 'firestore_admin',
      reason: 'Initialized with Application Default Credentials for production project.',
    };
    return cachedStatus;
  } catch (err) {
    cachedStatus = {
      enabled: false,
      app: null,
      db: null,
      auth: null,
      mode: 'disabled',
      reason: `Firebase Admin initialization deferred: ${err instanceof Error ? err.message : 'unavailable'}.`,
    };
    return cachedStatus;
  }
}

export function resetFirebaseAdminCacheForTests(): void {
  cachedStatus = null;
}
