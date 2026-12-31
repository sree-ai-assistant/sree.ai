import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store';
import styles from './AdSlot.module.css';
import { Sparkles } from 'lucide-react';
import { useAdSenseLayoutGuard } from './useAdSenseLayoutGuard';

export type AdFormat = 'banner' | 'rectangle' | 'native' | 'modal' | 'video-wait' | 'chat-response';

export interface AdSlotProps {
  /**
   * The visual format/size of the ad.
   * - 'banner': 728x90 (responsive down to 320x50 on mobile)
   * - 'rectangle': 300x250 (great for sidebars)
   * - 'native': Card format matching dashboard/chat style
   * - 'modal': Compact horizontal banner inside limit/upgrade modals
   * - 'video-wait': Wide interactive banner shown during generation wait time
   * - 'chat-response': Sleek horizontal in-feed unit shown during thinking, streaming, and under Read/Copy/Export
   */
  format: AdFormat;
  /**
   * Unique identifier or placement tag (e.g. 'chat-response-bottom', 'chat-empty-state', 'dashboard-banner')
   */
  placement: string;
  /**
   * Optional custom Google AdSense slot ID
   */
  adSlotId?: string;
  /**
   * Optional custom Google AdSense client ID (defaults to VITE_ADSENSE_CLIENT_ID if set)
   */
  adClientId?: string;
  /**
   * Whether Starter tier should also see this ad (default: true for chat-response, false for general slots)
   */
  showForStarter?: boolean;
  /**
   * Whether Pro tier should also see this ad (e.g. for limiter / blocked modals or thinking state)
   */
  showForPro?: boolean;
  /**
   * Whether the AI is currently thinking (used for Pro exemption rule)
   */
  isThinking?: boolean;
  /**
   * Whether the AI is currently streaming
   */
  isStreaming?: boolean;
  /**
   * Optional custom title for native sponsor card
   */
  title?: string;
  /**
   * Optional custom description
   */
  description?: string;
  /**
   * Optional CTA label
   */
  ctaText?: string;
  /**
   * Optional target URL
   */
  ctaUrl?: string;
  /**
   * Optional custom className
   */
  className?: string;
  /**
   * Optional custom inline styles
   */
  style?: React.CSSProperties;
  /**
   * On close/dismiss handler if dismissible
   */
  onDismiss?: () => void;
}

