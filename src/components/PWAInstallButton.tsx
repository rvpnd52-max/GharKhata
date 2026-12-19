import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const IOS_HINT_KEY = 'gharkhata_ios_install_dismissed';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-[#0F766E]/30 dark:border-[#14B8A6]/35 bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4] hover:bg-[#0F766E] hover:text-white dark:hover:bg-[#14B8A6] dark:hover:text-[#042F2E] transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSModal(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#18202C] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E] transition-colors whitespace-nowrap shrink-0"
        >
          <Share className="w-3.5 h-3.5" />
          Install
        </button>

        {showIOSModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-sm bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                  Install GharKhata on iPhone
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSModal(false)}
                  aria-label="Close instructions"
                  className="p-1 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                className="w-full py-2.5 text-sm font-semibold rounded-xl bg-[#0F766E] hover:bg-[#0D645E] text-white transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const IOSInstallHintBanner: React.FC = () => {
  const { isInstalled, isIOS } = usePWAInstall();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(IOS_HINT_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (isInstalled || !isIOS || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(IOS_HINT_KEY, '1');
    } catch {
      // ignore storage failure
    }
  };

  return (
    <div className="mb-5 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#E6F4F2] dark:bg-[#14B8A6]/15 border border-[#0F766E]/20 dark:border-[#14B8A6]/30 text-xs text-[#0F766E] dark:text-[#5EEAD4]">
      <span className="inline-flex items-center gap-2">
        <Share className="w-3.5 h-3.5 shrink-0" />
        <span>
          Install GharKhata: tap <strong>Share</strong> → <strong>Add to Home Screen</strong>
        </span>
      </span>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss install hint"
        className="p-1 rounded-lg hover:bg-[#0F766E]/10 transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
