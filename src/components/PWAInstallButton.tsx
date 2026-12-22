import React, { useState } from 'react';
import { Check, Copy, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const IOS_HINT_KEY = 'gharkhata_ios_install_dismissed';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-[#0F766E]/30 dark:border-[#14B8A6]/35 bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4] hover:bg-[#0F766E] hover:text-white dark:hover:bg-[#14B8A6] dark:hover:text-[#042F2E] transition-colors whitespace-nowrap shrink-0"
      >
        {isIOS && !isInstallable ? (
          <Share className="w-3.5 h-3.5" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
        Install App
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4]" />
                <h3
                  id="pwa-install-guide-title"
                  className="text-base font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  Install GharKhata
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close instructions"
                className="p-1 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="p-3 rounded-xl bg-[#FFFBEB] dark:bg-[#D97706]/10 border border-[#FDE68A] dark:border-[#D97706]/30 text-xs text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                This page is open inside a preview window. Browsers hide the direct install popup inside embedded previews — copy the link below and open it directly in Chrome or Safari.
              </div>
            )}

            <div className="space-y-3 text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              {isIOS ? (
                <p>
                  <strong className="text-[#0F172A] dark:text-[#F1F5F9]">On iPhone / iPad:</strong><br />
                  1. Tap the <strong>Share</strong> icon.<br />
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.
                </p>
              ) : isAndroid ? (
                <p>
                  <strong className="text-[#0F172A] dark:text-[#F1F5F9]">On Android (Chrome):</strong><br />
                  1. Tap the <strong>⋮</strong> (three dots) menu at top-right.<br />
                  2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.<br />
                  3. Confirm <strong>Install</strong> to place GharKhata on your home screen.
                </p>
              ) : (
                <>
                  <p>
                    <strong className="text-[#0F172A] dark:text-[#F1F5F9]">On Android Chrome:</strong><br />
                    Tap <strong>⋮</strong> menu → <strong>Install app</strong> / <strong>Add to Home screen</strong>.
                  </p>
                  <p>
                    <strong className="text-[#0F172A] dark:text-[#F1F5F9]">On Desktop Chrome / Edge:</strong><br />
                    Click the <strong>Install</strong> icon inside the browser address bar.
                  </p>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#18202C] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E] transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Link Copied' : 'Copy App Link'}
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex-1 py-2.5 text-xs font-semibold rounded-xl bg-[#0F766E] hover:bg-[#0D645E] text-white transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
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
