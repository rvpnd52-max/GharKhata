import React from 'react';
import { Lock } from 'lucide-react';

interface SoftLockBannerProps {
  featureName: string;
  requiredPlanLabel: 'Premium' | 'Family Pro';
  onUpgrade: () => void;
}

export const SoftLockBanner: React.FC<SoftLockBannerProps> = ({
  featureName,
  requiredPlanLabel,
  onUpgrade,
}) => {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#FFFBEB] dark:bg-[#D97706]/10 border border-[#FDE68A] dark:border-[#D97706]/30 text-xs text-[#92400E] dark:text-[#FCD34D]">
      <div className="flex items-center gap-2.5 min-w-0">
        <Lock className="w-4 h-4 shrink-0 text-[#B45309] dark:text-[#FBBF24]" />
        <span>
          <strong className="font-semibold">{featureName}</strong> is part of{' '}
          <strong className="font-semibold">{requiredPlanLabel}</strong>. Your saved records stay completely safe and readable.
        </span>
      </div>
      <button
        type="button"
        onClick={onUpgrade}
        className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] whitespace-nowrap"
      >
        View {requiredPlanLabel} Plans
      </button>
    </div>
  );
};
