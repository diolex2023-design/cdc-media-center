/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useState } from 'react';
import { OfflineBanner } from './components/PWAInstallButton';
import { ThemeProvider } from './context/ThemeContext';
import { ObsLyricsSurface } from './surfaces/ObsLyricsSurface';
import { OperatorConsole } from './surfaces/OperatorConsole';
import { ProjectionSurface } from './surfaces/ProjectionSurface';
import { SecondaryAudioSurface } from './surfaces/SecondaryAudioSurface';
import { StageDisplaySurface } from './surfaces/StageDisplaySurface';

export default function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const renderSurface = () => {
    if (pathname === '/projection') {
      return <ProjectionSurface />;
    }
    if (pathname === '/obs/lyrics') {
      return <ObsLyricsSurface />;
    }
    if (pathname === '/stage') {
      return <StageDisplaySurface />;
    }
    if (pathname === '/audio/secondary') {
      return <SecondaryAudioSurface />;
    }

    return (
      <>
        <OperatorConsole />
        <OfflineBanner />
      </>
    );
  };

  return <ThemeProvider pathname={pathname}>{renderSurface()}</ThemeProvider>;
}
