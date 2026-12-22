import { memo, useEffect, useRef } from 'react';

export type TrimGraphAccentLevel = 'ok' | 'warn' | 'crit' | 'neutral';

export interface FuelTrimGraphProps {
  history: readonly number[];
  accentLevel: TrimGraphAccentLevel;
  isLight: boolean;
  glowEnabled: boolean;
  ariaLabel: string;
  emptyLabel?: string;
}

export function getTrimGraphYMax(history: readonly number[]): number {
  let maxAbs = 0;
  for (const value of history) {
    if (Number.isFinite(value)) {
      maxAbs = Math.max(maxAbs, Math.abs(value));
    }
  }
  return maxAbs > 11.5 ? 25 : 15;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function levelToHex(level: TrimGraphAccentLevel, isLight: boolean): string {
  if (level === 'crit') return isLight ? '#e11d48' : '#fb7185';
  if (level === 'warn') return isLight ? '#c2610c' : '#f59e0b';
  if (level === 'ok') return isLight ? '#059669' : '#34d399';
  return '#64748b';
}

function formatSigned(value: number): string {
  const sign = value > 0.05 ? '+' : value < -0.05 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(1)}`;
}

function traceRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

interface PlotPoint {
  x: number;
  y: number;
  v: number;
}

function traceSmooth(
  ctx: CanvasRenderingContext2D,
  pts: PlotPoint[],
  moveToStart = true,
): void {
  if (moveToStart) ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

function drawTrimGraph(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  history: readonly number[],
  accentLevel: TrimGraphAccentLevel,
  isLight: boolean,
  glowEnabled: boolean,
  telemetryFont: string,
  emptyLabel: string,
): void {
  const padL = 33;
  const padR = 10;
  const padT = 8;
  const padB = 18;
  const plotW = Math.max(20, w - padL - padR);
  const plotH = Math.max(20, h - padT - padB);

  const yMax = getTrimGraphYMax(history);
  const yMin = -yMax;
  const valToY = (v: number): number =>
    padT + (1 - clamp((v - yMin) / (yMax - yMin), 0, 1)) * plotH;
  const yZero = valToY(0);

  // 1. Vertical time grid
  const gridCols = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)';
  const xLabelCol = isLight ? '#64748b' : '#7b8da6';
  ctx.strokeStyle = gridCols;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  const timeMarks: Array<{ frac: number; label: string; align: CanvasTextAlign }> = [
    { frac: 0, label: '−60 с', align: 'left' },
    { frac: 0.25, label: '−45', align: 'center' },
    { frac: 0.5, label: '−30 с', align: 'center' },
    { frac: 0.75, label: '−15', align: 'center' },
    { frac: 1, label: '0 с', align: 'right' },
  ];
  ctx.font = '600 9.5px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = xLabelCol;
  for (const mark of timeMarks) {
    const x = Math.round(padL + mark.frac * plotW) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.textAlign = mark.align;
    ctx.fillText(mark.label, padL + mark.frac * plotW, padT + plotH + 5);
  }

  // 2. ±5% emerald corridor
  const bandTop = valToY(5);
  const bandBot = valToY(-5);
  const bandGradient = ctx.createLinearGradient(0, bandTop, 0, bandBot);
  if (isLight) {
    bandGradient.addColorStop(0, 'rgba(5, 150, 105, 0.06)');
    bandGradient.addColorStop(0.5, 'rgba(5, 150, 105, 0.14)');
    bandGradient.addColorStop(1, 'rgba(5, 150, 105, 0.06)');
  } else {
    bandGradient.addColorStop(0, 'rgba(52, 211, 153, 0.05)');
    bandGradient.addColorStop(0.5, 'rgba(52, 211, 153, 0.13)');
    bandGradient.addColorStop(1, 'rgba(52, 211, 153, 0.05)');
  }
  ctx.fillStyle = bandGradient;
  ctx.fillRect(padL, bandTop, plotW, bandBot - bandTop);
  ctx.strokeStyle = isLight ? 'rgba(5, 150, 105, 0.34)' : 'rgba(52, 211, 153, 0.32)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, bandTop);
  ctx.lineTo(padL + plotW, bandTop);
  ctx.moveTo(padL, bandBot);
  ctx.lineTo(padL + plotW, bandBot);
  ctx.stroke();

  // 3. ±10% amber dashed guides
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = isLight ? 'rgba(217, 119, 6, 0.28)' : 'rgba(245, 158, 11, 0.24)';
  ctx.beginPath();
  for (const guide of [10, -10]) {
    const gy = valToY(guide);
    ctx.moveTo(padL, gy);
    ctx.lineTo(padL + plotW, gy);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // 4. Y ticks and zero axis
  ctx.font = '600 10px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const tick of [yMax, 0, yMin]) {
    const y = valToY(tick);
    const isZero = tick === 0;
    ctx.strokeStyle = isZero
      ? isLight
        ? 'rgba(15, 23, 42, 0.32)'
        : 'rgba(226, 232, 240, 0.34)'
      : isLight
        ? 'rgba(15, 23, 42, 0.09)'
        : 'rgba(148, 163, 184, 0.11)';
    ctx.lineWidth = isZero ? 1.25 : 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.fillStyle = isZero
      ? isLight
        ? '#0f172a'
        : '#cbd5e1'
      : isLight
        ? '#475569'
        : '#7b8da6';
    const label = tick > 0 ? `+${tick}` : tick < 0 ? `−${Math.abs(tick)}` : '0';
    ctx.fillText(label, padL - 6, y);
  }

  if (history.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 11.5px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emptyLabel, padL + plotW / 2, padT + plotH / 2);
    return;
  }

  const lineCol = levelToHex(accentLevel, isLight);
  const pts: PlotPoint[] = history.map((v, i) => ({
    x: padL + (i / Math.max(1, history.length - 1)) * plotW,
    y: valToY(v),
    v,
  }));
  const firstPt = pts[0];
  const lastPt = pts[pts.length - 1];

  // 5. Bipolar area fill from curve to zero axis
  ctx.beginPath();
  ctx.moveTo(firstPt.x, yZero);
  ctx.lineTo(firstPt.x, firstPt.y);
  traceSmooth(ctx, pts, false);
  ctx.lineTo(lastPt.x, yZero);
  ctx.closePath();
  const areaGradient = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  const peakAlpha = isLight ? 0.24 : 0.3;
  areaGradient.addColorStop(0, hexToRgba(lineCol, peakAlpha));
  areaGradient.addColorStop(0.5, hexToRgba(lineCol, 0.03));
  areaGradient.addColorStop(1, hexToRgba(lineCol, peakAlpha));
  ctx.fillStyle = areaGradient;
  ctx.fill();

  // 6. Live tracking hairline
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = hexToRgba(lineCol, isLight ? 0.36 : 0.38);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, lastPt.y);
  ctx.lineTo(lastPt.x, lastPt.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // 7. Curve (optional light optical halo in dark theme only)
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (!isLight && glowEnabled) {
    ctx.beginPath();
    traceSmooth(ctx, pts);
    ctx.strokeStyle = hexToRgba(lineCol, 0.16);
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.beginPath();
    traceSmooth(ctx, pts);
    ctx.strokeStyle = hexToRgba(lineCol, 0.3);
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }
  ctx.beginPath();
  traceSmooth(ctx, pts);
  ctx.strokeStyle = lineCol;
  ctx.lineWidth = 2.1;
  ctx.stroke();

  // 8. End dot beacon
  ctx.beginPath();
  ctx.arc(lastPt.x, lastPt.y, 7.5, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(lineCol, isLight ? 0.18 : 0.24);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lastPt.x, lastPt.y, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = lineCol;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lastPt.x, lastPt.y, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // 9. Current value pill
  const pillText = `${formatSigned(lastPt.v)}%`;
  ctx.font = `700 10px ${telemetryFont}`;
  const textW = ctx.measureText(pillText).width;
  const pillW = textW + 12;
  const pillH = 16;
  const pillX = padL + plotW - pillW - 2;
  const pillY = padT + 2;
  traceRoundRect(ctx, pillX, pillY, pillW, pillH, 999);
  ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.90)' : 'rgba(13, 19, 32, 0.88)';
  ctx.fill();
  ctx.strokeStyle = hexToRgba(lineCol, 0.55);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = lineCol;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
}

export const FuelTrimGraph = memo(function FuelTrimGraph({
  history,
  accentLevel,
  isLight,
  glowEnabled,
  ariaLabel,
  emptyLabel = 'Нет данных ЭБУ',
}: FuelTrimGraphProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderRef = useRef<() => void>(() => {});

  useEffect(() => {
    renderRef.current = () => {
      const wrap = wrapRef.current;
      const canvas = canvasRef.current;
      if (!wrap || !canvas) return;
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(100, Math.round(rect.width));
      const h = Math.max(70, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextW = Math.round(w * dpr);
      const nextH = Math.round(h * dpr);
      if (canvas.width !== nextW) canvas.width = nextW;
      if (canvas.height !== nextH) canvas.height = nextH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const telemetryFont =
        getComputedStyle(wrap).getPropertyValue('--font-telemetry').trim() ||
        'Inter, sans-serif';
      drawTrimGraph(
        ctx,
        w,
        h,
        history,
        accentLevel,
        isLight,
        glowEnabled,
        telemetryFont,
        emptyLabel,
      );
    };
    renderRef.current();
  }, [history, accentLevel, isLight, glowEnabled, emptyLabel]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const handleResize = () => renderRef.current();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(handleResize);
      observer.observe(wrap);
    }
    window.addEventListener('resize', handleResize);
    renderRef.current();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return (
    <div className="fuel-graph-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="fuel-graph-canvas"
        role="img"
        aria-label={ariaLabel}
      />
    </div>
  );
});
