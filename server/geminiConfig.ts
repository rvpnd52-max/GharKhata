import { GoogleGenAI } from '@google/genai';

export const PRODUCTION_GEMINI_PROJECT_ID = 'gharkhata-production-f8d3b';
export const PRODUCTION_GEMINI_LOCATION = 'global';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export type GeminiAuthMode = 'enterprise_adc' | 'developer_api_key';

export interface GeminiBackendConfig {
  mode: GeminiAuthMode;
  configured: boolean;
  enterprise: boolean;
  project?: string;
  location?: string;
  apiKey?: string;
  model: string;
  warning: string | null;
  ignoredApiKeyInProd: boolean;
}

export interface SafeGeminiError {
  httpStatus: number;
  errorCode:
    | 'AI_QUOTA_EXCEEDED'
    | 'AI_BILLING_REQUIRED'
    | 'AI_AUTH_ERROR'
    | 'AI_PERMISSION_DENIED'
    | 'AI_MODEL_UNAVAILABLE'
    | 'AI_UPSTREAM_ERROR';
  message: string;
}

function isValidCloudLocation(loc: string): boolean {
  return loc === 'global' || /^[a-z]+(?:-[a-z0-9]+)*$/.test(loc);
}

function isValidModelId(model: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,100}$/.test(model);
}

/**
 * Resolves the Gemini SDK configuration with strict Development vs Production isolation.
 *
 * - Production Cloud Run (`isProdBackend === true`):
 *   Uses Google Cloud Application Default Credentials (ADC) via @google/genai Enterprise mode
 *   (`enterprise: true`, `GOOGLE_CLOUD_PROJECT=gharkhata-production-f8d3b`,
 *   `GOOGLE_CLOUD_LOCATION=global`, `GOOGLE_GENAI_USE_ENTERPRISE=true`).
 *   NEVER reads or uses GEMINI_API_KEY in Production.
 *
 * - Development preview (`isProdBackend === false`):
 *   Preserves Gemini Developer API key mode using trimmed `GEMINI_API_KEY`.
 */
export function resolveGeminiBackendConfig(params: {
  isProdBackend: boolean;
  googleCloudProject?: string;
  googleCloudLocation?: string;
  useEnterpriseFlag?: string;
  geminiApiKey?: string;
  geminiModel?: string;
}): GeminiBackendConfig {
  const rawModel = (params.geminiModel || '').trim();
  const model = rawModel && isValidModelId(rawModel) ? rawModel : DEFAULT_GEMINI_MODEL;

  if (params.isProdBackend) {
    const ignoredApiKeyInProd = Boolean((params.geminiApiKey || '').trim());
    const enterpriseFlag = (params.useEnterpriseFlag || '').trim().toLowerCase();
    const project = (params.googleCloudProject || '').trim();
    const location = (params.googleCloudLocation || PRODUCTION_GEMINI_LOCATION).trim().toLowerCase();

    if (enterpriseFlag === 'false' || enterpriseFlag === '0') {
      return {
        mode: 'enterprise_adc',
        configured: false,
        enterprise: true,
        project,
        location,
        model,
        ignoredApiKeyInProd,
        warning:
          'Production Gemini requires GOOGLE_GENAI_USE_ENTERPRISE=true (ADC mode). AI routes paused.',
      };
    }

    if (enterpriseFlag !== 'true' && enterpriseFlag !== '1') {
      return {
        mode: 'enterprise_adc',
        configured: false,
        enterprise: true,
        project,
        location,
        model,
        ignoredApiKeyInProd,
        warning:
          'Missing GOOGLE_GENAI_USE_ENTERPRISE=true in production mode. AI routes paused.',
      };
    }

    if (!project || project !== PRODUCTION_GEMINI_PROJECT_ID) {
      return {
        mode: 'enterprise_adc',
        configured: false,
        enterprise: true,
        project: '',
        location,
        model,
        ignoredApiKeyInProd,
        warning: `Production Gemini requires GOOGLE_CLOUD_PROJECT="${PRODUCTION_GEMINI_PROJECT_ID}". AI routes paused.`,
      };
    }

    if (!isValidCloudLocation(location)) {
      return {
        mode: 'enterprise_adc',
        configured: false,
        enterprise: true,
        project,
        location: '',
        model,
        ignoredApiKeyInProd,
        warning: `Invalid GOOGLE_CLOUD_LOCATION for production Gemini. Expected "global" or a valid Cloud location.`,
      };
    }

    return {
      mode: 'enterprise_adc',
      configured: true,
      enterprise: true,
      project,
      location,
      model,
      ignoredApiKeyInProd,
      warning: ignoredApiKeyInProd
        ? 'Ignoring GEMINI_API_KEY in production; using Google Cloud ADC (Enterprise mode) exclusively.'
        : null,
    };
  }

  // Development preview preserves Developer API key mode
  const apiKey = (params.geminiApiKey || '').trim();
  return {
    mode: 'developer_api_key',
    configured: Boolean(apiKey),
    enterprise: false,
    apiKey,
    model,
    ignoredApiKeyInProd: false,
    warning: null,
  };
}

