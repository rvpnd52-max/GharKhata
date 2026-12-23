import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  buildEntitlementRecord,
  evaluatePlaySubscription,
  hashSha256,
  isValidAndroidPackageName,
  PLAY_RTDN_LIFECYCLE_MAP,
  type PlaySubscriptionV2Response,
  timingSafeStringEqual,
} from './billingSecurity.ts';
import type { AsyncBillingStore } from './firestoreBillingStore.ts';

const GOOGLE_OIDC_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export interface GoogleJwkKey extends crypto.JsonWebKey {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
}

export interface GoogleJwksResponse {
  keys?: GoogleJwkKey[];
}

export interface VerifiedPubSubOidcClaims {
  email: string;
  emailVerified: boolean;
  issuer: string;
  audience: string;
  subject: string;
  exp: number;
  iat: number;
}

export interface PlayRtdnEnvConfig {
  isProduction: boolean;
  oidcAudience?: string;
  oidcServiceAccountEmail?: string;
  legacyStaticToken?: string;
  allowLegacyStaticToken?: boolean;
  expectedPackageName?: string;
  playServiceAccountJson?: string;
}

export type RtdnAuthResolution =
  | { mode: 'oidc'; audience: string; serviceAccountEmail: string }
  | { mode: 'legacy_static_token'; staticToken: string }
  | { mode: 'misconfigured'; errorCode: string; message: string };

export interface RtdnAuthResult {
  ok: true;
  method: 'oidc' | 'legacy_static_token';
  email?: string;
}

export interface RtdnAuthFailure {
  ok: false;
  httpStatus: 401 | 503;
  errorCode: string;
  error: string;
}

export interface PlayRtdnHandlerDeps {
  getEnv: () => PlayRtdnEnvConfig;
  getStore: () => AsyncBillingStore | null;
  fetchGoogleJwks?: () => Promise<GoogleJwksResponse>;
  fetchPlaySubscription?: (
    packageName: string,
    purchaseToken: string,
    serviceAccountJson: string
  ) => Promise<PlaySubscriptionV2Response>;
  nowSec?: () => number;
  nowMs?: () => number;
  logWarn?: (msg: string) => void;
  logError?: (msg: string) => void;
}

let cachedJwksKeys: GoogleJwkKey[] = [];
let cachedJwksExpiresAtMs = 0;

export function resetGoogleOidcCertCacheForTests(): void {
  cachedJwksKeys = [];
  cachedJwksExpiresAtMs = 0;
}

