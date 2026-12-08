/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/PWAInstallButton';
import { ThemeProvider } from './context/ThemeContext';
import { preloadAllBundledBibles } from './services/bibleCache';
import { ObsLyricsSurface } from './surfaces/ObsLyricsSurface';
import { OperatorConsole } from './surfaces/OperatorConsole';
import { ProjectionSurface } from './surfaces/ProjectionSurface';
import { SecondaryAudioSurface } from './surfaces/SecondaryAudioSurface';
import { StageDisplaySurface } from './surfaces/StageDisplaySurface';
import { resolveActiveSurface, type AppSurface } from './utils/surfaceRoute';

export default function App() {
  const [surface, setSurface] = useState<AppSurface>(() => resolveActiveSurface());

  useEffect(() => {
    if (surface === 'operator') {
      preloadAllBundledBibles();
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
      <ThemeProvider surface={surface}>{renderSurface()}</ThemeProvider>
    </ErrorBoundary>
  );
}
