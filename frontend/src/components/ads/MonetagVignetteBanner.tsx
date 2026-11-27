import React, { useEffect, useRef } from 'react';
import { useAuthStore } from '../../store/auth.store';
import { MONETAG_ZONES, injectMonetagScript, purgeMonetagAds, shouldServeMonetagAds, isLocalhostEnv } from './monetagService';

/**
 * MonetagVignetteBanner
 *
 * Injects the real Monetag Vignette Banner tag (Zone: 12367346) exactly 30 seconds
 * after page 1st visit or reload.
 *
 * Contains ZERO demo/placeholder UI. The Monetag script handles full-screen transition
 * interstitial rendering natively.
 */
export const MonetagVignetteBanner: React.FC = () => {
  const { user } = useAuthStore();
  const isPro = user?.plan_type === 'pro';
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    // Pro users are 100% exempt from ads
    if (isPro) {
      purgeMonetagAds();
      return;
    }

    // Check development environment entitlement (VITE_ENABLE_MONETAG_IN_DEV)
    if (!shouldServeMonetagAds()) {
      if (isLocalhostEnv()) {
        console.info('[Monetag] Vignette Banner disabled on localhost. Set VITE_ENABLE_MONETAG_IN_DEV=true in .env to test.');
      }
      return;
    }

    // Manual trigger listener for immediate DevTools testing
    const handleManualTrigger = () => {
      console.log('[Monetag] Manual Vignette trigger event received. Injecting Zone 12367346...');
      injectMonetagScript(
        MONETAG_ZONES.VIGNETTE.zoneId,
        MONETAG_ZONES.VIGNETTE.scriptUrl
      );
    };
    window.addEventListener('trigger-monetag-vignette', handleManualTrigger);

    // Exactly 30 seconds after page 1st visit or reload: inject real Monetag script
    timerRef.current = setTimeout(() => {
      console.log('[Monetag] 30s elapsed: injecting Vignette Banner tag (Zone: 12367346)...');
      injectMonetagScript(
        MONETAG_ZONES.VIGNETTE.zoneId,
        MONETAG_ZONES.VIGNETTE.scriptUrl
      );
    }, 30000);

    return () => {
      window.removeEventListener('trigger-monetag-vignette', handleManualTrigger);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [isPro]);

  return null;
};
