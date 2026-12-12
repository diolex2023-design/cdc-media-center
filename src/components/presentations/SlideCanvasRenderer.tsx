import React, { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { resolveAssetUrl } from '../../services/api';
import { isVideoAssetUrl } from '../../../shared/mediaSanitizers';
import { ResolvedMediaBackdrop, ResolvedMediaImg } from '../MediaUploadFeedback';
import type {
  SlideCanvasData,
  SlideElement,
  SlideImageElement,
  SlideShapeElement,
  SlideTextElement,
} from '../../../shared/types';

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface SlideCanvasRendererProps {
  canvas: SlideCanvasData;
  interactive?: boolean;
  selectedId?: string | null;
  editingTextId?: string | null;
  onSelectElement?: (id: string | null) => void;
  onDoubleClickElement?: (el: SlideElement) => void;
  onChangeElement?: (id: string, patch: Partial<SlideElement>, commit?: boolean) => void;
  onCommitEditingText?: (id: string, text: string) => void;
  className?: string;
}

const LOGICAL_W = 1920;
const LOGICAL_H = 1080;

export const SlideCanvasRenderer: React.FC<SlideCanvasRendererProps> = ({
  canvas,
  interactive = false,
  selectedId = null,
  editingTextId = null,
  onSelectElement,
  onDoubleClickElement,
  onChangeElement,
  onCommitEditingText,
  className = '',
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [snapLines, setSnapLines] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const dragRef = useRef<{
    mode: 'move' | 'resize';
    handle?: ResizeHandle;
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    keepAspect: boolean;
  } | null>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const updateScale = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(w / LOGICAL_W);
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!interactive) return;

    const handlePointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || !onChangeElement) return;
      const dx = (e.clientX - d.startClientX) / Math.max(0.05, scale);
      const dy = (e.clientY - d.startClientY) / Math.max(0.05, scale);

      if (d.mode === 'move') {
        let nextX = Math.round(d.origX + dx);
        let nextY = Math.round(d.origY + dy);

        // Snap gently to slide center (960, 540)
        const centerX = nextX + d.origW / 2;
        const centerY = nextY + d.origH / 2;
        let snapX = false;
        let snapY = false;
        if (Math.abs(centerX - LOGICAL_W / 2) < 18) {
          nextX = Math.round(LOGICAL_W / 2 - d.origW / 2);
          snapX = true;
        }
        if (Math.abs(centerY - LOGICAL_H / 2) < 18) {
          nextY = Math.round(LOGICAL_H / 2 - d.origH / 2);
          snapY = true;
        }
        setSnapLines({ x: snapX, y: snapY });
        onChangeElement(d.id, { x: nextX, y: nextY }, false);
      } else if (d.mode === 'resize' && d.handle) {
        let x = d.origX;
        let y = d.origY;
        let w = d.origW;
        let h = d.origH;
        const minSize = 24;

        if (d.handle.includes('e')) w = Math.max(minSize, Math.round(d.origW + dx));
        if (d.handle.includes('s')) h = Math.max(minSize, Math.round(d.origH + dy));
        if (d.handle.includes('w')) {
          const newW = Math.max(minSize, Math.round(d.origW - dx));
          x = Math.round(d.origX + (d.origW - newW));
          w = newW;
        }
        if (d.handle.includes('n')) {
          const newH = Math.max(minSize, Math.round(d.origH - dy));
          y = Math.round(d.origY + (d.origH - newH));
          h = newH;
        }
        if (d.keepAspect && d.origH > 0 && d.handle.length === 2 && e.shiftKey) {
          const ratio = d.origW / d.origH;
          h = Math.max(minSize, Math.round(w / ratio));
        }
        onChangeElement(d.id, { x, y, width: w, height: h }, false);
      }
    };

    const handlePointerUp = () => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      setSnapLines({ x: false, y: false });
      const el = canvas.elements.find((item) => item.id === d.id);
      if (el && onChangeElement) {
        onChangeElement(
          d.id,
          { x: el.x, y: el.y, width: el.width, height: el.height },
          true
        );
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [interactive, scale, canvas.elements, onChangeElement]);

  const sortedElements = [...(canvas.elements || [])]
    .filter((el) => el.visible !== false)
    .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));

  const bg = canvas.background || { type: 'color', color: '#090D16' };
  const overlayDarkness = Math.min(90, Math.max(0, bg.overlayDarkness ?? 0));

  const bgStyle: React.CSSProperties =
    bg.type === 'gradient'
      ? {
          backgroundImage: `linear-gradient(${bg.gradientAngle ?? 135}deg, ${
            bg.gradientFrom || '#081635'
          }, ${bg.gradientTo || '#13203A'})`,
        }
      : {
          backgroundColor: bg.color || '#090D16',
        };

  const startMove = (e: React.PointerEvent, el: SlideElement) => {
    if (!interactive) return;
    e.stopPropagation();
    onSelectElement?.(el.id);
    if (el.locked || editingTextId === el.id) return;
    dragRef.current = {
      mode: 'move',
      id: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.width,
      origH: el.height,
      keepAspect: el.type === 'image',
    };
  };

  const startResize = (e: React.PointerEvent, el: SlideElement, handle: ResizeHandle) => {
    if (!interactive || el.locked) return;
    e.stopPropagation();
    dragRef.current = {
      mode: 'resize',
      handle,
      id: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.width,
      origH: el.height,
      keepAspect: el.type === 'image',
    };
  };

  return (
    <div
      ref={wrapperRef}
      onPointerDown={() => {
        if (interactive) onSelectElement?.(null);
      }}
      className={`slide-canvas-stage relative w-full aspect-video overflow-hidden select-none ${className}`}
      style={{ backgroundColor: '#000000' }}
    >
      <div
        style={{
          width: LOGICAL_W,
          height: LOGICAL_H,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          position: 'relative',
          overflow: 'hidden',
          ...bgStyle,
        }}
      >
        {/* Background Image / Video Layer */}
        {(bg.type === 'video' || bg.type === 'image') && (bg.videoUrl || bg.imageUrl) && (
          <ResolvedMediaBackdrop
            src={resolveAssetUrl(bg.videoUrl || bg.imageUrl)}
            mediaType={
              bg.type === 'video' || isVideoAssetUrl(bg.videoUrl || bg.imageUrl) ? 'video' : 'image'
            }
            alt="Fondo de diapositiva"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Background Darkness Scrim */}
        {overlayDarkness > 0 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              backgroundColor: `rgba(0, 0, 0, ${overlayDarkness / 100})`,
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Smart Center Alignment Snap Guides */}
        {interactive && snapLines.x && (
          <div
            style={{
              position: 'absolute',
              left: LOGICAL_W / 2 - 1,
              top: 0,
              width: 2,
              height: LOGICAL_H,
              backgroundColor: '#22D3EE',
              zIndex: 9998,
              pointerEvents: 'none',
            }}
          />
        )}
        {interactive && snapLines.y && (
          <div
            style={{
              position: 'absolute',
              top: LOGICAL_H / 2 - 1,
              left: 0,
              height: 2,
              width: LOGICAL_W,
              backgroundColor: '#22D3EE',
              zIndex: 9998,
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Ordered Elements */}
        {sortedElements.map((el) => {
          const isSelected = interactive && selectedId === el.id;
          const isEditing = interactive && editingTextId === el.id && el.type === 'text';

          const commonBoxStyle: React.CSSProperties = {
            position: 'absolute',
            left: el.x,
            top: el.y,
            width: el.width,
            height: el.height,
            opacity: el.opacity ?? 1,
            transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
            zIndex: el.zIndex ?? 1,
            cursor: interactive ? (el.locked ? 'not-allowed' : isEditing ? 'text' : 'move') : 'default',
            outline: isSelected ? '3px solid #22D3EE' : undefined,
            outlineOffset: isSelected ? '2px' : undefined,
          };

          if (el.type === 'shape') {
            const sh = el as SlideShapeElement;
            const radius =
              sh.shape === 'circle'
                ? '9999px'
                : sh.shape === 'pill-badge'
                ? '9999px'
                : `${sh.borderRadius ?? (sh.shape === 'round-rect' ? 24 : 0)}px`;
            return (
              <div
                key={el.id}
                onPointerDown={(e) => startMove(e, el)}
                style={{
                  ...commonBoxStyle,
                  backgroundColor: sh.fillColor,
                  border:
                    sh.borderWidth && sh.borderWidth > 0
                      ? `${sh.borderWidth}px solid ${sh.borderColor || '#FFFFFF'}`
                      : 'none',
                  borderRadius: radius,
                }}
              >
                {isSelected && !el.locked && renderHandles(el, startResize)}
                {isSelected && el.locked && renderLockBadge()}
              </div>
            );
          }

          if (el.type === 'image') {
            const imgEl = el as SlideImageElement;
            return (
              <div
                key={el.id}
                onPointerDown={(e) => startMove(e, el)}
                style={{
                  ...commonBoxStyle,
                  borderRadius: `${imgEl.borderRadius ?? 0}px`,
                  border:
                    imgEl.borderWidth && imgEl.borderWidth > 0
                      ? `${imgEl.borderWidth}px solid ${imgEl.borderColor || '#FFFFFF'}`
                      : 'none',
                  overflow: 'hidden',
                }}
              >
                <ResolvedMediaImg
                  src={resolveAssetUrl(imgEl.src)}
                  alt={imgEl.name || 'Imagen'}
                  draggable={false}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: imgEl.fit || 'contain',
                    pointerEvents: 'none',
                  }}
                />
                {isSelected && !el.locked && renderHandles(el, startResize)}
                {isSelected && el.locked && renderLockBadge()}
              </div>
            );
          }

          const txtEl = el as SlideTextElement;
          const weightMap = {
            normal: 400,
            semibold: 600,
            bold: 700,
            extrabold: 800,
          };
          const justifyContent =
            txtEl.verticalAlign === 'top'
              ? 'flex-start'
              : txtEl.verticalAlign === 'bottom'
              ? 'flex-end'
              : 'center';

          return (
            <div
              key={el.id}
              onPointerDown={(e) => startMove(e, el)}
              onDoubleClick={(e) => {
                if (!interactive || el.locked) return;
                e.stopPropagation();
                onDoubleClickElement?.(el);
              }}
              style={{
                ...commonBoxStyle,
                display: 'flex',
                flexDirection: 'column',
                justifyContent,
                backgroundColor: txtEl.backgroundColor || 'transparent',
                borderRadius: `${txtEl.borderRadius ?? 0}px`,
                padding: `${txtEl.padding ?? 16}px`,
                boxSizing: 'border-box',
              }}
            >
              {isEditing ? (
                <textarea
                  autoFocus
                  defaultValue={txtEl.text}
                  onPointerDown={(e) => e.stopPropagation()}
                  onBlur={(e) => onCommitEditingText?.(txtEl.id, e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      onCommitEditingText?.(txtEl.id, e.currentTarget.value);
                    }
                  }}
                  style={{
                    width: '100%',
                    height: '100%',
                    resize: 'none',
                    border: 'none',
                    outline: 'none',
                    background: 'transparent',
                    fontFamily: txtEl.fontFamily || 'Outfit',
                    fontSize: `${txtEl.fontSize}px`,
                    fontWeight: weightMap[txtEl.fontWeight || 'bold'],
                    fontStyle: txtEl.fontStyle || 'normal',
                    textAlign: txtEl.textAlign || 'center',
                    color: txtEl.color || '#FFFFFF',
                    lineHeight: txtEl.lineHeight ?? 1.2,
                    letterSpacing: txtEl.letterSpacing ? `${txtEl.letterSpacing}px` : undefined,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontFamily: txtEl.fontFamily || 'Outfit',
                    fontSize: `${txtEl.fontSize}px`,
                    fontWeight: weightMap[txtEl.fontWeight || 'bold'],
                    fontStyle: txtEl.fontStyle || 'normal',
                    textAlign: txtEl.textAlign || 'center',
                    color: txtEl.color || '#FFFFFF',
                    lineHeight: txtEl.lineHeight ?? 1.2,
                    letterSpacing: txtEl.letterSpacing ? `${txtEl.letterSpacing}px` : undefined,
                    textShadow:
                      txtEl.textShadow !== false
                        ? '0 6px 24px rgba(0,0,0,0.85), 0 2px 6px rgba(0,0,0,0.75)'
                        : undefined,
                  }}
                >
                  {txtEl.text || (interactive ? 'Doble clic para escribir' : '')}
                </div>
              )}

              {isSelected && !el.locked && !isEditing && renderHandles(el, startResize)}
              {isSelected && el.locked && renderLockBadge()}
            </div>
          );
        })}
      </div>
    </div>
  );
};

