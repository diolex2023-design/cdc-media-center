import React, { useEffect, useRef, useState } from 'react';

interface LivePanelSplitterProps {
  label: string;
  currentValue: number;
  minValue: number;
  maxValue: number;
  /** Direction multiplier: +1 when dragging right expands the panel (left panel), -1 when dragging left expands it (right panel). */
  deltaSign?: 1 | -1;
  onResize: (nextValue: number, commit: boolean) => void;
  onReset: () => void;
}

export const LivePanelSplitter: React.FC<LivePanelSplitterProps> = ({
  label,
  currentValue,
  minValue,
  maxValue,
  deltaSign = 1,
  onResize,
  onReset,
}) => {
  const [dragging, setDragging] = useState(false);
  const dragSessionRef = useRef<{
    startX: number;
    startValue: number;
    latestValue: number;
  } | null>(null);

  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  useEffect(() => {
    if (!dragging) return;

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    const handlePointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;
      const deltaX = (e.clientX - session.startX) * deltaSign;
      const next = Math.round(session.startValue + deltaX);
      session.latestValue = next;
      onResizeRef.current(next, false);
    };

    const finishDrag = () => {
      const session = dragSessionRef.current;
      dragSessionRef.current = null;
      setDragging(false);
      if (session) {
        onResizeRef.current(session.latestValue, true);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);

    return () => {
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [dragging, deltaSign]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragSessionRef.current = {
      startX: e.clientX,
      startValue: currentValue,
      latestValue: currentValue,
    };
    setDragging(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 16;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onResize(currentValue - step * deltaSign, true);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onResize(currentValue + step * deltaSign, true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onResize(minValue, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      onResize(maxValue, true);
    }
  };

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={minValue}
        aria-valuemax={maxValue}
        aria-valuenow={currentValue}
        tabIndex={0}
        title={`${label} (arrastra o doble clic para restablecer)`}
        onPointerDown={handlePointerDown}
        onDoubleClick={(e) => {
          e.preventDefault();
          onReset();
        }}
        onKeyDown={handleKeyDown}
        className="hidden lg:flex w-3 self-stretch items-start justify-center cursor-col-resize select-none touch-none group relative focus:outline-none"
      >
        <div
          className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] rounded-full transition-colors ${
            dragging
              ? 'bg-cyan-400'
              : 'bg-transparent group-hover:bg-cyan-400/75 group-focus-visible:bg-cyan-400'
          }`}
        />
        <div
          className={`sticky top-[44vh] relative z-10 w-1 h-10 rounded-full transition-colors pointer-events-none ${
            dragging
              ? 'bg-cyan-400'
              : 'bg-[#1E2942] group-hover:bg-cyan-400 group-focus-visible:bg-cyan-400'
          }`}
        />
      </div>

      {/* Shield prevents video players or iframes from swallowing pointermove while dragging */}
      {dragging && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-50 cursor-col-resize select-none"
        />
      )}
    </>
  );
};
