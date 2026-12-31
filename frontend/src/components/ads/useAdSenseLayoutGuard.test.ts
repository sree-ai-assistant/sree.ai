import { describe, it, expect } from 'vitest';
import { stripAdSenseInlineOverrides } from './useAdSenseLayoutGuard';

function createMockElement(initial: Record<string, string>): {
  el: HTMLElement;
  styles: Map<string, string>;
} {
  const styles = new Map<string, string>(Object.entries(initial));
  const el = {
    style: {
      getPropertyValue: (prop: string) => styles.get(prop) ?? '',
      removeProperty: (prop: string) => {
        const prev = styles.get(prop) ?? '';
        styles.delete(prop);
        return prev;
      },
    },
  } as unknown as HTMLElement;
  return { el, styles };
}

describe('stripAdSenseInlineOverrides', () => {
  it('removes AdSense height: auto and min-height: 0px overrides', () => {
    const { el, styles } = createMockElement({
      height: 'auto',
      'min-height': '0px',
    });

    expect(stripAdSenseInlineOverrides(el)).toBe(true);
    expect(styles.has('height')).toBe(false);
    expect(styles.has('min-height')).toBe(false);
  });

  it('removes max-height: none and overflow/overflow-y: visible case-insensitively', () => {
    const { el, styles } = createMockElement({
      'max-height': ' NONE ',
      overflow: 'Visible',
      'overflow-y': 'visible',
      'min-height': '0',
    });

    expect(stripAdSenseInlineOverrides(el)).toBe(true);
    expect(styles.size).toBe(0);
  });

  it('preserves unrelated and legitimate layout inline styles', () => {
    const { el, styles } = createMockElement({
      height: '400px',
      'min-height': '200px',
      'max-height': '600px',
      overflow: 'hidden',
      'overflow-y': 'auto',
      transform: 'translateX(12px)',
    });

    expect(stripAdSenseInlineOverrides(el)).toBe(false);
    expect(styles.get('height')).toBe('400px');
    expect(styles.get('min-height')).toBe('200px');
    expect(styles.get('max-height')).toBe('600px');
    expect(styles.get('overflow')).toBe('hidden');
    expect(styles.get('overflow-y')).toBe('auto');
    expect(styles.get('transform')).toBe('translateX(12px)');
  });

  it('removes only AdSense overrides when mixed with Framer Motion styles', () => {
    const { el, styles } = createMockElement({
      height: 'auto',
      'min-height': 'auto',
      transform: 'scale(1)',
      opacity: '1',
    });

    expect(stripAdSenseInlineOverrides(el)).toBe(true);
    expect(styles.has('height')).toBe(false);
    expect(styles.has('min-height')).toBe(false);
    expect(styles.get('transform')).toBe('scale(1)');
    expect(styles.get('opacity')).toBe('1');
  });

  it('safely ignores null and undefined elements', () => {
    expect(stripAdSenseInlineOverrides(null)).toBe(false);
    expect(stripAdSenseInlineOverrides(undefined)).toBe(false);
  });
});