function renderLockBadge() {
  return (
    <div
      style={{
        position: 'absolute',
        top: -22,
        right: 0,
        backgroundColor: '#F59E0B',
        color: '#070B12',
        padding: '4px 10px',
        borderRadius: 6,
        fontSize: 18,
        fontWeight: 700,
        display: 'flex',
        alignItems: 'center',
        gap: 4,
      }}
    >
      <Lock style={{ width: 16, height: 16 }} />
      Bloqueado
    </div>
  );
}

function renderHandles(
  el: SlideElement,
  startResize: (e: React.PointerEvent, el: SlideElement, handle: ResizeHandle) => void
) {
  const handles: { pos: ResizeHandle; style: React.CSSProperties }[] = [
    { pos: 'nw', style: { top: -10, left: -10, cursor: 'nwse-resize' } },
    { pos: 'n', style: { top: -10, left: '50%', transform: 'translateX(-50%)', cursor: 'ns-resize' } },
    { pos: 'ne', style: { top: -10, right: -10, cursor: 'nesw-resize' } },
    { pos: 'e', style: { top: '50%', right: -10, transform: 'translateY(-50%)', cursor: 'ew-resize' } },
    { pos: 'se', style: { bottom: -10, right: -10, cursor: 'nwse-resize' } },
    { pos: 's', style: { bottom: -10, left: '50%', transform: 'translateX(-50%)', cursor: 'ns-resize' } },
    { pos: 'sw', style: { bottom: -10, left: -10, cursor: 'nesw-resize' } },
    { pos: 'w', style: { top: '50%', left: -10, transform: 'translateY(-50%)', cursor: 'ew-resize' } },
  ];

  return (
    <>
      {handles.map((h) => (
        <div
          key={h.pos}
          onPointerDown={(e) => startResize(e, el, h.pos)}
          style={{
            position: 'absolute',
            width: 20,
            height: 20,
            borderRadius: 4,
            backgroundColor: '#FFFFFF',
            border: '3px solid #06B6D4',
            zIndex: 9999,
            ...h.style,
          }}
        />
      ))}
    </>
  );
}
