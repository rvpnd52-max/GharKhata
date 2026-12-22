import React from 'react';
import { AlertTriangle, Crown, Download, FileJson, Sparkles } from 'lucide-react';
import { BillingState, getTrialDaysLeft, isBillingExpired, isPaidPlan } from '../types';

interface TrialStatusBadgeProps {
  billing: BillingState;
  onClick: () => void;
}

export const TrialStatusBadge: React.FC<TrialStatusBadgeProps> = ({ billing, onClick }) => {
  const expired = isBillingExpired(billing);
  const daysLeft = getTrialDaysLeft(billing.trialEndsAtMs);

  if (billing.status === 'grace_period') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#FEF3C7] dark:bg-[#D97706]/20 text-[#92400E] dark:text-[#FCD34D] border border-[#D97706]/30 hover:bg-[#FDE68A] transition-colors whitespace-nowrap shrink-0"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        <span>Grace period</span>
      </button>
    );
  }

  if (billing.status === 'on_hold' || billing.status === 'revoked') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#FEF2F2] dark:bg-[#DC2626]/20 text-[#B91C1C] dark:text-[#FCA5A5] border border-[#DC2626]/30 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        <span>{billing.status === 'revoked' ? 'Revoked' : 'On hold'}</span>
      </button>
    );
  }

  if (isPaidPlan(billing.plan) && !expired) {
    const planLabel =
      billing.plan === 'family_pro'
        ? 'Family Pro'
        : billing.plan === 'premium'
        ? 'Premium'
        : 'Pro Active';
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#0F172A] dark:bg-[#14B8A6]/20 text-[#5EEAD4] border border-[#0F766E]/30 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
      >
        <Crown className="w-3.5 h-3.5" />
        <span>{planLabel}</span>
      </button>
    );
  }

  if (billing.plan === 'free') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#F1F5F3] dark:bg-[#18202C] text-[#0F172A] dark:text-[#F1F5F9] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] transition-colors whitespace-nowrap shrink-0"
      >
        <Sparkles className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
        <span>Free Plan</span>
      </button>
    );
  }

  if (expired) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#FEF3C7] dark:bg-[#D97706]/20 text-[#92400E] dark:text-[#FCD34D] border border-[#D97706]/30 hover:bg-[#FDE68A] dark:hover:bg-[#D97706]/30 transition-colors whitespace-nowrap shrink-0"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Trial ended · Upgrade</span>
        <span className="sm:hidden">Upgrade</span>
      </button>
    );
  }

  const urgent = daysLeft <= 7;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap shrink-0 ${
        urgent
          ? 'bg-[#FEF3C7] dark:bg-[#D97706]/20 text-[#B45309] dark:text-[#FCD34D] border-[#D97706]/30 hover:bg-[#FDE68A] dark:hover:bg-[#D97706]/30'
          : 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4] border-[#0F766E]/20 dark:border-[#14B8A6]/30 hover:bg-[#D5ECE8] dark:hover:bg-[#14B8A6]/25'
      }`}
    >
      <Sparkles className="w-3.5 h-3.5" />
      <span className="hidden md:inline">
        {daysLeft} {daysLeft === 1 ? 'day' : 'days'} left in free trial
      </span>
      <span className="md:hidden">
        {daysLeft}d trial
      </span>
    </button>
  );
};

interface TrialExpiryBannerProps {
  billing: BillingState;
  onUpgrade: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

export const TrialExpiryBanner: React.FC<TrialExpiryBannerProps> = ({
  billing,
  onUpgrade,
  onExportCsv,
  onExportJson,
}) => {
  if (!isBillingExpired(billing)) return null;

  const isCanceled = billing.plan === 'canceled';
  const isOnHold = billing.status === 'on_hold';
  const isRevoked = billing.status === 'revoked';

  return (
    <div
      role="region"
      aria-label="Subscription notice"
      className="mb-6 rounded-2xl bg-[#FFFBEB] dark:bg-[#D97706]/10 border border-[#F59E0B]/40 dark:border-[#D97706]/30 p-4 sm:p-5 fintech-card flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-[#FEF3C7] dark:bg-[#D97706]/20 text-[#D97706] dark:text-[#FBBF24] flex items-center justify-center shrink-0">
          <AlertTriangle className="w-4.5 h-4.5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
            {isRevoked
              ? 'Your GharKhata subscription was refunded or revoked'
              : isOnHold
              ? 'Your GharKhata subscription is on hold'
              : isCanceled
              ? 'Your GharKhata Pro subscription is canceled'
              : 'Your 7-day free trial has ended'}
          </h2>
          <p className="text-xs sm:text-sm text-[#475569] dark:text-[#CBD5E1] mt-0.5 leading-relaxed">
            Your family ledger stays safe and readable. Upgrade anytime to continue with full Pro
            access, or export a complete copy of your records below.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onExportCsv}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
          Export CSV
        </button>
        <button
          type="button"
          onClick={onExportJson}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors whitespace-nowrap"
        >
          <FileJson className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
          Export JSON
        </button>
        <button
          type="button"
          onClick={onUpgrade}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] transition-colors whitespace-nowrap"
        >
          <Crown className="w-3.5 h-3.5" />
          Upgrade to Pro
        </button>
      </div>
    </div>
  );
};
