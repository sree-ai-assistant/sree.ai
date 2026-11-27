/**
 * Monetag Production Script Loader & Zone Manager
 *
 * Securely loads Monetag In-Page Push and Vignette Banner script tags
 * with verified origin validation, duplicate prevention, and Pro-tier exemptions.
 */

interface MonetagZoneConfig {
  zoneId: string;
  scriptUrl: string;
}

export const MONETAG_ZONES: Record<'IN_PAGE_PUSH' | 'VIGNETTE', MonetagZoneConfig> = {
  IN_PAGE_PUSH: {
    zoneId: '12367332',
    scriptUrl: 'https://nap5k.com/tag.min.js',
  },
  VIGNETTE: {
    zoneId: '12367346',
    scriptUrl: 'https://n6wxm.com/vignette.min.js',
  },
};

// Whitelisted CDN script origins to prevent any malicious script injection
const ALLOWED_MONETAG_ORIGINS = ['https://nap5k.com/', 'https://n6wxm.com/'];

// In-memory set of currently injected zone IDs to prevent duplicates
const injectedZones = new Set<string>();

/**
 * Checks if the current environment is localhost or development
 */
export function isLocalhostEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('192.168.') ||
    host.endsWith('.local')
  );
}

/**
 * Determines whether Monetag ads should be served in the current environment.
 * - In Production (sreeai.qzz.io / app.sreeai.qzz.io): Always true (subject to Pro user check)
 * - In Development (localhost): Only true if VITE_ENABLE_MONETAG_IN_DEV === 'true'
 */
export function shouldServeMonetagAds(): boolean {
  if (typeof window === 'undefined') return false;

  const isLocal = isLocalhostEnv();
  if (isLocal) {
    const isDevAllowed = import.meta.env.VITE_ENABLE_MONETAG_IN_DEV === 'true';
    return isDevAllowed;
  }

  return true;
}

/**
 * Injects a verified Monetag script into the DOM
 */
export function injectMonetagScript(zoneId: string, scriptUrl: string): HTMLScriptElement | null {
  if (typeof document === 'undefined') return null;

  // Environment policy check: suppress on localhost unless VITE_ENABLE_MONETAG_IN_DEV=true
  if (!shouldServeMonetagAds()) {
    return null;
  }

  // Origin verification
  const isAllowedOrigin = ALLOWED_MONETAG_ORIGINS.some((origin) => scriptUrl.startsWith(origin));
  if (!isAllowedOrigin) {
    console.error(`[Monetag Security] Blocked unverified script URL: ${scriptUrl}`);
    return null;
  }

  // Prevent duplicate script injection
  const existingScript = document.querySelector<HTMLScriptElement>(`script[data-zone="${zoneId}"]`);
  if (existingScript || injectedZones.has(zoneId)) {
    return existingScript;
  }

  try {
    const target = [document.documentElement, document.body].filter(Boolean).pop() || document.head;
    const script = target.appendChild(document.createElement('script'));
    script.dataset.zone = zoneId;
    script.src = scriptUrl;

    script.onload = () => {
      console.log(`%c[Monetag] Tag loaded successfully for zone ${zoneId} (${scriptUrl})`, 'color: #10b981; font-weight: bold;');
    };

    script.onerror = (err) => {
      console.error(`%c[Monetag] Tag failed to load for zone ${zoneId} (${scriptUrl}). Check adblocker or network:`, 'color: #ef4444; font-weight: bold;', err);
    };

    injectedZones.add(zoneId);
    return script;
  } catch (err) {
    console.warn(`[Monetag] Failed to inject tag for zone ${zoneId}:`, err);
    return null;
  }
}

/**
 * Completely purges all Monetag scripts and injected DOM nodes
 * (Triggered immediately when a user upgrades to Pro)
 */
export function purgeMonetagAds(): void {
  if (typeof document === 'undefined') return;

  // Remove injected script tags
  document.querySelectorAll('script[data-zone]').forEach((el) => {
    try {
      el.remove();
    } catch (_) {
      // Ignore removal errors
    }
  });

  // Remove injected Monetag DOM nodes if any exist
  document.querySelectorAll('[id*="monetag"], [class*="monetag"], div[id^="zone-"]').forEach((el) => {
    try {
      el.remove();
    } catch (_) {
      // Ignore removal errors
    }
  });

  injectedZones.clear();
}
