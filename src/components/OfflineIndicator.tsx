import React, { useEffect, useRef, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [showReconnected, setShowReconnected] = useState(false);
  const wasOfflineRef = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setShowReconnected(true);
        timer = setTimeout(() => setShowReconnected(false), 3000);
      }
    };
    const onOffline = () => {
      if (timer) clearTimeout(timer);
      wasOfflineRef.current = true;
      setShowReconnected(false);
      setIsOnline(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline && !showReconnected) return null;

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="no-print fixed bottom-20 lg:bottom-6 left-4 lg:left-6 z-50 inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-[#D97706] text-white shadow-lg"
      >
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>Offline mode — changes save locally &amp; sync when online</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-20 lg:bottom-6 left-4 lg:left-6 z-50 inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-[#0F766E] text-white shadow-lg"
    >
      <Wifi className="w-3.5 h-3.5 shrink-0" />
      <span>Back online — syncing your changes</span>
    </div>
  );
};
