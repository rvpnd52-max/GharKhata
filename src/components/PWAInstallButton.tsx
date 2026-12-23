import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Monitor,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import {
  type InstallBrowser,
  type InstallPlatform,
  usePWAInstall,
} from '../hooks/usePWAInstall';

const IOS_HINT_KEY = 'gharkhata_ios_install_dismissed';

interface InstallStepGuide {
  heading: string;
  steps: string[];
  note?: string;
}

export function getManualInstallGuide(
  platform: InstallPlatform,
  browser: InstallBrowser
): InstallStepGuide {
  if (platform === 'ios') {
    if (browser === 'chrome' || browser === 'edge' || browser === 'firefox') {
      return {
        heading:
          browser === 'chrome'
            ? 'Chrome on iPhone / iPad'
            : browser === 'edge'
              ? 'Edge on iPhone / iPad'
              : 'Firefox on iPhone / iPad',
        steps: [
          'Tap the Share icon (square with an upward arrow) in the address bar or menu.',
          'Scroll down the sheet and tap "Add to Home Screen".',
          'Confirm the name "GharKhata" and tap "Add" in the top-right corner.',
        ],
        note: 'If "Add to Home Screen" is missing, copy the link below and open it in Safari.',
      };
    }
    return {
      heading: 'Safari on iPhone / iPad',
      steps: [
        'Tap the Share icon (square with an upward arrow) in the Safari toolbar.',
        'Scroll down and tap "Add to Home Screen".',
        'Tap "Add" in the top-right corner to place GharKhata on your home screen.',
      ],
    };
  }

  if (platform === 'android') {
    if (browser === 'firefox') {
      return {
        heading: 'Firefox on Android',
        steps: [
          'Tap the three-dot menu (⋮) next to the address bar.',
          'Tap "Install" (or "Add to Home screen").',
          'Tap "Add" to confirm and launch GharKhata from your home screen.',
        ],
      };
    }
    if (browser === 'samsung') {
      return {
        heading: 'Samsung Internet on Android',
        steps: [
          'Tap the menu button (☰) in the bottom-right corner.',
          'Tap "Add page to" and choose "Home screen".',
          'Tap "Add" to save GharKhata to your home screen.',
        ],
      };
    }
    return {
      heading: browser === 'edge' ? 'Edge on Android' : 'Chrome on Android',
      steps: [
        'Tap the three-dot menu (⋮) at the top-right corner.',
        'Tap "Install app" or "Add to Home screen".',
        'Confirm by tapping "Install" to add GharKhata to your home screen.',
      ],
    };
  }

  // Desktop
  if (browser === 'safari') {
    return {
      heading: 'Safari on macOS',
      steps: [
        'Open the "File" menu in the macOS menu bar at the top of your screen.',
        'Click "Add to Dock…".',
        'Click "Add" to launch GharKhata as its own app window from the Dock.',
      ],
    };
  }
  if (browser === 'firefox') {
    return {
      heading: 'Firefox on Desktop',
      steps: [
        'Desktop Firefox does not support native one-tap web app installation.',
        'Press Ctrl+D (or Cmd+D on Mac) to bookmark GharKhata for quick access.',
        'For a standalone app window, copy the link below and open it in Chrome, Edge, or Safari.',
      ],
    };
  }
  return {
    heading: browser === 'edge' ? 'Edge on Desktop' : 'Chrome / Edge on Desktop',
    steps: [
      'Click the Install icon on the right side of the browser address bar.',
      'Or open the browser menu (⋮ / …) → "Save and share" (or "Apps") → "Install page as app".',
      'Click "Install" to open GharKhata in its own window.',
    ],
  };
}

const PLATFORM_TABS: { id: InstallPlatform; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'ios', label: 'iPhone / iPad', icon: Share },
  { id: 'android', label: 'Android', icon: Smartphone },
  { id: 'desktop', label: 'Desktop', icon: Monitor },
];

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permissions Policy or HTTP context can block Clipboard API; try execCommand fallback.
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const PWAInstallButton: React.FC = () => {
  const {
    isInstallable,
    isInstalled,
    isPromptSupported,
    isIOS,
    platform,
    browser,
    isInIframe,
    installUrl,
    install,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<InstallPlatform>(platform);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!showGuide) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showGuide]);

  if (isInstalled) return null;

  const handleClick = async () => {
    setCopyState('idle');
    setSelectedPlatform(platform);
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  const handleCopyLink = async () => {
    const targetUrl = installUrl || window.location.origin;
    const ok = await copyTextWithFallback(targetUrl);
    if (ok) {
      setCopyState('copied');
      setTimeout(() => setCopyState('idle'), 2200);
    } else {
      setCopyState('manual');
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    }
  };

  const targetUrl =
    installUrl || (typeof window !== 'undefined' ? `${window.location.origin}/` : '');
  const activeBrowser: InstallBrowser = selectedPlatform === platform ? browser : 'other';
  const guide = getManualInstallGuide(selectedPlatform, activeBrowser);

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
          aria-describedby="pwa-install-guide-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4] shrink-0" />
                  <h3
                    id="pwa-install-guide-title"
                    className="text-base font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    Install GharKhata Manually
                  </h3>
                </div>
                <p
                  id="pwa-install-guide-desc"
                  className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed"
                >
                  {isPromptSupported
                    ? 'Follow the steps below to add GharKhata to your home screen or desktop.'
                    : 'Your browser does not support automatic one-tap installation. Follow the manual steps below to install GharKhata.'}
                </p>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close instructions"
                className="p-1 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="p-3 rounded-xl bg-[#FFFBEB] dark:bg-[#D97706]/10 border border-[#FDE68A] dark:border-[#D97706]/30 text-xs text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                This page is open inside an embedded preview window. Browsers disable direct app installation inside previews — copy the link below and open it directly in Chrome, Edge, or Safari.
              </div>
            )}

            {/* Platform switcher */}
            <div
              role="tablist"
              aria-label="Choose your device"
              className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F1F5F3] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B]"
            >
              {PLATFORM_TABS.map(({ id, label, icon: Icon }) => {
                const active = selectedPlatform === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedPlatform(id)}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#121821] text-[#0F766E] dark:text-[#5EEAD4] shadow-sm'
                        : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {/* Step-by-step instructions */}
            <div
              role="tabpanel"
              className="p-4 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] space-y-3"
            >
              <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                {guide.heading}
              </p>
              <ol className="space-y-2.5 text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                {guide.steps.map((step, index) => (
                  <li key={step} className="flex items-start gap-2.5">
                    <span className="mt-0.5 w-5 h-5 rounded-full bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4] text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {index + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
              {guide.note && (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] pt-1 border-t border-[#E4EBE7] dark:border-[#232D3B]">
                  {guide.note}
                </p>
              )}
            </div>

            {targetUrl && (
              <div className="space-y-1.5">
                <label
                  htmlFor="pwa-install-url"
                  className="block text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]"
                >
                  App link
                </label>
                <input
                  ref={urlInputRef}
                  id="pwa-install-url"
                  type="text"
                  readOnly
                  value={targetUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
                />
                {copyState === 'manual' && (
                  <p className="text-[11px] text-[#92400E] dark:text-[#FCD34D]">
                    Clipboard is blocked in this browser window — press Ctrl+C or long-press the link above to copy.
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#18202C] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E] transition-colors"
              >
                {copyState === 'copied' ? (
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copyState === 'copied' ? 'Link Copied' : 'Copy App Link'}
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
