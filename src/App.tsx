/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/PWAInstallButton';
import { ThemeProvider } from './context/ThemeContext';
import { preloadActiveBundledBible } from './services/bibleCache';
import { resolveActiveSurface, type AppSurface } from './utils/surfaceRoute';

const OperatorConsole = lazy(() =>
  import('./surfaces/OperatorConsole').then((m) => ({ default: m.OperatorConsole }))
);
const ProjectionSurface = lazy(() =>
  import('./surfaces/ProjectionSurface').then((m) => ({ default: m.ProjectionSurface }))
);
const ObsLyricsSurface = lazy(() =>
  import('./surfaces/ObsLyricsSurface').then((m) => ({ default: m.ObsLyricsSurface }))
);
const StageDisplaySurface = lazy(() =>
  import('./surfaces/StageDisplaySurface').then((m) => ({ default: m.StageDisplaySurface }))
);
const SecondaryAudioSurface = lazy(() =>
  import('./surfaces/SecondaryAudioSurface').then((m) => ({ default: m.SecondaryAudioSurface }))
);

const SurfaceFallback = () => (
  <div className="min-h-screen bg-[#070B12] flex items-center justify-center text-slate-400 text-sm">
    Cargando superficie...
  </div>
);

export default function App() {
  const [surface, setSurface] = useState<AppSurface>(() => resolveActiveSurface());

  useEffect(() => {
    if (surface === 'operator') {
      preloadActiveBundledBible();
    }
  }, [surface]);

  useEffect(() => {
    const syncSurface = () => setSurface(resolveActiveSurface());
    window.addEventListener('popstate', syncSurface);
    window.addEventListener('hashchange', syncSurface);
    return () => {
      window.removeEventListener('popstate', syncSurface);
      window.removeEventListener('hashchange', syncSurface);
    };
  }, []);

  const renderSurface = () => {
    if (surface === 'projection') {
      return <ProjectionSurface />;
    }
    if (surface === 'obs') {
      return <ObsLyricsSurface />;
    }
    if (surface === 'stage') {
      return <StageDisplaySurface />;
    }
    if (surface === 'audio-secondary') {
      return <SecondaryAudioSurface />;
    }

    return (
      <>
        <OperatorConsole />
        <OfflineBanner />
      </>
    );
  };

  return (
    <ErrorBoundary>
      <ThemeProvider surface={surface}>
        <Suspense fallback={<SurfaceFallback />}>{renderSurface()}</Suspense>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
