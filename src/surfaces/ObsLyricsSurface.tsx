import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMediaSocket } from '../hooks/useMediaSocket';
import {
  formatObsLines,
  getObsBiblicalReference,
  getObsFontWeightCss,
  shouldShowObsOverlay,
} from '../utils/obsFormat';

export const ObsLyricsSurface: React.FC = () => {
  const urlKey = new URLSearchParams(window.location.search).get('key') || '';
  const [screenKey] = useState(urlKey);
  const { liveState, authError, backendError } = useMediaSocket('obs', screenKey);

  useEffect(() => {
    document.documentElement.classList.add('obs-transparent-root');
    document.body.classList.add('obs-transparent-root');
    return () => {
      document.documentElement.classList.remove('obs-transparent-root');
      document.body.classList.remove('obs-transparent-root');
    };
  }, []);

  if (authError) {
    const keySep = window.location.search ? '&' : '?';
    return (
      <div className="fixed bottom-4 left-4 rounded-lg bg-black/85 border border-red-500/40 px-4 py-2 text-xs text-red-200">
        Autenticación de Transmisión: {authError} (agrega {keySep}key=TU_CLAVE a la URL)
      </div>
    );
  }

  if (!liveState) {
    if (backendError) {
      return (
        <div className="fixed bottom-4 left-4 max-w-lg rounded-lg bg-black/85 border border-amber-500/40 px-4 py-2.5 text-xs text-amber-200 pointer-events-none">
          Capa OBS sin servidor en vivo: {backendError}
        </div>
      );
    }
    return null;
  }

  const { obs, projection } = liveState;
  const style = obs.style;
  const shouldHide = !shouldShowObsOverlay(projection, obs.visible);
  const lineMode = style.lineMode || '2-lines';
  const formattedText = formatObsLines(projection.content, lineMode);
  const biblicalReference = getObsBiblicalReference(projection, style.showReference);

  const posClasses =
    style.position === 'lower-third'
      ? 'items-end justify-center pb-10 md:pb-12'
      : style.position === 'top-banner'
      ? 'items-start justify-center pt-8 md:pt-10'
      : 'items-center justify-center';

  const hexToRgba = (hex: string, alpha: number) => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return `rgba(11, 15, 23, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  const getMotion = () => {
    if (style.animation === 'none') {
      return {
        initial: { opacity: 1 },
        animate: { opacity: 1 },
        exit: { opacity: 1 },
        transition: { duration: 0 },
      };
    }
    if (style.animation === 'slide-up') {
      return {
        initial: { opacity: 0, y: 20 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -14 },
        transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
      };
    }
    if (style.animation === 'blur') {
      return {
        initial: { opacity: 0, filter: 'blur(8px)', scale: 0.97 },
        animate: { opacity: 1, filter: 'blur(0px)', scale: 1 },
        exit: { opacity: 0, filter: 'blur(8px)', scale: 0.97 },
        transition: { duration: 0.28, ease: 'easeOut' as const },
      };
    }
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.25, ease: 'easeOut' as const },
    };
  };

  const anim = getMotion();
  const overlayKey = `${projection.itemType || ''}-${projection.itemId || ''}-${projection.slideIndex}-${formattedText}-${biblicalReference}`;

  return (
    <div className={`fixed inset-0 pointer-events-none flex px-6 md:px-10 ${posClasses}`}>
      <AnimatePresence mode="wait">
        {!shouldHide && (
          <motion.div
            key={overlayKey}
            initial={anim.initial}
            animate={anim.animate}
            exit={anim.exit}
            transition={anim.transition}
            className="max-w-5xl w-full text-center rounded-xl px-7 md:px-9 py-4 md:py-5"
            style={{
              backgroundColor:
                (style.bgOpacity ?? 0.72) <= 0
                  ? 'transparent'
                  : hexToRgba(style.bgColor || '#0B0F17', style.bgOpacity ?? 0.72),
              borderBottom: style.showAccentLine
                ? `3px solid ${style.accentColor || '#06B6D4'}`
                : 'none',
              fontFamily: style.fontFamily || 'Outfit',
            }}
          >
            <p
              className={`leading-snug whitespace-pre-line text-balance ${
                lineMode === '2-lines' ? 'line-clamp-2' : ''
              }`}
              style={{
                fontSize: `${style.fontSize || 34}px`,
                fontWeight: getObsFontWeightCss(style.fontWeight),
                fontStyle: style.fontStyle || 'normal',
                textTransform: style.textTransform || 'none',
                color: style.textColor || '#F8FAFC',
                textShadow: style.textShadow ? '0 2px 14px rgba(0,0,0,0.85)' : 'none',
              }}
            >
              {formattedText}
            </p>

            {biblicalReference && (
              <div
                className="mt-2 text-sm font-semibold tracking-wide"
                style={{ color: style.accentColor || '#06B6D4' }}
              >
                {biblicalReference}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
