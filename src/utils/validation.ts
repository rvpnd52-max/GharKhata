import type { PaymentMode } from '../types';

export const VALID_PAYMENT_MODES: readonly PaymentMode[] = ['UPI', 'Cash', 'Card', 'Bank', 'Other'];

/**
 * Safely clamps a numeric input to [min, max] and guards against NaN/Infinity.
 */
export function sanitizeAmount(raw: unknown, min: number, max: number, fallback = min): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, min), max);
}

/**
 * Safely checks whether a thrown error indicates Firestore permission-denied.
 */
export function isPermissionDeniedError(err: unknown): boolean {
  if (!err) return false;
  const code = typeof (err as { code?: unknown }).code === 'string'
    ? (err as { code: string }).code
    : '';
  if (code === 'permission-denied') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /missing or insufficient permissions|permission[-_\s]denied/i.test(msg);
}

/**
 * Masks sensitive values (like email addresses) before formatting diagnostic logs.
 */
export function redactPiiFromMessage(message: string): string {
  return message.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted-email]');
}
