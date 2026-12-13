import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LIVE_PANEL_LAYOUT,
  LIVE_PANEL_BOUNDS,
  LIVE_PANEL_LAYOUT_STORAGE_KEY,
  clampLivePanelLayout,
  clearLivePanelLayout,
  isLivePanelLayoutModified,
  loadLivePanelLayout,
  sanitizeLivePanelLayout,
  saveLivePanelLayout,
} from './livePanelLayout';

describe('livePanelLayout', () => {
  const originalLocalStorage = globalThis.localStorage;
  let store: Record<string, string> = {};

  beforeEach(() => {
    store = {};
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => (key in store ? store[key] : null),
        setItem: (key: string, value: string) => {
          store[key] = String(value);
        },
        removeItem: (key: string) => {
          delete store[key];
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it('sanitizes invalid or out-of-range dimensions safely', () => {
    expect(sanitizeLivePanelLayout(null)).toEqual(DEFAULT_LIVE_PANEL_LAYOUT);
    expect(sanitizeLivePanelLayout({ leftWidth: Number.NaN, rightWidth: 'bad' })).toEqual(
      DEFAULT_LIVE_PANEL_LAYOUT
    );
    expect(sanitizeLivePanelLayout({ leftWidth: 50, rightWidth: 999 })).toEqual({
      leftWidth: LIVE_PANEL_BOUNDS.minLeft,
      rightWidth: LIVE_PANEL_BOUNDS.maxRight,
    });
  });

  it('preserves user layout when container width easily fits center minimum', () => {
    const desired = { leftWidth: 320, rightWidth: 460 };
    expect(clampLivePanelLayout(desired, 1440)).toEqual(desired);
  });

  it('protects center Diapositivas minimum width on narrower desktop containers', () => {
    const desired = { leftWidth: 420, rightWidth: 560 };
    const clamped = clampLivePanelLayout(desired, 1100, 'balanced');
    const usedCenter =
      1100 - LIVE_PANEL_BOUNDS.splitterWidth * 2 - clamped.leftWidth - clamped.rightWidth;
    expect(usedCenter).toBeGreaterThanOrEqual(LIVE_PANEL_BOUNDS.minCenter);
    expect(clamped.leftWidth).toBeGreaterThanOrEqual(LIVE_PANEL_BOUNDS.minLeft);
    expect(clamped.rightWidth).toBeGreaterThanOrEqual(LIVE_PANEL_BOUNDS.minRight);
  });

  it('prioritizes the panel currently being dragged within available bounds', () => {
    const clampedLeft = clampLivePanelLayout({ leftWidth: 400, rightWidth: 420 }, 1050, 'left');
    expect(clampedLeft.leftWidth).toBe(400);
    expect(clampedLeft.rightWidth).toBeLessThanOrEqual(
      1050 - LIVE_PANEL_BOUNDS.splitterWidth * 2 - LIVE_PANEL_BOUNDS.minCenter - 400
    );

    const clampedRight = clampLivePanelLayout({ leftWidth: 320, rightWidth: 520 }, 1100, 'right');
    expect(clampedRight.rightWidth).toBe(520);
    expect(clampedRight.leftWidth).toBeLessThanOrEqual(
      1100 - LIVE_PANEL_BOUNDS.splitterWidth * 2 - LIVE_PANEL_BOUNDS.minCenter - 520
    );

    const cappedAt1050 = clampLivePanelLayout({ leftWidth: 320, rightWidth: 540 }, 1050, 'right');
    expect(cappedAt1050.rightWidth).toBe(
      1050 - LIVE_PANEL_BOUNDS.splitterWidth * 2 - LIVE_PANEL_BOUNDS.minCenter - LIVE_PANEL_BOUNDS.minLeft
    );
    expect(cappedAt1050.leftWidth).toBe(LIVE_PANEL_BOUNDS.minLeft);
  });

  it('persists, loads, detects modifications, and clears localStorage state', () => {
    expect(loadLivePanelLayout()).toEqual(DEFAULT_LIVE_PANEL_LAYOUT);
    expect(isLivePanelLayoutModified(DEFAULT_LIVE_PANEL_LAYOUT)).toBe(false);

    saveLivePanelLayout({ leftWidth: 310, rightWidth: 440 });
    expect(JSON.parse(store[LIVE_PANEL_LAYOUT_STORAGE_KEY])).toEqual({
      leftWidth: 310,
      rightWidth: 440,
    });
    expect(loadLivePanelLayout()).toEqual({ leftWidth: 310, rightWidth: 440 });
    expect(isLivePanelLayoutModified(loadLivePanelLayout())).toBe(true);

    const reset = clearLivePanelLayout();
    expect(reset).toEqual(DEFAULT_LIVE_PANEL_LAYOUT);
    expect(store[LIVE_PANEL_LAYOUT_STORAGE_KEY]).toBeUndefined();
  });
});
