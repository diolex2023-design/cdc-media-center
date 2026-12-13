import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SIDEBAR_PINNED_STORAGE_KEY,
  loadSidebarPinnedPreference,
  saveSidebarPinnedPreference,
} from './sidebarPreferences';

describe('sidebarPreferences', () => {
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
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it('defaults to auto-hide hover mode when no preference is stored', () => {
    expect(loadSidebarPinnedPreference()).toBe(false);
  });

  it('persists and loads pinned and auto-hide states reliably', () => {
    expect(saveSidebarPinnedPreference(true)).toBe(true);
    expect(store[SIDEBAR_PINNED_STORAGE_KEY]).toBe('true');
    expect(loadSidebarPinnedPreference()).toBe(true);

    expect(saveSidebarPinnedPreference(false)).toBe(false);
    expect(store[SIDEBAR_PINNED_STORAGE_KEY]).toBe('false');
    expect(loadSidebarPinnedPreference()).toBe(false);
  });
});
