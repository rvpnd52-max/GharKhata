import { reauthenticateWithPopup, type User } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { apiUrl } from '../utils/api';

export const ACCOUNT_DELETE_CONFIRM_PHRASE = 'DELETE_MY_ACCOUNT';
export const MAX_REAUTH_WINDOW_MS = 10 * 60 * 1000;

export interface AccountDeletionReadiness {
  featureFlagEnabled: boolean;
  backendEnvironment: 'development' | 'production' | 'unknown';
  backendReady: boolean;
  canDeleteLive: boolean;
  reason: string;
}

export interface AccountDeletionResponse {
  ok: boolean;
  deleted: boolean;
  httpStatus: number;
  errorCode?: string;
  error?: string;
  deletedHouseholds?: number;
  leftHouseholds?: number;
  deletedPrivateEntries?: number;
}

export function isAccountDeletionFlagEnabled(): boolean {
  return import.meta.env.VITE_ACCOUNT_DELETION_ENABLED === 'true';
}

export async function fetchAccountDeletionReadiness(): Promise<AccountDeletionReadiness> {
  const featureFlagEnabled = isAccountDeletionFlagEnabled();
  try {
    const res = await fetch(apiUrl('/api/health'));
    if (!res.ok) {
      return {
        featureFlagEnabled,
        backendEnvironment: 'unknown',
        backendReady: false,
        canDeleteLive: false,
        reason: 'Could not reach the backend health check. Account deletion remains safely paused.',
      };
    }
    const data = (await res.json()) as {
      environment?: string;
      accountDeletionReady?: boolean;
    };
    const backendEnvironment =
      data.environment === 'production'
        ? 'production'
        : data.environment === 'development'
        ? 'development'
        : 'unknown';
    const backendReady = data.accountDeletionReady === true;

    if (!featureFlagEnabled) {
      return {
        featureFlagEnabled: false,
        backendEnvironment,
        backendReady,
        canDeleteLive: false,
        reason:
          'Self-service deletion is staged and intentionally disabled until the production backend is deployed and verified.',
      };
    }
    if (backendEnvironment !== 'production' || !backendReady) {
      return {
        featureFlagEnabled: true,
        backendEnvironment,
        backendReady,
        canDeleteLive: false,
        reason:
          'Live account deletion is only active on the production Cloud Run backend with Firebase Admin ADC.',
      };
    }
    return {
      featureFlagEnabled: true,
      backendEnvironment: 'production',
      backendReady: true,
      canDeleteLive: true,
      reason: 'Ready for verified permanent account deletion.',
    };
  } catch {
    return {
      featureFlagEnabled,
      backendEnvironment: 'unknown',
      backendReady: false,
      canDeleteLive: false,
      reason: 'Backend unavailable. Account deletion remains safely disabled.',
    };
  }
}

export async function reauthenticateForDeletion(user: User): Promise<number> {
  await reauthenticateWithPopup(user, googleProvider);
  // Force a fresh ID token carrying an updated auth_time claim
  await user.getIdToken(true);
  return Date.now();
}

export async function submitAccountDeletion(params: {
  confirmPhrase: string;
}): Promise<AccountDeletionResponse> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      deleted: false,
      httpStatus: 401,
      errorCode: 'NOT_SIGNED_IN',
      error: 'Please sign in with Google before requesting account deletion.',
    };
  }
  if (params.confirmPhrase !== ACCOUNT_DELETE_CONFIRM_PHRASE) {
    return {
      ok: false,
      deleted: false,
      httpStatus: 400,
      errorCode: 'CONFIRMATION_REQUIRED',
      error: `Please type "${ACCOUNT_DELETE_CONFIRM_PHRASE}" exactly to confirm.`,
    };
  }

  let token = '';
  try {
    token = await user.getIdToken(true);
  } catch {
    return {
      ok: false,
      deleted: false,
      httpStatus: 401,
      errorCode: 'TOKEN_ERROR',
      error: 'Could not refresh your sign-in session. Please re-authenticate and try again.',
    };
  }

  try {
    const res = await fetch(apiUrl('/api/account/delete'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ confirm: params.confirmPhrase }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      deleted?: boolean;
      errorCode?: string;
      error?: string;
      deletedHouseholds?: number;
      leftHouseholds?: number;
      deletedPrivateEntries?: number;
    };
    if (!res.ok || payload.deleted !== true) {
      return {
        ok: false,
        deleted: false,
        httpStatus: res.status,
        errorCode: payload.errorCode,
        error:
          payload.error ||
          'Account deletion could not be completed. No destructive changes were confirmed.',
      };
    }
    return {
      ok: true,
      deleted: true,
      httpStatus: res.status,
      deletedHouseholds: payload.deletedHouseholds,
      leftHouseholds: payload.leftHouseholds,
      deletedPrivateEntries: payload.deletedPrivateEntries,
    };
  } catch {
    return {
      ok: false,
      deleted: false,
      httpStatus: 0,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error while contacting the account deletion service. Please try again.',
    };
  }
}