async function fetchGoogleOidcJwksDefault(): Promise<GoogleJwksResponse> {
  const now = Date.now();
  if (cachedJwksKeys.length > 0 && now < cachedJwksExpiresAtMs) {
    return { keys: cachedJwksKeys };
  }
  const resp = await fetch(GOOGLE_OIDC_CERTS_URL);
  if (!resp.ok) {
    throw new Error('GOOGLE_OIDC_CERTS_FETCH_FAILED');
  }
  const data = (await resp.json()) as GoogleJwksResponse;
  const keys = Array.isArray(data.keys) ? data.keys : [];
  if (keys.length === 0) {
    throw new Error('GOOGLE_OIDC_CERTS_EMPTY');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedJwksKeys = keys;
  cachedJwksExpiresAtMs = now + ttlSec * 1000;
  return { keys };
}

function base64UrlToBuffer(str: string): Buffer {
  if (!str || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error('INVALID_BASE64URL');
  }
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : '';
  return Buffer.from(normalized + pad, 'base64');
}

function parseJsonObject(buf: Buffer): Record<string, unknown> {
  const parsed: unknown = JSON.parse(buf.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_OBJECT');
  }
  return parsed as Record<string, unknown>;
}

/**
 * Resolves the RTDN push authentication mode strictly and fails closed whenever
 * required configuration is missing or incomplete.
 *
 * - If both GOOGLE_PLAY_RTDN_OIDC_AUDIENCE and GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL
 *   are set, Google-signed OIDC JWT verification is enforced exclusively.
 * - If only one OIDC variable is set, fails closed (503).
 * - Legacy static token fallback is disabled by default and requires explicit
 *   GOOGLE_PLAY_RTDN_ALLOW_LEGACY_TOKEN=true plus a non-empty GOOGLE_PLAY_RTDN_TOKEN.
 */
export function resolveRtdnAuthConfig(env: PlayRtdnEnvConfig): RtdnAuthResolution {
  const audience = (env.oidcAudience || '').trim();
  const serviceAccountEmail = (env.oidcServiceAccountEmail || '').trim().toLowerCase();

  if (audience && serviceAccountEmail) {
    return { mode: 'oidc', audience, serviceAccountEmail };
  }

  if (audience || serviceAccountEmail) {
    return {
      mode: 'misconfigured',
      errorCode: 'RTDN_OIDC_CONFIG_INCOMPLETE',
      message: 'Google Play RTDN OIDC authentication configuration is incomplete.',
    };
  }

  const staticToken = (env.legacyStaticToken || '').trim();
  if (env.allowLegacyStaticToken === true && staticToken.length > 0) {
    return { mode: 'legacy_static_token', staticToken };
  }

  return {
    mode: 'misconfigured',
    errorCode: 'RTDN_AUTH_NOT_CONFIGURED',
    message: 'Google Play RTDN push authentication is not configured.',
  };
}

/**
 * Verifies a Google-signed Pub/Sub push OIDC JWT (RS256) strictly:
 * signature (via Google OAuth2 JWKS), issuer, expiry, issued-at/nbf,
 * audience, authorized service-account email, and email_verified === true.
 */
export async function verifyGooglePubSubOidcToken(params: {
  token: string;
  expectedAudience: string;
  expectedServiceAccountEmail: string;
  fetchGoogleJwks?: () => Promise<GoogleJwksResponse>;
  nowSec?: number;
}): Promise<VerifiedPubSubOidcClaims> {
  const {
    token,
    expectedAudience,
    expectedServiceAccountEmail,
    fetchGoogleJwks = fetchGoogleOidcJwksDefault,
    nowSec = Math.floor(Date.now() / 1000),
  } = params;

  const trimmedToken = token.trim();
  if (!trimmedToken || trimmedToken.length > 8192) {
    throw new Error('OIDC_TOKEN_MALFORMED');
  }

  const parts = trimmedToken.split('.');
  if (parts.length !== 3) {
    throw new Error('OIDC_TOKEN_MALFORMED');
  }
  const [headerB64, payloadB64, sigB64] = parts;

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  let signature: Buffer;
  try {
    header = parseJsonObject(base64UrlToBuffer(headerB64));
    payload = parseJsonObject(base64UrlToBuffer(payloadB64));
    signature = base64UrlToBuffer(sigB64);
  } catch {
    throw new Error('OIDC_TOKEN_MALFORMED');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new Error('OIDC_INVALID_HEADER');
  }

  const jwks = await fetchGoogleJwks();
  const keys = Array.isArray(jwks.keys) ? jwks.keys : [];
  const matchingJwk = keys.find(
    (k) => k && k.kid === header.kid && k.kty === 'RSA' && typeof k.n === 'string' && typeof k.e === 'string'
  );
  if (!matchingJwk) {
    throw new Error('OIDC_UNKNOWN_SIGNING_KEY');
  }

  let publicKey: crypto.KeyObject;
  try {
    publicKey = crypto.createPublicKey({ key: matchingJwk, format: 'jwk' });
  } catch {
    throw new Error('OIDC_INVALID_SIGNING_KEY');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(publicKey, signature)) {
    throw new Error('OIDC_INVALID_SIGNATURE');
  }

  const issuer = typeof payload.iss === 'string' ? payload.iss.trim() : '';
  if (!VALID_GOOGLE_ISSUERS.has(issuer)) {
    throw new Error('OIDC_INVALID_ISSUER');
  }

  const exp = payload.exp;
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSec) {
    throw new Error('OIDC_TOKEN_EXPIRED');
  }

  const iat = payload.iat;
  if (typeof iat !== 'number' || !Number.isFinite(iat) || iat > nowSec + 300) {
    throw new Error('OIDC_INVALID_IAT');
  }

  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSec + 300) {
      throw new Error('OIDC_TOKEN_NOT_YET_VALID');
    }
  }

  const audience = typeof payload.aud === 'string' ? payload.aud.trim() : '';
  if (!audience || !timingSafeStringEqual(audience, expectedAudience.trim())) {
    throw new Error('OIDC_AUDIENCE_MISMATCH');
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || !timingSafeStringEqual(email, expectedServiceAccountEmail.trim().toLowerCase())) {
    throw new Error('OIDC_SERVICE_ACCOUNT_MISMATCH');
  }

  if (payload.email_verified !== true) {
    throw new Error('OIDC_EMAIL_NOT_VERIFIED');
  }

  const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!subject || subject.length > 256) {
    throw new Error('OIDC_MISSING_SUBJECT');
  }

  return {
    email,
    emailVerified: true,
    issuer,
    audience,
    subject,
    exp,
    iat,
  };
}

