import React, { useState } from 'react';
import { ArrowRight, BarChart3, CalendarCheck, ShieldCheck, Users } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { formatAppVersionLabel } from '../utils/appVersion';

interface LandingViewProps {
  onSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: string | null;
}

export const LandingView: React.FC<LandingViewProps> = ({ onSignIn, signingIn, authError }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-[#F8FAF8] dark:bg-[#0B0F14] text-[#0F172A] dark:text-[#F1F5F9] flex flex-col">
      {/* Clean 3-zone top bar contract */}
      <header className="w-full max-w-[1280px] mx-auto px-6 md:px-10 h-20 flex items-center justify-between gap-8 border-b border-[#E4EBE7] dark:border-[#232D3B]">
        <a
          href="#top"
          className="text-xl font-bold tracking-tight font-display text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap shrink-0"
        >
          GharKhata
        </a>
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569] dark:text-[#CBD5E1]">
          <a href="#features" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors whitespace-nowrap shrink-0">
            Features
          </a>
          <a href="#ledger" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors whitespace-nowrap shrink-0">
            Shared Ledger
          </a>
          <a href="#muster" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors whitespace-nowrap shrink-0">
            Domestic Help
          </a>
          <a href="#goals" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors whitespace-nowrap shrink-0">
            Savings Goals
          </a>
        </nav>
        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            className="px-5 py-2.5 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {signingIn ? 'Signing in...' : 'Sign In'}
          </button>
        </div>
      </header>

      {/* Main editorial split hero */}
      <main id="top" className="flex-1 w-full max-w-[1280px] mx-auto px-6 md:px-10 py-12 md:py-16">
        <section className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-5 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#0F766E] dark:text-[#5EEAD4] tracking-wide mb-4">
              Household finance · Real-time family sync
            </p>
            <h1 className="font-display font-bold text-[#0F172A] dark:text-[#F1F5F9] leading-[1.08] tracking-[-0.025em] text-[clamp(2.25rem,3.6vw,3.4rem)] mb-5">
              One calm ledger for every family rupee
            </h1>
            <p className="text-[16px] leading-[1.65] text-[#475569] dark:text-[#CBD5E1] max-w-[50ch] mb-8">
              Track daily expenses by typing or voice, manage monthly budgets across multiple homes, keep muster cards for domestic help, and save toward shared family goals together.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {signingIn ? 'Connecting to Google...' : 'Continue with Google'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Free family sync · English & Hinglish
              </span>
            </div>

            {authError && (
              <p className="mt-4 text-sm text-[#DC2626] dark:text-[#F87171]">
                {authError}
              </p>
            )}
          </div>

          <div className="lg:col-span-7 relative overflow-hidden rounded-2xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#E8ECEF] dark:bg-[#18202C] min-h-[340px] lg:min-h-[460px]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/hero_family_home_1797673827239.jpg"
                alt="Sunlit family dining table with open household ledger notebook and morning tea"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-12 text-center bg-gradient-to-br from-[#E6F4F2] to-[#DCE8E1] dark:from-[#121E18] dark:to-[#18242E]">
                <div>
                  <p className="font-display text-2xl font-bold text-[#0F766E] dark:text-[#5EEAD4]">GharKhata</p>
                  <p className="text-sm text-[#475569] dark:text-[#CBD5E1] mt-2">Calm household budgeting</p>
                </div>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-6 md:p-8 text-white">
              <p className="text-xs text-white/80 mb-1">Shared Household Workspace</p>
              <p className="font-display text-lg md:text-xl font-semibold">
                Main Home · Parents Home · Rental Flat
              </p>
            </div>
          </div>
        </section>

        {/* Full-width 4-column feature strip below the hero split */}
        <section
          id="features"
          className="mt-14 pt-10 border-t border-[#E4EBE7] dark:border-[#232D3B] grid sm:grid-cols-2 lg:grid-cols-4 gap-8"
        >
          <div id="ledger" className="flex flex-col gap-2.5">
            <Users className="w-5 h-5 text-[#0F766E] dark:text-[#5EEAD4]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F1F5F9]">Shared family ledger</h2>
            <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              Invite members with a 6-character code so every purchase updates across phones immediately.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <BarChart3 className="w-5 h-5 text-[#0F766E] dark:text-[#5EEAD4]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F1F5F9]">Voice entry & budgets</h2>
            <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              Speak expenses in Hindi or English to auto-fill amounts, categories, and payment modes.
            </p>
          </div>
          <div id="muster" className="flex flex-col gap-2.5">
            <CalendarCheck className="w-5 h-5 text-[#0F766E] dark:text-[#5EEAD4]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F1F5F9]">Domestic help muster</h2>
            <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              Mark daily attendance for maids, cooks, drivers, or milkmen and settle exact monthly dues.
            </p>
          </div>
          <div id="goals" className="flex flex-col gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#0F766E] dark:text-[#5EEAD4]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F1F5F9]">Goals, bills & warranties</h2>
            <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              Track monthly bill due dates, appliance warranty expiries, and shared piggy-bank savings targets.
            </p>
          </div>
        </section>
      </main>

      <footer className="w-full max-w-[1280px] mx-auto px-6 md:px-10 py-6 border-t border-[#E4EBE7] dark:border-[#232D3B] flex flex-wrap items-center justify-between gap-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>GharKhata · Shared Family Expense Tracker</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatAppVersionLabel()}</span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <a href="/privacy.html" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors">
            Privacy Policy
          </a>
          <a href="/terms.html" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors">
            Terms
          </a>
          <a href="/delete-account.html" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors">
            Delete Account
          </a>
        </div>
      </footer>
    </div>
  );
};
