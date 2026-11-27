import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store';
import { MONETAG_ZONES, injectMonetagScript, purgeMonetagAds, shouldServeMonetagAds, isLocalhostEnv } from './monetagService';
import styles from './MonetagInPagePush.module.css';
import { Sparkles } from 'lucide-react';

/**
 * MonetagInPagePush
 *
 * Injects the real Monetag In-Page Push tag (Zone: 12367332) exactly 15 seconds
 * after page 1st visit or reload.
 *
 * Contains ZERO demo/placeholder cards.
 * When the real Monetag ad renders on screen, the "Go Ad-Free" button appears
 * attached directly to the ad, linking to /pricing.
 */
export const MonetagInPagePush: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const isPro = user?.plan_type === 'pro';

  const [hasAdOnScreen, setHasAdOnScreen] = useState(false);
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
        console.info('[Monetag] In-Page Push disabled on localhost. Set VITE_ENABLE_MONETAG_IN_DEV=true in .env to test.');
      }
      return;
    }

    // Exactly 15 seconds after page 1st visit or reload: inject real Monetag script
    timerRef.current = setTimeout(() => {
      injectMonetagScript(
        MONETAG_ZONES.IN_PAGE_PUSH.zoneId,
        MONETAG_ZONES.IN_PAGE_PUSH.scriptUrl
      );
    }, 15000);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [isPro]);

  // Observer: Detect when Monetag's In-Page Push element actually renders in the DOM
  useEffect(() => {
    if (isPro) return;

    const checkForAd = () => {
      const adEl = document.querySelector(
        'div[id*="monetag"], div[class*="monetag"], div[class*="inpage"], div[id*="inpage"], div[id^="zone-"], div[class^="zone-"], iframe[src*="nap5k"], iframe[src*="monetag"]'
      );
      const exists = !!adEl;
      setHasAdOnScreen((prev) => (prev !== exists ? exists : prev));
    };

    const observer = new MutationObserver(() => {
      checkForAd();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: false,
    });

    const interval = setInterval(checkForAd, 1500);

    return () => {
      observer.disconnect();
      clearInterval(interval);
    };
  }, [isPro]);

  // Pro users or when no Monetag ad is on the screen: render nothing
  if (isPro || !hasAdOnScreen) {
    return null;
  }

  // The "Go Ad-Free" button is ONLY shown directly with the active ad
  return (
    <aside
      className={styles.attachedAdFreeContainer}
      aria-label="Ad options"
    >
      <button
        type="button"
        className={styles.attachedAdFreeBtn}
        onClick={() => navigate('/pricing')}
        title="Upgrade to Pro on the pricing page to remove all ads"
      >
        <Sparkles size={11} />
        <span>Go Ad-Free</span>
      </button>
    </aside>
  );
};