function extractBearerToken(req: Request): string {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function mapOidcErrorCode(err: unknown): string {
  const msg = err instanceof Error ? err.message : '';
  switch (msg) {
    case 'OIDC_TOKEN_MALFORMED':
    case 'OIDC_INVALID_HEADER':
    case 'OIDC_UNKNOWN_SIGNING_KEY':
    case 'OIDC_INVALID_SIGNING_KEY':
    case 'OIDC_INVALID_SIGNATURE':
    case 'OIDC_INVALID_ISSUER':
    case 'OIDC_TOKEN_EXPIRED':
    case 'OIDC_INVALID_IAT':
    case 'OIDC_TOKEN_NOT_YET_VALID':
    case 'OIDC_AUDIENCE_MISMATCH':
    case 'OIDC_SERVICE_ACCOUNT_MISMATCH':
    case 'OIDC_EMAIL_NOT_VERIFIED':
    case 'OIDC_MISSING_SUBJECT':
      return msg;
    default:
      return 'OIDC_VERIFICATION_FAILED';
  }
}

export async function authenticatePlayRtdnRequest(
  req: Request,
  env: PlayRtdnEnvConfig,
  deps: Pick<PlayRtdnHandlerDeps, 'fetchGoogleJwks' | 'nowSec' | 'logWarn'>
): Promise<RtdnAuthResult | RtdnAuthFailure> {
  const resolution = resolveRtdnAuthConfig(env);
  if (resolution.mode === 'misconfigured') {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: resolution.errorCode,
      error: resolution.message,
    };
  }

  if (resolution.mode === 'oidc') {
    const bearerToken = extractBearerToken(req);
    if (!bearerToken) {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: 'OIDC_TOKEN_MISSING',
        error: 'Unauthorized RTDN notification.',
      };
    }

    try {
      const claims = await verifyGooglePubSubOidcToken({
        token: bearerToken,
        expectedAudience: resolution.audience,
        expectedServiceAccountEmail: resolution.serviceAccountEmail,
        fetchGoogleJwks: deps.fetchGoogleJwks,
        nowSec: deps.nowSec ? deps.nowSec() : undefined,
      });
      return { ok: true, method: 'oidc', email: claims.email };
    } catch (err) {
      const code = mapOidcErrorCode(err);
      if (
        code === 'OIDC_VERIFICATION_FAILED' ||
        (err instanceof Error && err.message.startsWith('GOOGLE_OIDC_CERTS_'))
      ) {
        deps.logWarn?.('[Play RTDN] OIDC certificate lookup failed.');
        return {
          ok: false,
          httpStatus: 503,
          errorCode: 'OIDC_CERTS_UNAVAILABLE',
          error: 'Unable to verify RTDN push credentials right now.',
        };
      }
      deps.logWarn?.(`[Play RTDN] Rejected OIDC token (${code}).`);
      return {
        ok: false,
        httpStatus: 401,
        errorCode: code,
        error: 'Unauthorized RTDN notification.',
      };
    }
  }

  // Explicitly opted-in temporary static token fallback (disabled by default)
  const customToken = typeof req.headers['x-rtdn-token'] === 'string' ? req.headers['x-rtdn-token'].trim() : '';
  const provided = customToken || extractBearerToken(req);
  if (!provided || !timingSafeStringEqual(provided, resolution.staticToken)) {
    deps.logWarn?.('[Play RTDN] Rejected legacy static token request.');
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'RTDN_STATIC_TOKEN_INVALID',
      error: 'Unauthorized RTDN notification.',
    };
  }
  deps.logWarn?.(
    '[Play RTDN] Accepted via temporary legacy static token fallback; migrate to Pub/Sub OIDC push.'
  );
  return { ok: true, method: 'legacy_static_token' };
}

