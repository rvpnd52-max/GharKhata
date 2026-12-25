import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  type Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import devFirebaseConfig from 'virtual:firebase-dev-config';
import {
  assertFirebaseProjectMatch,
  resolveFirebaseRuntimeConfig,
} from './utils/firebaseConfig';

const resolvedFirebase = resolveFirebaseRuntimeConfig(import.meta.env, devFirebaseConfig);

const app = initializeApp(resolvedFirebase.config);

let firestoreInstance: Firestore;
let persistenceActive = false;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    resolvedFirebase.databaseId
  );
  persistenceActive = true;
} catch {
  // Fallback when IndexedDB is unavailable (restricted/private browser modes) or already initialized.
  firestoreInstance = getFirestore(app, resolvedFirebase.databaseId);
}

export const db = firestoreInstance;
export const offlinePersistenceEnabled = persistenceActive;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

/**
 * Resolves immediately when offline with IndexedDB persistence enabled because
 * Firestore queues mutations locally and fires local listeners right away.
 * When online, awaits the full server acknowledgement so errors surface normally.
 */
export async function awaitOfflineSafe(writePromise: Promise<void>): Promise<void> {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offlinePersistenceEnabled && isOffline) {
    writePromise.catch((err) => {
      console.error('Queued offline Firestore write failed on sync:', err);
    });
    return;
  }
  await writePromise;
}

// Ensure Firebase Auth and Firestore always initialize against the exact same project.
assertFirebaseProjectMatch(
  auth.app.options.projectId,
  db.app.options.projectId,
  resolvedFirebase.projectId
);

export const firebaseEnvironment = resolvedFirebase.environment;
export const firebaseProjectId = resolvedFirebase.projectId;
export const firebaseDatabaseId = resolvedFirebase.databaseId;

export async function getAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    await auth.authStateReady();
  } catch {
    // Proceed with currentUser if readiness check throws
  }
  const user = auth.currentUser;
  if (user) {
    try {
      const token = await user.getIdToken(forceRefresh);
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Leave Authorization header absent; server will reject protected endpoints with 401
    }
  }
  return headers;
}

/**
 * Fetches a protected backend endpoint with a Firebase ID token.
 * If the server responds with 401 and a user is signed in, force-refreshes the ID token
 * and retries once so expired or stale cached browser tokens recover automatically.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const mergeHeaders = (authHeaders: Record<string, string>): Headers => {
    const merged = new Headers(init.headers);
    if (!merged.has('Content-Type') && authHeaders['Content-Type']) {
      merged.set('Content-Type', authHeaders['Content-Type']);
    }
    if (authHeaders.Authorization) {
      merged.set('Authorization', authHeaders.Authorization);
    }
    return merged;
  };

  const initialHeaders = await getAuthHeaders(false);
  const resp = await fetch(input, { ...init, headers: mergeHeaders(initialHeaders) });
  if (resp.status !== 401 || !auth.currentUser) {
    return resp;
  }

  const refreshedHeaders = await getAuthHeaders(true);
  if (!refreshedHeaders.Authorization || refreshedHeaders.Authorization === initialHeaders.Authorization) {
    return resp;
  }
  return fetch(input, { ...init, headers: mergeHeaders(refreshedHeaders) });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    isSignedIn: boolean;
    emailVerified: boolean;
    isAnonymous: boolean;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth.currentUser;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const safeMessage = rawMessage.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    '[redacted-email]'
  );
  const errInfo: FirestoreErrorInfo = {
    error: safeMessage,
    authInfo: {
      isSignedIn: Boolean(currentUser),
      emailVerified: Boolean(currentUser?.emailVerified),
      isAnonymous: Boolean(currentUser?.isAnonymous),
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  const out = new Error(safeMessage) as Error & { code?: string };
  if (typeof (error as { code?: unknown })?.code === 'string') {
    out.code = (error as { code: string }).code;
  }
  throw out;
}

export async function testConnection(): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