export const AdSlot: React.FC<AdSlotProps> = ({
  format,
  placement,
  adSlotId,
  adClientId,
  showForStarter,
  showForPro,
  isThinking = false,
  className = '',
  style,
  onDismiss,
}) => {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const adRef = useRef<HTMLDivElement>(null);
  const [isFilled, setIsFilled] = useState(false);
  const [isUnfilled, setIsUnfilled] = useState(false);

  const plan = user?.plan_type;
  const isPro = plan === 'pro';
  const isStarter = plan === 'starter';

  // Primary AdSense Publisher Client ID and Unit Slot IDs (with production defaults)
  const ADSENSE_PUB_CLIENT = 'ca-pub-2859422528584446';
  const ADSENSE_SLOTS = {
    chat: '8727231235',
    image: '1928842419',
    video: '5386752023',
    modal: '3833997207',
    dashboard: '4073670359',
  };

  const clientId = adClientId || (import.meta.env.VITE_ADSENSE_CLIENT_ID as string | undefined) || ADSENSE_PUB_CLIENT;
  const specificSlotId = format === 'chat-response'
    ? ((import.meta.env.VITE_ADSENSE_SLOT_CHAT as string | undefined) || ADSENSE_SLOTS.chat)
    : format === 'video-wait' || placement?.includes('video')
    ? ((import.meta.env.VITE_ADSENSE_SLOT_VIDEO as string | undefined) || ADSENSE_SLOTS.video)
    : format === 'modal'
    ? ((import.meta.env.VITE_ADSENSE_SLOT_MODAL as string | undefined) || ADSENSE_SLOTS.modal)
    : placement?.includes('image')
    ? ((import.meta.env.VITE_ADSENSE_SLOT_IMAGE as string | undefined) || ADSENSE_SLOTS.image)
    : ((import.meta.env.VITE_ADSENSE_SLOT_DASHBOARD as string | undefined) || ADSENSE_SLOTS.dashboard);
  const defaultSlotId = (import.meta.env.VITE_ADSENSE_SLOT_CHAT as string | undefined) || ADSENSE_SLOTS.chat;
  const activeSlotId = adSlotId || specificSlotId || defaultSlotId;

  // Strict regex sanitization on client ID and slot ID against unexpected characters (anti-XSS/injection hardening)
  const safeClientId = /^[a-zA-Z0-9_-]+$/.test(clientId) ? clientId : ADSENSE_PUB_CLIENT;
  const safeSlotId = /^[0-9]+$/.test(activeSlotId) ? activeSlotId : defaultSlotId;

  // ─── TIER & ENV ELIGIBILITY (Computed before hooks so effects short-circuit cleanly) ───
  // Rule for Chat Response Ads:
  // - For Pro: ONLY show ads when the AI is thinking! (disappears during streaming and completed response)
  // - For Anonymous, Free, Starter: show when thinking -> continue streaming -> stay under Read/Copy/Export
  let isAllowedForTier = true;
  if (format === 'chat-response') {
    if (isPro && !isThinking) {
      isAllowedForTier = false;
    }
  } else {
    const allowPro = showForPro ?? false;
    const allowStarter = showForStarter ?? (format === 'modal');
    if (isPro && !allowPro) {
      isAllowedForTier = false;
    } else if (isStarter && !allowStarter) {
      isAllowedForTier = false;
    }
  }

  // Google AdSense does not serve ads on localhost or local loopback IPs
  const isLocalhost = typeof window !== 'undefined' && (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname.startsWith('192.168.') ||
    window.location.hostname.endsWith('.local')
  );

  const shouldMountAd = Boolean(safeClientId) && isAllowedForTier && !isLocalhost && !isUnfilled;

  // Keep the pending wrapper collapsed even if AdSense injects inline height/max-height before filling
  useAdSenseLayoutGuard(adRef, undefined, undefined, shouldMountAd && !isFilled);

  // Dynamically load Google AdSense script, push unit, and detect when ads fill vs remain unfilled
  useEffect(() => {
    if (!shouldMountAd || typeof window === 'undefined') return;
    let cancelled = false;

    if (!document.querySelector('script[src*="pagead2.googlesyndication.com"]')) {
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${safeClientId}`;
      script.crossOrigin = 'anonymous';
      document.head.appendChild(script);
    }

    const insElement = adRef.current?.querySelector('ins.adsbygoogle');
    if (!insElement) return;

    // Only reveal when AdSense explicitly marks data-ad-status="filled".
    // Do NOT treat a bare <iframe> as filled (AdSense inserts an empty measuring iframe first).
    const checkStatus = () => {
      if (cancelled) return true;
      const status = insElement.getAttribute('data-ad-status');
      if (status === 'unfilled' || status === 'unfill-optimized') {
        setIsUnfilled(true);
        setIsFilled(false);
        return true;
      }
      if (status === 'filled') {
        setIsFilled(true);
        setIsUnfilled(false);
        return true;
      }
      return false;
    };

    if (!insElement.getAttribute('data-adsbygoogle-status')) {
      try {
        const win = window as unknown as { adsbygoogle?: unknown[] };
        if (!Array.isArray(win.adsbygoogle)) {
          win.adsbygoogle = [];
        }
        win.adsbygoogle.push({});
      } catch {
        queueMicrotask(() => {
          if (!cancelled) setIsUnfilled(true);
        });
        return () => {
          cancelled = true;
        };
      }
    }

    if (checkStatus()) {
      return () => {
        cancelled = true;
      };
    }

    const observer = new MutationObserver(() => {
      if (checkStatus()) {
        observer.disconnect();
      }
    });

    observer.observe(insElement, {
      attributes: true,
      attributeFilter: ['data-ad-status'],
    });

    // Safety timeout: collapse if no ad fills within 4s (no inventory or ad blocker)
    const timer = setTimeout(() => {
      observer.disconnect();
      if (!checkStatus() && !cancelled) {
        setIsUnfilled(true);
      }
    }, 4000);

    return () => {
      cancelled = true;
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [shouldMountAd, safeClientId, safeSlotId]);

  // If tier-ineligible, localhost, or unfilled, DO NOT render anything
  if (!shouldMountAd) {
    return null;
  }

  // Format CSS class resolver supporting both hyphenated and camelCase keys
  const formatClass = (styles as Record<string, string>)[format] || '';

  return (
    <div
      ref={adRef}
      className={`${styles.adContainer} ${formatClass} ${isThinking ? styles.thinkingActive : ''} ${!isFilled ? styles.pending : styles.isLoaded} ${className}`}
      style={isFilled ? style : undefined}
      data-placement={placement}
    >
      {/* Header only shown once an ad is actually loaded and visible */}
      {isFilled && (
        <div className={styles.adHeader}>
          <div className={styles.badgeGroup}>
            <span className={styles.sponsoredBadge}>Sponsored</span>
            {isThinking && (
              <span className={styles.thinkingBadge}>
                <span className={styles.pulseDot} />
                AI Thinking
              </span>
            )}
          </div>
          <button
            type="button"
            className={styles.goAdFreeBtn}
            onClick={() => navigate('/pricing')}
            title="Go to pricing page to remove ads"
          >
            <Sparkles size={11} />
            <span>Go Ad-Free</span>
          </button>
          {onDismiss && (
            <button
              type="button"
              className={styles.dismissBtn}
              onClick={onDismiss}
              aria-label="Dismiss ad"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {/* Real Original Google AdSense Unit */}
      <ins
        className={`adsbygoogle ${styles.insTag}`}
        style={{ display: 'block', width: '100%' }}
        data-ad-client={safeClientId}
        data-ad-slot={safeSlotId}
        data-ad-format={format === 'rectangle' ? 'rectangle' : 'auto'}
        data-full-width-responsive="false"
      />
    </div>
  );
};