function isValidPubSubMessageId(id: string): boolean {
  return id.length > 0 && id.length <= 256 && !/[\x00-\x1f\x7f]/.test(id);
}

/**
 * Creates the hardened Express handler for Google Play RTDN Pub/Sub push notifications.
 * Guarantees:
 * - Fail-closed authentication (Google-signed OIDC JWT primary; legacy token disabled unless explicitly enabled)
 * - Fail-closed exact packageName match against GOOGLE_PLAY_PACKAGE_NAME
 * - Atomic durable Firestore message deduplication
 * - Safe handling of test notifications and duplicate deliveries
 * - Never grants entitlements from notification payload; re-fetches authoritative state from Play Developer API
 * - Never logs or returns tokens, secrets, or purchase tokens
 */
export function createPlayRtdnWebhookHandler(deps: PlayRtdnHandlerDeps) {
  const logWarn = deps.logWarn ?? ((msg: string) => console.warn(msg));
  const logError = deps.logError ?? ((msg: string) => console.error(msg));

  return async (req: Request, res: Response): Promise<void> => {
    try {
      const env = deps.getEnv();

      const auth = await authenticatePlayRtdnRequest(req, env, {
        fetchGoogleJwks: deps.fetchGoogleJwks,
        nowSec: deps.nowSec,
        logWarn,
      });
      if (!auth.ok) {
        res.status(auth.httpStatus).json({
          received: false,
          errorCode: auth.errorCode,
          error: auth.error,
        });
        return;
      }

      const expectedPackage = (env.expectedPackageName || '').trim();
      if (!expectedPackage || !isValidAndroidPackageName(expectedPackage)) {
        res.status(503).json({
          received: false,
          errorCode: 'RTDN_PACKAGE_NOT_CONFIGURED',
          error: 'Google Play package configuration is missing on the server.',
        });
        return;
      }

      const store = deps.getStore();
      if (!store) {
        res.status(503).json({
          received: false,
          errorCode: 'BILLING_STORE_UNAVAILABLE',
          error: 'Durable production entitlement store is unavailable.',
        });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const message =
        body.message && typeof body.message === 'object'
          ? (body.message as Record<string, unknown>)
          : null;
      const messageId = typeof message?.messageId === 'string' ? message.messageId.trim() : '';
      const messageData = message?.data;

      if (!isValidPubSubMessageId(messageId) || typeof messageData !== 'string' || !messageData.trim()) {
        res.status(400).json({
          received: false,
          errorCode: 'RTDN_INVALID_MESSAGE',
          error: 'Missing valid Pub/Sub message.messageId or message.data.',
        });
        return;
      }

      let decoded: Record<string, unknown>;
      try {
        const rawBuf = Buffer.from(messageData.trim(), 'base64');
        decoded = parseJsonObject(rawBuf);
      } catch {
        res.status(400).json({
          received: false,
          errorCode: 'RTDN_INVALID_PAYLOAD',
          error: 'Invalid base64 JSON in message.data.',
        });
        return;
      }

      const eventPackage = typeof decoded.packageName === 'string' ? decoded.packageName.trim() : '';
      if (!eventPackage) {
        res.status(400).json({
          received: false,
          errorCode: 'RTDN_PACKAGE_MISSING',
          error: 'RTDN notification is missing packageName.',
        });
        return;
      }
      if (eventPackage !== expectedPackage) {
        res.status(400).json({
          received: false,
          errorCode: 'RTDN_PACKAGE_MISMATCH',
          error: 'RTDN packageName does not match the configured Android application.',
        });
        return;
      }

      const subNote =
        decoded.subscriptionNotification && typeof decoded.subscriptionNotification === 'object'
          ? (decoded.subscriptionNotification as {
              notificationType?: unknown;
              subscriptionId?: unknown;
              purchaseToken?: unknown;
            })
          : undefined;
      const rawTypeNum = Number(subNote?.notificationType ?? 0);
      const typeNum = Number.isInteger(rawTypeNum) && rawTypeNum >= 0 && rawTypeNum <= 1000 ? rawTypeNum : 0;

      // Atomic idempotency check in durable Firestore (or ephemeral memory in Dev preview)
      const isFirstDelivery = await store.checkAndMarkRtdnMessage(messageId, 'google_play_rtdn', typeNum);
      if (!isFirstDelivery) {
        res.json({ received: true, duplicate: true, messageId });
        return;
      }

      if (decoded.testNotification && typeof decoded.testNotification === 'object') {
        res.json({
          received: true,
          duplicate: false,
          messageId,
          testNotification: true,
          entitlementUpdated: false,
        });
        return;
      }

      const subscriptionId = typeof subNote?.subscriptionId === 'string' ? subNote.subscriptionId.trim().slice(0, 120) : '';
      const purchaseToken = typeof subNote?.purchaseToken === 'string' ? subNote.purchaseToken.trim() : '';
      const lifecycle = PLAY_RTDN_LIFECYCLE_MAP[typeNum] ?? { status: 'UNKNOWN', mappedPlan: null };

      // NEVER grant or revoke entitlements based solely on the notification payload.
      // Only update an entitlement after fetching authoritative state from Google Play Developer API.
      const serviceAccountJson = env.playServiceAccountJson;
      const fetchPlay = deps.fetchPlaySubscription;
      let authoritativeState: string | null = null;
      let mappedPlan: string | null = null;
      let ownerUpdated = false;

      if (serviceAccountJson && fetchPlay && purchaseToken && subscriptionId) {
        let playPayload: PlaySubscriptionV2Response;
        try {
          playPayload = await fetchPlay(expectedPackage, purchaseToken, serviceAccountJson);
        } catch {
          logError('[Play RTDN] Authoritative Play Developer API lookup failed.');
          res.status(502).json({
            received: false,
            errorCode: 'PLAY_API_UNAVAILABLE',
            error: 'Could not verify subscription state with Google Play right now.',
          });
          return;
        }

        const tokenHash = hashSha256(purchaseToken);
        const ownerUid = (await store.getTokenOwner(tokenHash)) || '';
        const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
        const evalResult = evaluatePlaySubscription(playPayload, subscriptionId, ownerUid || 'rtdn_lookup', nowMs);
        authoritativeState = evalResult.subscriptionState;
        mappedPlan = evalResult.mappedPlan;

        if (ownerUid && ownerUid !== 'deleted_account') {
          const previous = await store.getEntitlement(ownerUid);
          await store.saveEntitlement(
            buildEntitlementRecord({
              uid: ownerUid,
              householdId: previous?.householdId || null,
              tokenHash,
              evaluation: evalResult,
              source: 'google_play_rtdn',
              previous,
              nowMs,
            })
          );
          ownerUpdated = true;
        }
      }

      res.json({
        received: true,
        duplicate: false,
        messageId,
        subscriptionId,
        notificationType: typeNum,
        lifecycleStatus: lifecycle.status,
        authoritativeState,
        mappedPlan,
        ownerUpdated,
        entitlementPersisted: store.durable,
        entitlementStoreMode: store.mode,
      });
    } catch {
      logError('[Play RTDN] Failed to process notification.');
      res.status(400).json({
        received: false,
        errorCode: 'RTDN_PROCESSING_ERROR',
        error: 'Invalid RTDN request.',
      });
    }
  };
}

/**
 * GharKhata supports Android Google Play Billing exclusively.
 * The web payment webhook is unconditionally disabled in all environments.
 */
export function createDisabledWebWebhookHandler() {
  return (_req: Request, res: Response): void => {
    res.status(503).json({
      received: false,
      disabled: true,
      errorCode: 'WEB_CHECKOUT_DISABLED',
      error: 'Web checkout is disabled. Android Google Play Billing is the only supported payment method.',
    });
  };
}