/**
 * Instantiates the @google/genai client strictly according to the resolved environment config.
 * Never embeds credentials or API keys in source code.
 */
export function createGeminiClient(config: GeminiBackendConfig): GoogleGenAI | null {
  if (!config.configured) {
    return null;
  }
  if (config.mode === 'enterprise_adc') {
    if (!config.project || !config.location) return null;
    // Passing enterprise: true + project + location with NO apiKey instructs @google/genai
    // to authenticate via Google Cloud Application Default Credentials (Cloud Run runtime SA)
    // against https://aiplatform.googleapis.com/v1beta1/projects/{project}/locations/{location}/interactions.
    return new GoogleGenAI({
      enterprise: true,
      project: config.project,
      location: config.location,
    });
  }
  return new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

/**
 * Instantiates a dedicated @google/genai client targeting `v1beta` for APIs that
 * require `v1beta` on SDK 3.x (Decisions API `ai.decisions.create` and Live API
 * `liveAi.live.connect`), while preserving strict Production Enterprise ADC isolation.
 */
export function createGeminiV1BetaClient(config: GeminiBackendConfig): GoogleGenAI | null {
  if (!config.configured) {
    return null;
  }
  if (config.mode === 'enterprise_adc') {
    if (!config.project || !config.location) return null;
    return new GoogleGenAI({
      enterprise: true,
      project: config.project,
      location: config.location,
    });
  }
  return new GoogleGenAI({
    apiKey: config.apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

/**
 * Maps upstream Gemini errors to safe HTTP status codes and user-facing messages
 * without leaking secrets, tokens, stack traces, or user financial data.
 */
export function mapGeminiError(err: unknown, fallbackMessage: string): SafeGeminiError {
  const errObj = err && typeof err === 'object' ? (err as { status?: unknown; code?: unknown; message?: unknown }) : null;
  const numericStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
      ? errObj.code
      : undefined;
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof errObj?.message === 'string'
      ? errObj.message
      : String(err ?? '');
  const upper = rawMsg.toUpperCase();

  if (
    numericStatus === 402 ||
    upper.includes('PREPAYMENT CREDITS ARE DEPLETED') ||
    upper.includes('CREDITS ARE DEPLETED') ||
    /\b402\b/.test(upper)
  ) {
    return {
      httpStatus: 402,
      errorCode: 'AI_BILLING_REQUIRED',
      message: 'AI assistant credits are depleted for this project. Please add credits or update billing to continue.',
    };
  }

  if (numericStatus === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA') || /\b429\b/.test(upper)) {
    return {
      httpStatus: 429,
      errorCode: 'AI_QUOTA_EXCEEDED',
      message: 'AI assistant quota reached. Please wait a moment and try again.',
    };
  }

  if (
    numericStatus === 401 ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
    upper.includes('INVALID_CREDENTIAL') ||
    /\b401\b/.test(upper)
  ) {
    return {
      httpStatus: 503,
      errorCode: 'AI_AUTH_ERROR',
      message: 'AI service authentication is temporarily unavailable. Please try again later.',
    };
  }

  if (
    numericStatus === 403 ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API_KEY') ||
    /\b403\b/.test(upper)
  ) {
    return {
      httpStatus: 503,
      errorCode: 'AI_PERMISSION_DENIED',
      message: 'AI service access is not authorized right now. Please try again later.',
    };
  }

  if (
    numericStatus === 404 ||
    upper.includes('NOT_FOUND') ||
    upper.includes('MODEL_NOT_FOUND') ||
    (upper.includes('MODEL') && upper.includes('NOT FOUND')) ||
    /\b404\b/.test(upper)
  ) {
    return {
      httpStatus: 503,
      errorCode: 'AI_MODEL_UNAVAILABLE',
      message: 'The AI model is temporarily unavailable. Please try again later.',
    };
  }

  return {
    httpStatus: 502,
    errorCode: 'AI_UPSTREAM_ERROR',
    message: fallbackMessage,
  };
}
