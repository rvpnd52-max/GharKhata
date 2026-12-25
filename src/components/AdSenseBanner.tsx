import React, { useEffect, useRef } from 'react';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

export const AdSenseBanner: React.FC = () => {
  const pushedRef = useRef(false);

  useEffect(() => {
    if (pushedRef.current) return;
    pushedRef.current = true;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // Ignore ad blocker or duplicate push errors in client runtime
    }
  }, []);

  return (
    <div
      className="no-print w-full max-w-[1220px] mx-auto px-4 md:px-8 pb-4 lg:pr-48"
      aria-label="Advertisement"
    >
      {/* ghar khata */}
      <ins
        className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client="ca-pub-2114551388816329"
        data-ad-slot="1892705436"
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  );
};
