import type { NextFunction, Request, Response } from 'express';

export interface AuthedRequest extends Request {
  authUid?: string;
  authEmail?: string;
  authEmailVerified?: boolean;
  authTimeSec?: number;
  authIdToken?: string;
}

export interface DecodedAdminToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  auth_time?: number;
}

export interface AdminAuthVerifier {
  verifyIdToken(idToken: string): Promise<DecodedAdminToken>;
}

export interface VerifiedDevToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
  authTimeSec?: number;
}

export interface RequireFirebaseAuthDeps {
  getIsProdFirebaseBackend: () => boolean;
  getFirebaseProjectId: () => string;
  getAdminAuth: () => AdminAuthVerifier | null;
  isAdminEnabled: () => boolean;
  verifyDevIdToken: (token: string, projectId: string) => Promise<VerifiedDevToken>;
  logWarn?: (message: string) => void;
}

/**
 * Extracts only a safe Firebase Auth error code (e.g., "auth/id-token-expired")
 * so logs never leak tokens, Authorization headers, emails, UIDs, or raw error text.
 */
export function extractSafeAuthErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && /^auth\/[a-z0-9-]+$/i.test(code)) {
      return code;
    }
  }
  return 'auth/verification-failed';
}

/**
 * Creates the Express authentication middleware with strict Production/Development separation:
 * - Production (`isProdFirebaseBackend === true`): verifies ID tokens via Firebase Admin SDK
 *   `adminAuth.verifyIdToken(token)`. Fails closed with HTTP 503 if Admin SDK or Auth is unavailable.
 * - Development (`isProdFirebaseBackend === false`): preserves custom `verifyFirebaseIdToken()`.
 */
export function createRequireFirebaseAuth(deps: RequireFirebaseAuthDeps) {
  const logWarn = deps.logWarn ?? ((msg: string) => console.warn(msg));

  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    const projectId = deps.getFirebaseProjectId();
    if (!projectId) {
      res.status(503).json({
        error: 'Backend Firebase configuration is missing. Protected endpoints are safely paused.',
      });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Sign in required. Missing Authorization Bearer token.' });
      return;
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Sign in required. Missing Authorization Bearer token.' });
      return;
    }

    if (deps.getIsProdFirebaseBackend()) {
      const adminAuth = deps.getAdminAuth();
      if (!deps.isAdminEnabled() || !adminAuth) {
        logWarn('[Auth] Firebase Admin Auth unavailable in production; failing closed with 503.');
        res.status(503).json({
          error: 'Authentication service is temporarily unavailable. Please try again later.',
        });
        return;
      }

      try {
        const decoded = await adminAuth.verifyIdToken(token);
        if (!decoded || typeof decoded.uid !== 'string' || !decoded.uid.trim()) {
          logWarn('[Auth] Token verification failed (auth/invalid-uid).');
          res.status(401).json({ error: 'Invalid or expired sign-in token. Please sign in again.' });
          return;
        }
        req.authUid = decoded.uid;
        req.authEmail = typeof decoded.email === 'string' ? decoded.email : undefined;
        req.authEmailVerified = decoded.email_verified === true;
        req.authTimeSec =
          typeof decoded.auth_time === 'number' && Number.isFinite(decoded.auth_time)
            ? decoded.auth_time
            : undefined;
        req.authIdToken = token;
        next();
      } catch (err) {
        const safeCode = extractSafeAuthErrorCode(err);
        logWarn(`[Auth] Token verification failed (${safeCode}).`);
        res.status(401).json({ error: 'Invalid or expired sign-in token. Please sign in again.' });
      }
      return;
    }

    // Development environment preserves custom verifyFirebaseIdToken()
    try {
      const verified = await deps.verifyDevIdToken(token, projectId);
      req.authUid = verified.uid;
      req.authEmail = verified.email;
      req.authEmailVerified = verified.emailVerified;
      req.authTimeSec = verified.authTimeSec;
      req.authIdToken = token;
      next();
    } catch (err) {
      const safeCode = extractSafeAuthErrorCode(err);
      logWarn(`[Auth] Dev token verification failed (${safeCode}).`);
      res.status(401).json({ error: 'Invalid or expired sign-in token. Please sign in again.' });
    }
  };
}
