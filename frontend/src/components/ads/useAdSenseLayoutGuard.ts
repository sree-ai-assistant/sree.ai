import { useEffect, type RefObject } from 'react';

const OVERRIDE_RULES: ReadonlyArray<readonly [string, ReadonlySet<string>]> = [
  ['height', new Set(['auto'])],
  ['min-height', new Set(['0', '0px', 'auto'])],
  ['max-height', new Set(['none'])],
  ['overflow', new Set(['visible'])],
  ['overflow-y', new Set(['visible'])],
];

/**
 * Strips inline overrides injected by Google AdSense (e.g. `height: auto !important`)
 * onto fixed-height/flex app shell containers without touching unrelated inline styles.
 */
export function stripAdSenseInlineOverrides(el: HTMLElement | null | undefined): boolean {
  if (!el?.style) return false;
  let changed = false;
  for (const [prop, blocked] of OVERRIDE_RULES) {
    const val = el.style.getPropertyValue(prop).trim().toLowerCase();
    if (blocked.has(val)) {
      el.style.removeProperty(prop);
      changed = true;
    }
  }
  return changed;
}

/**
 * Guards up to 3 layout elements from AdSense inline style mutations that break
 * internal scrolling and push chat chrome (model selector, input) off-screen.
 */
export function useAdSenseLayoutGuard(
  ref1: RefObject<HTMLElement | null>,
  ref2?: RefObject<HTMLElement | null>,
  ref3?: RefObject<HTMLElement | null>,
  enabled = true
): void {
  useEffect(() => {
    if (!enabled || typeof MutationObserver === 'undefined') return;

    const elements = [ref1.current, ref2?.current, ref3?.current].filter(
      (el): el is HTMLElement => el != null
    );
    if (elements.length === 0) return;

    const observeAll = (obs: MutationObserver) => {
      for (const el of elements) {
        obs.observe(el, { attributes: true, attributeFilter: ['style'] });
      }
    };

    for (const el of elements) stripAdSenseInlineOverrides(el);

    const observer = new MutationObserver((mutations) => {
      observer.disconnect();
      for (const mutation of mutations) {
        if (mutation.target instanceof HTMLElement) {
          stripAdSenseInlineOverrides(mutation.target);
        }
      }
      observeAll(observer);
    });

    observeAll(observer);
    return () => observer.disconnect();
  }, [ref1, ref2, ref3, enabled]);
}
