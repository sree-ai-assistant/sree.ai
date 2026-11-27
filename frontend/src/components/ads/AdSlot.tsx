import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store';
import styles from './AdSlot.module.css';
import { Sparkles } from 'lucide-react';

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

  // Dynamically load Google AdSense script, push unit, and detect when ads fill vs remain unfilled
  useEffect(() => {
    if (!safeClientId || typeof window === 'undefined') return;

    if (!document.querySelector('script[src*="pagead2.googlesyndication.com"]')) {
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${safeClientId}`;
      script.crossOrigin = 'anonymous';
      document.head.appendChild(script);
    }

    const insElement = adRef.current?.querySelector('ins.adsbygoogle');
    if (!insElement) return;

    if (!insElement.getAttribute('data-adsbygoogle-status')) {
      try {
        const adsbygoogle = (window as unknown as { adsbygoogle?: unknown[] }).adsbygoogle || [];
        adsbygoogle.push({});
      } catch {
        // Ads blocked or script failed - do not show anything
        setIsUnfilled(true);
        return;
      }
    }

    // Helper to evaluate whether an ad filled or was rejected by Google
    const checkStatus = () => {
      const status = insElement.getAttribute('data-ad-status');
      const hasIframe = Boolean(insElement.querySelector('iframe'));
      if (status === 'filled' || hasIframe) {
        setIsFilled(true);
        setIsUnfilled(false);
        return true;
      }
      if (status === 'unfilled') {
        setIsUnfilled(true);
        setIsFilled(false);
        return true;
      }
      return false;
    };

    if (checkStatus()) return;

    // Observe AdSense DOM mutations (iframe injection & data-ad-status attribute changes)
    const observer = new MutationObserver(() => {
      if (checkStatus()) {
        observer.disconnect();
      }
    });

    observer.observe(insElement, {
      attributes: true,
      attributeFilter: ['data-ad-status'],
      childList: true,
      subtree: true,
    });

    // Safety timeout: If after 2.5s no ad has filled (e.g. localhost, no inventory, or ad blocker), collapse completely
    const timer = setTimeout(() => {
      observer.disconnect();
      if (!checkStatus()) {
        setIsUnfilled(true);
      }
    }, 2500);

    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [clientId, activeSlotId, placement]);

  // ─── TIER LOGIC (Safe early returns after all React Hooks) ─────────────────
  // Rule for Chat Response Ads:
  // - For Pro: ONLY show ads when the AI is thinking! (disappears during streaming and completed response)
  // - For Anonymous, Free, Starter: show when thinking -> continue streaming -> stay under Read/Copy/Export
  if (format === 'chat-response') {
    if (isPro && !isThinking) {
      return null;
    }
  } else {
    // Standard ad slots (modals, dashboard, sidebars):
    // Pro never sees ads unless explicitly enabled for high-value modals / slots
    const allowPro = showForPro ?? false;
    if (isPro && !allowPro) {
      return null;
    }
    // Starter sees ads if explicitly enabled or in modal format
    const allowStarter = showForStarter ?? (format === 'modal');
    if (isStarter && !allowStarter) {
      return null;
    }
  }

  // Google AdSense does not serve ads on localhost or local loopback IPs
  const isLocalhost = typeof window !== 'undefined' && (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname.startsWith('192.168.') ||
    window.location.hostname.endsWith('.local')
  );

  // If on localhost or if there are no ads (unfilled, blocked, or unavailable), DO NOT show anything
  if (isLocalhost || isUnfilled) {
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
        style={{ display: 'block' }}
        data-ad-client={safeClientId}
        data-ad-slot={safeSlotId}
        data-ad-format={format === 'rectangle' ? 'rectangle' : 'auto'}
        data-full-width-responsive="true"
      />
    </div>
  );
};

