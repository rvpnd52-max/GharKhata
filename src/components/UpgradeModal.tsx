import React, { useState } from 'react';
import {
  Check,
  Crown,
  Download,
  FileJson,
  Info,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { BillingState, getTrialDaysLeft, isBillingExpired } from '../types';

interface UpgradeModalProps {
  open: boolean;
  onClose: () => void;
  billing: BillingState;
  uid: string;
  onExportCsv: () => void;
  onExportJson: () => void;
}

const PRO_FEATURES = [
  'Unlimited family members & shared homes via invite code',
  'GharKhata AI monthly budget coach (English & Hinglish)',
  'Domestic help 31-day attendance muster & payroll logging',
  'Recurring bills & appliance warranty renewal reminders',
  'One-tap voice expense entry & offline-ready PWA access',
  'Full family ledger backup via CSV & JSON export anytime',
];

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  open,
  onClose,
  billing,
  uid,
  onExportCsv,
  onExportJson,
}) => {
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) return null;

  const expired = isBillingExpired(billing);
  const daysLeft = getTrialDaysLeft(billing.trialEndsAtMs);
  const trialEndLabel = new Date(billing.trialEndsAtMs).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const handleSubscribe = async () => {
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/billing/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: 'monthly_pro', uid }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(data?.error || 'Could not start checkout right now.');
        return;
      }
      if (data?.checkoutUrl && typeof data.checkoutUrl === 'string' && /^https:\/\//.test(data.checkoutUrl)) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      setStatusMessage(
        data?.message ||
          'Checkout integration is ready. Add your payment gateway secrets on the server to activate live billing.'
      );
    } catch {
      setErrorMessage('Network error while connecting to the billing server. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
    >
      <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />

      <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-[#E4EBE7] dark:border-[#232D3B]">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4]">
              <Sparkles className="w-3 h-3" />
              30 Days Free Trial
            </div>
            <h2
              id="upgrade-modal-title"
              className="mt-2.5 text-xl font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]"
            >
              GharKhata Monthly Pro
            </h2>
            <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
              {billing.plan === 'active'
                ? 'Your family subscription is active.'
                : expired
                ? `Your free trial ended on ${trialEndLabel}.`
                : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} remaining in your free trial (ends ${trialEndLabel}).`}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade modal"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] hover:bg-[#F8FAF8] dark:hover:bg-[#18202C] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Pricing Card */}
        <div className="p-6 space-y-5">
          <div className="rounded-2xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] p-5 flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-3xl font-bold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
                  ₹149
                </span>
                <span className="text-sm text-[#64748B] dark:text-[#94A3B8]">/ month</span>
              </div>
              <p className="text-xs text-[#475569] dark:text-[#CBD5E1] mt-1">
                Starts with 30 days free · Cancel anytime · No lock-in
              </p>
            </div>
            <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E] dark:text-[#5EEAD4]">
              <ShieldCheck className="w-4 h-4" />
              UPI, Cards & NetBanking
            </div>
          </div>

          {/* Features */}
          <ul className="space-y-2.5">
            {PRO_FEATURES.map((feat) => (
              <li
                key={feat}
                className="flex items-start gap-2.5 text-sm text-[#334155] dark:text-[#CBD5E1]"
              >
                <span className="mt-0.5 w-4.5 h-4.5 rounded-full bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
                  <Check className="w-3 h-3" />
                </span>
                <span>{feat}</span>
              </li>
            ))}
          </ul>

          {/* Inline server checkout feedback */}
          {statusMessage && (
            <div className="rounded-xl bg-[#E6F4F2]/70 dark:bg-[#14B8A6]/10 border border-[#0F766E]/25 dark:border-[#14B8A6]/30 p-3.5 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
              <p className="text-xs text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed">
                {statusMessage}
              </p>
            </div>
          )}

          {errorMessage && (
            <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#DC2626]/10 border border-[#DC2626]/25 p-3.5">
              <p className="text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{errorMessage}</p>
            </div>
          )}

          {/* Primary CTA */}
          <button
            type="button"
            disabled={busy || billing.plan === 'active'}
            onClick={handleSubscribe}
            className="w-full py-3 px-4 rounded-xl text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] shadow-sm transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Preparing checkout...
              </>
            ) : billing.plan === 'active' ? (
              <>
                <Crown className="w-4 h-4" />
                Already Subscribed to Pro
              </>
            ) : (
              <>
                <Crown className="w-4 h-4" />
                Start Free Trial / Subscribe
              </>
            )}
          </button>

          {/* Always-accessible data export */}
          <div className="pt-4 border-t border-[#E4EBE7] dark:border-[#232D3B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Always keep a backup of your family data:
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onExportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                CSV
              </button>
              <button
                type="button"
                onClick={onExportJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors"
              >
                <FileJson className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                JSON
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
