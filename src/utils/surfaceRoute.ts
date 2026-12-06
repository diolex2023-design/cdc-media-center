export type AppSurface = 'operator' | 'projection' | 'obs' | 'stage' | 'audio-secondary';

export function resolveActiveSurface(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
  search = typeof window !== 'undefined' ? window.location.search : '',
  hash = typeof window !== 'undefined' ? window.location.hash : ''
): AppSurface {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search || '');
  const screenParam = (params.get('screen') || '').trim().toLowerCase();
  const cleanHash = (hash || '')
    .replace(/^#\/?/, '')
    .split('?')[0]
    .replace(/\/+$/, '')
    .toLowerCase();

  if (screenParam === 'projection' || cleanPath === '/projection' || cleanHash === 'projection') {
    return 'projection';
  }
  if (
    screenParam === 'obs' ||
    screenParam === 'obs-lyrics' ||
    cleanPath === '/obs/lyrics' ||
    cleanHash === 'obs/lyrics' ||
    cleanHash === 'obs'
  ) {
    return 'obs';
  }
  if (screenParam === 'stage' || cleanPath === '/stage' || cleanHash === 'stage') {
    return 'stage';
  }
  if (
    screenParam === 'audio-secondary' ||
    cleanPath === '/audio/secondary' ||
    cleanHash === 'audio/secondary'
  ) {
    return 'audio-secondary';
  }
  return 'operator';
}

export function isBroadcastOutputSurface(surface: AppSurface): boolean {
  return surface === 'projection' || surface === 'obs' || surface === 'stage';
}

export function getSurfaceHref(surface: Exclude<AppSurface, 'operator'>): string {
  if (typeof window === 'undefined') {
    return `/?screen=${surface}`;
  }
  const url = new URL(window.location.href);
  url.pathname = '/';
  url.hash = '';
  url.searchParams.set('screen', surface);
  return `${url.pathname}${url.search}`;
}

export function getSurfaceAbsoluteUrl(surface: Exclude<AppSurface, 'operator'>): string {
  if (typeof window === 'undefined') {
    return `/?screen=${surface}`;
  }
  const url = new URL(window.location.href);
  url.pathname = '/';
  url.hash = '';
  url.searchParams.set('screen', surface);
  return url.toString();
}

export function getOperatorHomeHref(): string {
  if (typeof window === 'undefined') {
    return '/';
  }
  const url = new URL(window.location.href);
  url.pathname = '/';
  url.hash = '';
  url.searchParams.delete('screen');
  return `${url.pathname}${url.search}`;
}
