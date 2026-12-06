import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../services/api';
import { isBroadcastOutputSurface, resolveActiveSurface, type AppSurface } from '../utils/surfaceRoute';
import type { UiTheme } from '../../shared/types';

const THEME_CACHE_KEY = 'cdc_ui_theme';

function normalizeTheme(value: unknown): UiTheme {
  if (value === 'minimalist' || value === 'colorful') return value;
  return 'original';
}

interface ThemeContextValue {
  uiTheme: UiTheme;
  isMinimalist: boolean;
  isColorful: boolean;
  savingTheme: boolean;
  themeError: string;
  setUiThemeLocal: (theme: UiTheme) => void;
  setThemeSuspended: (suspended: boolean) => void;
  changeUiTheme: (theme: UiTheme) => Promise<boolean>;
}

const ThemeContext = createContext<ThemeContextValue>({
  uiTheme: 'original',
  isMinimalist: false,
  isColorful: false,
  savingTheme: false,
  themeError: '',
  setUiThemeLocal: () => {},
  setThemeSuspended: () => {},
  changeUiTheme: async () => false,
});

function readCachedTheme(): UiTheme {
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_CACHE_KEY));
  } catch {
    return 'original';
  }
}

function writeCachedTheme(theme: UiTheme) {
  try {
    window.localStorage.setItem(THEME_CACHE_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export const ThemeProvider: React.FC<{
  surface?: AppSurface;
  pathname?: string;
  children: React.ReactNode;
}> = ({ surface, pathname, children }) => {
  const [uiTheme, setUiTheme] = useState<UiTheme>(() => readCachedTheme());
  const [themeSuspended, setThemeSuspended] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [themeError, setThemeError] = useState('');

  const activeSurface = surface ?? resolveActiveSurface(pathname);
  const isBroadcastOutput = isBroadcastOutputSurface(activeSurface);

  useEffect(() => {
    const root = document.documentElement;
    if (isBroadcastOutput) {
      root.removeAttribute('data-ui-theme');
      return;
    }
    root.setAttribute('data-ui-theme', themeSuspended ? 'original' : uiTheme);
  }, [uiTheme, themeSuspended, isBroadcastOutput]);

  useEffect(() => {
    let active = true;
    apiFetch<{ uiTheme?: UiTheme }>('/api/auth/bootstrap-status')
      .then((res) => {
        if (!active || !res?.uiTheme) return;
        const normalized = normalizeTheme(res.uiTheme);
        setUiTheme(normalized);
        writeCachedTheme(normalized);
      })
      .catch(() => {});

    const onWsTheme = (ev: Event) => {
      const raw = (ev as CustomEvent<UiTheme>).detail;
      if (raw === 'minimalist' || raw === 'colorful' || raw === 'original') {
        setUiTheme(raw);
        writeCachedTheme(raw);
      }
    };
    window.addEventListener('cdc-ui-theme', onWsTheme);
    return () => {
      active = false;
      window.removeEventListener('cdc-ui-theme', onWsTheme);
    };
  }, []);

  const setUiThemeLocal = useCallback((theme: UiTheme) => {
    const normalized = normalizeTheme(theme);
    setUiTheme(normalized);
    writeCachedTheme(normalized);
  }, []);

  const changeUiTheme = useCallback(
    async (nextTheme: UiTheme): Promise<boolean> => {
      const previousTheme = uiTheme;
      const normalized = normalizeTheme(nextTheme);
      setThemeError('');
      setUiTheme(normalized);
      writeCachedTheme(normalized);
      setSavingTheme(true);
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ settings: { ui_theme: normalized } }),
        });
        return true;
      } catch (err: any) {
        setUiTheme(previousTheme);
        writeCachedTheme(previousTheme);
        setThemeError(err?.message || 'No se pudo guardar la apariencia en el servidor.');
        return false;
      } finally {
        setSavingTheme(false);
      }
    },
    [uiTheme]
  );

  return (
    <ThemeContext.Provider
      value={{
        uiTheme,
        isMinimalist: !themeSuspended && uiTheme === 'minimalist',
        isColorful: !themeSuspended && uiTheme === 'colorful',
        savingTheme,
        themeError,
        setUiThemeLocal,
        setThemeSuspended,
        changeUiTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useAppTheme() {
  return useContext(ThemeContext);
}
