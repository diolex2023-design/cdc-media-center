export const SIDEBAR_PINNED_STORAGE_KEY = 'cdc_sidebar_pinned_v1';

export function loadSidebarPinnedPreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SIDEBAR_PINNED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveSidebarPinnedPreference(pinned: boolean): boolean {
  const next = Boolean(pinned);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SIDEBAR_PINNED_STORAGE_KEY, next ? 'true' : 'false');
    }
  } catch {
    // ignore storage errors
  }
  return next;
}
