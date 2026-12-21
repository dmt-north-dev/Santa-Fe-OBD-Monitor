import { useEffect, useRef } from 'react';
import type { CameraAlertLevel } from '../../utils/cameraBridge';
import {
  createOverspeedMotionState,
  isOverspeedMotionActive,
  isReducedOverspeedSettled,
  overspeedCardFillOpacity,
  stepOverspeedMotion,
} from '../../utils/overspeedMotion';

interface OverspeedCardFillProps {
  level: CameraAlertLevel;
  excessKmh: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function OverspeedCardFill({ level, excessKmh }: OverspeedCardFillProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const motionRef = useRef(createOverspeedMotionState());
  const inputRef = useRef({ level, excessKmh });
  inputRef.current = { level, excessKmh };
  const rafIdRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const tickRef = useRef<(now: number) => void>(() => undefined);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      const dtSec =
        lastFrameRef.current === null ? 1 / 60 : (now - lastFrameRef.current) / 1000;
      lastFrameRef.current = now;
      const current = inputRef.current;
      const reducedMotion = prefersReducedMotion();
      const out = stepOverspeedMotion(motionRef.current, {
        dtSec,
        level: current.level,
        excessKmh: current.excessKmh,
        reducedMotion,
      });
      layer.style.opacity = overspeedCardFillOpacity(out).toFixed(4);
      const keepRunning = reducedMotion
        ? !isReducedOverspeedSettled(
            motionRef.current,
            current.excessKmh,
            current.level,
          ) && (current.level === 'overspeed' || isOverspeedMotionActive(out))
        : current.level === 'overspeed' || isOverspeedMotionActive(out);
      if (keepRunning) {
        rafIdRef.current = window.requestAnimationFrame(tick);
      } else {
        rafIdRef.current = null;
        lastFrameRef.current = null;
      }
    };

    tickRef.current = tick;
    lastFrameRef.current = null;
    rafIdRef.current = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (rafIdRef.current !== null) return;
    lastFrameRef.current = null;
    rafIdRef.current = window.requestAnimationFrame(tickRef.current);
  }, [level, excessKmh]);

  return (
    <div
      ref={layerRef}
      className="overspeed-card-fill"
      aria-hidden="true"
    />
  );
}
