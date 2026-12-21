import {
  DUAL_DIAL_END_DEG,
  DUAL_DIAL_START_DEG,
  DUAL_DIAL_SWEEP_DEG,
  clamp01,
  computeScaleProximity,
} from '../../utils/dualDialsPhysics';
import { FULLSCREEN_MAX_SPEED, polarToCartesian } from '../../utils/fullscreenDash';
import { OVERSPEED_R_CENTER_WELL } from '../../utils/overspeedMotion';

export const DIAL_VIEWBOX_WIDTH = 454;
export const DIAL_VIEWBOX_HEIGHT = 480;
export const DIAL_CENTER_X = 240;
export const DIAL_CENTER_Y = 240;

const CRIT_NIGHT = '#F43F5E';
const CRIT_DAY = '#DC2626';
const CRIT_INNER = '#FFE4E6';

const DEG_TO_RAD = Math.PI / 180;
const MICRO_GROOVE_RADII = [118, 125, 132, 139, 146, 153, 160, 167, 174, 181] as const;

const SPEED_MAJOR_VALUES = [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240] as const;
const RPM_MAJOR_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

const REDLINE_START_DEG = DUAL_DIAL_START_DEG + (6.5 / 8) * DUAL_DIAL_SWEEP_DEG;
const DEEP_REDLINE_START_DEG = DUAL_DIAL_START_DEG + (7.0 / 8) * DUAL_DIAL_SWEEP_DEG;

const SPEED_TICKS = Array.from({ length: 49 }, (_, i) => {
  const val = i * 5;
  const isMajor = val % 20 === 0;
  const isMid = !isMajor && val % 10 === 0;
  const deg = DUAL_DIAL_START_DEG + (val / FULLSCREEN_MAX_SPEED) * DUAL_DIAL_SWEEP_DEG;
  const p1 = polarToCartesian(DIAL_CENTER_X, DIAL_CENTER_Y, isMajor ? 171 : isMid ? 177 : 181, deg);
  const p2 = polarToCartesian(DIAL_CENTER_X, DIAL_CENTER_Y, 188, deg);
  return { val, isMajor, isMid, deg, p1, p2 };
});

const SPEED_LABELS = SPEED_MAJOR_VALUES.map((val) => {
  const deg = DUAL_DIAL_START_DEG + (val / FULLSCREEN_MAX_SPEED) * DUAL_DIAL_SWEEP_DEG;
  const pos = polarToCartesian(DIAL_CENTER_X, DIAL_CENTER_Y, 149, deg);
  return { val, deg, pos };
});

const RPM_TICKS = Array.from({ length: 41 }, (_, i) => {
  const val = Number((i * 0.2).toFixed(1));
  const isMajor = i % 5 === 0;
  const deg = DUAL_DIAL_START_DEG + (val / 8) * DUAL_DIAL_SWEEP_DEG;
  const p1 = polarToCartesian(DIAL_CENTER_X, DIAL_CENTER_Y, isMajor ? 169 : 180, deg);
  const p2 = polarToCartesian(DIAL_CENTER_X, DIAL_CENTER_Y, 188, deg);
  const isRed = val >= 6.5;
  const isDeepRed = val >= 7;
  return { i, val, isMajor, deg, p1, p2, isRed, isDeepRed };
});

const RPM_LABELS = RPM_MAJOR_VALUES.map((val) => {
  const deg = DUAL_DIAL_START_DEG + (val / 8) * DUAL_DIAL_SWEEP_DEG;
  const pos = polarToCartesian(DIAL_CENTER_X, DIAL_CENTER_Y, 146, deg);
  return { val, deg, pos, isRed: val >= 7 };
});

// Pre-clipped sapphire crystal dome specular reflection polygon (matches DualDialSapphireGlass)
const SAPPHIRE_GLARE_POINTS: ReadonlyArray<readonly [number, number]> = [
  [369.7, 101.1],
  [368.6, 109.8],
  [366.4, 118.6],
  [363.1, 127.4],
  [358.6, 136.3],
  [353.1, 145.1],
  [346.5, 153.8],
  [338.9, 162.3],
  [330.3, 170.6],
  [320.9, 178.5],
  [310.6, 186.1],
  [299.6, 193.3],
  [287.9, 200.0],
  [275.6, 206.2],
  [262.8, 211.8],
  [249.7, 216.9],
  [236.2, 221.3],
  [222.5, 225.0],
  [208.7, 228.1],
  [194.8, 230.4],
  [181.1, 232.0],
  [167.5, 232.8],
  [154.2, 232.9],
  [141.2, 232.3],
  [128.8, 230.9],
  [116.8, 228.7],
  [105.6, 225.9],
  [95.0, 222.3],
  [85.2, 218.1],
  [76.3, 213.2],
  [68.3, 207.8],
  [61.3, 201.7],
  [55.4, 195.1],
];

// Upper sapphire specular refraction arc endpoints: M 96 116 A 188 188 0 0 1 384 116
const SAPPHIRE_RIM_START_RAD = Math.atan2(116 - DIAL_CENTER_Y, 96 - DIAL_CENTER_X);
const SAPPHIRE_RIM_END_RAD = Math.atan2(116 - DIAL_CENTER_Y, 384 - DIAL_CENTER_X);

// Bounding box of SAPPHIRE_GLARE_POINTS in dial viewBox units (non-square: 314.3 x 131.8)
const SAPPHIRE_GLARE_BBOX = { minX: 55.4, minY: 101.1, width: 314.3, height: 131.8 };

/**
 * Union bbox of the sapphire glare polygon (55.4..369.7 x 101.1..232.9) and the upper rim
 * refraction arc (r=188, top y=52, endpoints x≈97.6..382.4, y≈117.3). Shared sprite bounds.
 */
export const SAPPHIRE_OVERLAY_BBOX = {
  minX: SAPPHIRE_GLARE_BBOX.minX,
  minY: 52,
  maxX: 383,
  maxY: SAPPHIRE_GLARE_BBOX.minY + SAPPHIRE_GLARE_BBOX.height,
  width: 383 - SAPPHIRE_GLARE_BBOX.minX,
  height: SAPPHIRE_GLARE_BBOX.minY + SAPPHIRE_GLARE_BBOX.height - 52,
} as const;

const SAPPHIRE_OVERLAY_PAD = 2;

/**
 * SVG `gradientUnits="objectBoundingBox"` evaluates linear gradients in normalized 1x1
 * bbox space, so a diagonal over a non-square bbox stretches non-uniformly. Converts
 * bbox-fraction endpoints to equivalent Canvas user-space endpoints.
 */
export function svgBboxLinearGradientPoints(
  minX: number,
  minY: number,
  width: number,
  height: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): [number, number, number, number] {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const a = vx / width;
  const b = vy / height;
  const denom = a * a + b * b;
  if (denom === 0 || width === 0 || height === 0) {
    return [minX + x1 * width, minY + y1 * height, minX + x2 * width, minY + y2 * height];
  }
  const scale = (vx * vx + vy * vy) / denom;
  const dx = a * scale;
  const dy = b * scale;
  const k = a * minX + b * minY + vx * x1 + vy * y1;
  const p1x = b !== 0 ? minX : (k - b * minY) / a;
  const p1y = b !== 0 ? (k - a * p1x) / b : minY;
  return [p1x, p1y, p1x + dx, p1y + dy];
}

export function clampDialDpr(rawDpr: number | undefined): number {
  if (typeof rawDpr !== 'number' || !Number.isFinite(rawDpr)) return 1;
  return Math.max(1, Math.min(rawDpr, 1.5));
}

export interface DialCanvasMetrics {
  /** Backing store width in physical canvas pixels */
  pixelWidth: number;
  /** Backing store height in physical canvas pixels */
  pixelHeight: number;
  /** Logical-to-backing-store uniform scale factor */
  renderScale: number;
  /** CSS display width of the aspect-locked 454:480 stage */
  stageWidth: number;
  /** CSS display height of the aspect-locked 454:480 stage */
  stageHeight: number;
}

/**
 * Computes exact aspect-locked 454:480 stage dimensions and Mali-G52 friendly canvas backing
 * resolution (clamped to `dpr <= 1.5` to cap VRAM across all 4 canvases to ~5–8 MB).
 */
export function computeDialCanvasMetrics(
  containerWidth: number,
  containerHeight: number,
  rawDpr: number | undefined,
): DialCanvasMetrics {
  const safeW = containerWidth > 0 ? containerWidth : DIAL_VIEWBOX_WIDTH;
  const safeH = containerHeight > 0 ? containerHeight : DIAL_VIEWBOX_HEIGHT;
  const fitScale = Math.min(safeW / DIAL_VIEWBOX_WIDTH, safeH / DIAL_VIEWBOX_HEIGHT);
  const stageWidth = Math.max(1, Math.round(DIAL_VIEWBOX_WIDTH * fitScale));
  const stageHeight = Math.max(1, Math.round(DIAL_VIEWBOX_HEIGHT * fitScale));

  const dpr = clampDialDpr(rawDpr);
  // Keep physical backing store razor-sharp at native CSS size while capping supersampling
  const renderScale = Math.max(1, Math.min(fitScale * dpr, 1.5));
  const pixelWidth = Math.max(1, Math.round(DIAL_VIEWBOX_WIDTH * renderScale));
  const pixelHeight = Math.max(1, Math.round(DIAL_VIEWBOX_HEIGHT * renderScale));

  return {
    pixelWidth,
    pixelHeight,
    renderScale,
    stageWidth,
    stageHeight,
  };
}

export function syncCanvasBackingSize(
  canvas: HTMLCanvasElement,
  metrics: DialCanvasMetrics,
): boolean {
  if (canvas.width !== metrics.pixelWidth || canvas.height !== metrics.pixelHeight) {
    canvas.width = metrics.pixelWidth;
    canvas.height = metrics.pixelHeight;
    return true;
  }
  return false;
}

export interface StaticDialRenderOptions {
  kind: 'speed' | 'rpm';
  isDark: boolean;
  rpmTrackColor: string;
  renderScale: number;
}

function degToRad(deg: number): number {
  return deg * DEG_TO_RAD;
}

function makeCircleBoxLinearGradient(
  ctx: CanvasRenderingContext2D,
  r: number,
  x1Pct: number,
  y1Pct: number,
  x2Pct: number,
  y2Pct: number,
): CanvasGradient {
  const minX = DIAL_CENTER_X - r;
  const minY = DIAL_CENTER_Y - r;
  const span = r * 2;
  return ctx.createLinearGradient(
    minX + span * x1Pct,
    minY + span * y1Pct,
    minX + span * x2Pct,
    minY + span * y2Pct,
  );
}

/**
 * Renders the static instrument well (bezel, OLED face, micro-grooves, AO bowl, base ruby
 * redline, inner track) once per theme/font/resize change. Scale ticks/labels and the sapphire
 * glass overlay live on the dynamic layer so the live scale can illuminate per frame without
 * repainting this static canvas.
 */
export function renderStaticDialCanvas(
  ctx: CanvasRenderingContext2D,
  options: StaticDialRenderOptions,
): void {
  const { kind, isDark, rpmTrackColor, renderScale } = options;
  const isLeft = kind === 'speed';
  const viewBoxX = isLeft ? 0 : 26;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(renderScale, 0, 0, renderScale, -viewBoxX * renderScale, 0);

  // 1. Outer deep cast housing shadow
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y + 3, 202, 0, Math.PI * 2);
  ctx.strokeStyle = isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.14)';
  ctx.lineWidth = 8;
  ctx.stroke();

  // 2. Base OLED dial face (cx=50%, cy=46%, r=54% over r=196)
  const oledFace = ctx.createRadialGradient(
    DIAL_CENTER_X,
    DIAL_CENTER_Y - 196 * 0.08,
    0,
    DIAL_CENTER_X,
    DIAL_CENTER_Y - 196 * 0.08,
    196 * 2 * 0.54,
  );
  oledFace.addColorStop(0, isDark ? '#141c2b' : '#ffffff');
  oledFace.addColorStop(0.48, isDark ? '#0c121d' : '#f5f8fc');
  oledFace.addColorStop(0.82, isDark ? '#070b12' : '#e8eef5');
  oledFace.addColorStop(1, isDark ? '#030509' : '#d8e1ec');
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 196, 0, Math.PI * 2);
  ctx.fillStyle = oledFace;
  ctx.fill();

  // 3. Concentric micro-lathe texture rings
  ctx.strokeStyle = isDark ? '#c6d6ec' : '#334155';
  for (let idx = 0; idx < MICRO_GROOVE_RADII.length; idx++) {
    const r = MICRO_GROOVE_RADII[idx];
    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, r, 0, Math.PI * 2);
    ctx.lineWidth = idx % 2 === 0 ? 0.65 : 0.4;
    ctx.globalAlpha = isDark ? (idx % 2 === 0 ? 0.048 : 0.026) : 0.055;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 4. Diagonal optical brushed sheen across substrate
  const brushedSheen = makeCircleBoxLinearGradient(ctx, 188, 0.1, 0.85, 0.9, 0.15);
  brushedSheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
  brushedSheen.addColorStop(0.48, `rgba(255, 255, 255, ${isDark ? 0.045 : 0.12})`);
  brushedSheen.addColorStop(0.52, `rgba(255, 255, 255, ${isDark ? 0.015 : 0.04})`);
  brushedSheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 188, 0, Math.PI * 2);
  ctx.fillStyle = brushedSheen;
  ctx.fill();

  // 5. Deep ambient occlusion recessed perimeter shadow
  const recessAo = ctx.createRadialGradient(
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    0,
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    191,
  );
  recessAo.addColorStop(0.68, 'rgba(0, 0, 0, 0)');
  recessAo.addColorStop(0.88, `rgba(0, 0, 0, ${isDark ? 0.42 : 0.08})`);
  recessAo.addColorStop(0.96, `rgba(0, 0, 0, ${isDark ? 0.78 : 0.18})`);
  recessAo.addColorStop(1, `rgba(0, 0, 0, ${isDark ? 0.92 : 0.28})`);
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 191, 0, Math.PI * 2);
  ctx.fillStyle = recessAo;
  ctx.fill();

  // 6. Central recessed telemetry dish
  const centerDish = ctx.createRadialGradient(
    DIAL_CENTER_X,
    DIAL_CENTER_Y - 95 * 0.1,
    0,
    DIAL_CENTER_X,
    DIAL_CENTER_Y - 95 * 0.1,
    95 * 2 * 0.52,
  );
  centerDish.addColorStop(0, isDark ? '#131c2b' : '#ffffff');
  centerDish.addColorStop(0.76, isDark ? '#0a0f18' : '#f1f5f9');
  centerDish.addColorStop(1, isDark ? '#05070c' : '#dde6f0');
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 95, 0, Math.PI * 2);
  ctx.fillStyle = centerDish;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 95, 0, Math.PI * 2);
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 110, 0, Math.PI * 2);
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(100, 116, 139, 0.14)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 7. Multi-layer machined gunmetal / titanium bezel
  const bezelOuter = makeCircleBoxLinearGradient(
    ctx,
    201,
    isLeft ? 0.14 : 0.86,
    0.06,
    isLeft ? 0.86 : 0.14,
    0.94,
  );
  bezelOuter.addColorStop(0, isDark ? '#8e9eb4' : '#94a3b8');
  bezelOuter.addColorStop(0.22, isDark ? '#3a4659' : '#cbd5e1');
  bezelOuter.addColorStop(0.48, isDark ? '#6e7e94' : '#64748b');
  bezelOuter.addColorStop(0.74, isDark ? '#242d3b' : '#94a3b8');
  bezelOuter.addColorStop(1, isDark ? '#78889e' : '#475569');
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 199.5, 0, Math.PI * 2);
  ctx.strokeStyle = bezelOuter;
  ctx.lineWidth = 3.2;
  ctx.stroke();

  const bezelMain = makeCircleBoxLinearGradient(
    ctx,
    198,
    isLeft ? 0 : 1,
    0.12,
    isLeft ? 1 : 0,
    0.88,
  );
  bezelMain.addColorStop(0, isDark ? '#546378' : '#64748b');
  bezelMain.addColorStop(0.28, isDark ? '#202835' : '#94a3b8');
  bezelMain.addColorStop(0.52, isDark ? '#465469' : '#475569');
  bezelMain.addColorStop(0.78, isDark ? '#19202b' : '#cbd5e1');
  bezelMain.addColorStop(1, isDark ? '#5c6b80' : '#475569');
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 195.2, 0, Math.PI * 2);
  ctx.strokeStyle = bezelMain;
  ctx.lineWidth = 5.6;
  ctx.stroke();

  // Fine brushed highlight groove along bezel
  ctx.save();
  ctx.setLineDash([96, 140, 60, 220]);
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 195.2, 0, Math.PI * 2);
  ctx.strokeStyle = isDark ? 'rgba(226, 238, 255, 0.16)' : 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();

  // Inner polished chamfer lip
  const bezelInnerLip = makeCircleBoxLinearGradient(ctx, 192.3, 0.15, 0, 0.85, 1);
  bezelInnerLip.addColorStop(
    0,
    isDark ? 'rgba(200, 214, 232, 0.55)' : 'rgba(255, 255, 255, 0.85)',
  );
  bezelInnerLip.addColorStop(
    0.45,
    isDark ? 'rgba(63, 77, 99, 0.35)' : 'rgba(148, 163, 184, 0.35)',
  );
  bezelInnerLip.addColorStop(
    1,
    isDark ? 'rgba(159, 178, 203, 0.45)' : 'rgba(100, 116, 139, 0.65)',
  );
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 191.4, 0, Math.PI * 2);
  ctx.strokeStyle = bezelInnerLip;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Deep dark seam separating bezel lip from recessed dial wall
  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 189.6, 0, Math.PI * 2);
  ctx.strokeStyle = isDark ? 'rgba(2, 4, 8, 0.92)' : 'rgba(15, 23, 42, 0.24)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 8. RPM-only static deep ruby redline sector
  if (kind === 'rpm') {
    const rubyGrad = ctx.createRadialGradient(
      DIAL_CENTER_X + 75,
      DIAL_CENTER_Y + 60,
      10,
      DIAL_CENTER_X + 75,
      DIAL_CENTER_Y + 60,
      115,
    );
    rubyGrad.addColorStop(
      0,
      isDark ? 'rgba(225, 29, 72, 0.36)' : 'rgba(190, 18, 60, 0.22)',
    );
    rubyGrad.addColorStop(
      0.65,
      isDark ? 'rgba(136, 19, 55, 0.2)' : 'rgba(190, 18, 60, 0.1)',
    );
    rubyGrad.addColorStop(1, 'rgba(76, 5, 25, 0.04)');

    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 154, degToRad(REDLINE_START_DEG), degToRad(DUAL_DIAL_END_DEG));
    ctx.strokeStyle = rubyGrad;
    ctx.lineWidth = 66;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      DIAL_CENTER_X,
      DIAL_CENTER_Y,
      155,
      degToRad(DEEP_REDLINE_START_DEG),
      degToRad(DUAL_DIAL_END_DEG),
    );
    ctx.strokeStyle = isDark ? '#e11d48' : '#be123c';
    ctx.globalAlpha = isDark ? 0.12 : 0.08;
    ctx.lineWidth = 62;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      DIAL_CENTER_X,
      DIAL_CENTER_Y,
      187.5,
      degToRad(DEEP_REDLINE_START_DEG),
      degToRad(DUAL_DIAL_END_DEG),
    );
    ctx.strokeStyle = isDark ? '#f43f5e' : '#be123c';
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 9. Static inner recessed track ring
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    102,
    degToRad(DUAL_DIAL_START_DEG),
    degToRad(DUAL_DIAL_END_DEG),
  );
  ctx.strokeStyle = isDark ? '#05080f' : '#cbd5e1';
  ctx.lineWidth = 11.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    102,
    degToRad(DUAL_DIAL_START_DEG),
    degToRad(DUAL_DIAL_END_DEG),
  );
  ctx.strokeStyle = rpmTrackColor;
  ctx.lineWidth = 7.8;
  ctx.stroke();

  ctx.restore();
}

function drawSapphireGlassOverlay(ctx: CanvasRenderingContext2D, isDark: boolean): void {
  const [glareX1, glareY1, glareX2, glareY2] = svgBboxLinearGradientPoints(
    SAPPHIRE_GLARE_BBOX.minX,
    SAPPHIRE_GLARE_BBOX.minY,
    SAPPHIRE_GLARE_BBOX.width,
    SAPPHIRE_GLARE_BBOX.height,
    0.18,
    0.04,
    0.72,
    0.68,
  );
  const glareGrad = ctx.createLinearGradient(glareX1, glareY1, glareX2, glareY2);
  glareGrad.addColorStop(
    0,
    isDark ? 'rgba(219, 234, 254, 0.075)' : 'rgba(255, 255, 255, 0.42)',
  );
  glareGrad.addColorStop(
    0.34,
    isDark ? 'rgba(147, 197, 253, 0.025)' : 'rgba(255, 255, 255, 0.14)',
  );
  glareGrad.addColorStop(0.56, 'rgba(255, 255, 255, 0)');
  glareGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

  ctx.beginPath();
  const firstPt = SAPPHIRE_GLARE_POINTS[0];
  ctx.moveTo(firstPt[0], firstPt[1]);
  for (let i = 1; i < SAPPHIRE_GLARE_POINTS.length; i++) {
    ctx.lineTo(SAPPHIRE_GLARE_POINTS[i][0], SAPPHIRE_GLARE_POINTS[i][1]);
  }
  ctx.closePath();
  ctx.fillStyle = glareGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 188, SAPPHIRE_RIM_START_RAD, SAPPHIRE_RIM_END_RAD, false);
  ctx.strokeStyle = isDark ? 'rgba(186, 230, 253, 0.14)' : 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  ctx.stroke();
}

export interface SharedGlareSprite {
  key: string;
  isDark: boolean;
  renderScale: number;
  canvas: HTMLCanvasElement;
  logicalX: number;
  logicalY: number;
  logicalWidth: number;
  logicalHeight: number;
  dispose(): void;
}

export function bakeSharedGlareSprite(
  isDark: boolean,
  renderScale: number,
): SharedGlareSprite {
  const pad = SAPPHIRE_OVERLAY_PAD;
  const logicalX = SAPPHIRE_OVERLAY_BBOX.minX - pad;
  const logicalY = SAPPHIRE_OVERLAY_BBOX.minY - pad;
  const logicalWidth = SAPPHIRE_OVERLAY_BBOX.width + pad * 2;
  const logicalHeight = SAPPHIRE_OVERLAY_BBOX.height + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(logicalWidth * renderScale));
  canvas.height = Math.max(1, Math.ceil(logicalHeight * renderScale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(
      renderScale,
      0,
      0,
      renderScale,
      -logicalX * renderScale,
      -logicalY * renderScale,
    );
    drawSapphireGlassOverlay(ctx, isDark);
  }
  return {
    key: `${isDark ? 'd' : 'l'}|${renderScale.toFixed(4)}`,
    isDark,
    renderScale,
    canvas,
    logicalX,
    logicalY,
    logicalWidth,
    logicalHeight,
    dispose() {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

export type DialKind = 'speed' | 'rpm';

export interface ScaleThresholds {
  tickOn: number;
  tickOff: number;
  labelOn: number;
  labelOff: number;
  tickSigma: number;
  labelSigma: number;
  maxValue: number;
}

export const SCALE_LIGHTING_THRESHOLDS: Record<DialKind, ScaleThresholds> = {
  speed: {
    tickOn: 0.5,
    tickOff: 0.9,
    labelOn: 1,
    labelOff: 1.5,
    tickSigma: 12,
    labelSigma: 11,
    maxValue: FULLSCREEN_MAX_SPEED,
  },
  rpm: {
    tickOn: 0.04,
    tickOff: 0.08,
    labelOn: 0.08,
    labelOff: 0.14,
    tickSigma: 17,
    labelSigma: 23,
    maxValue: 8,
  },
};

export interface ScaleHysteresisState {
  lastAngleDeg: number;
  passedTickCount: number;
  passedLabelCount: number;
}

export interface LiveScaleLighting {
  passedTickCount: number;
  passedLabelCount: number;
  nearTickStart: number;
  nearTickEnd: number;
  nearLabelStart: number;
  nearLabelEnd: number;
}

export function createScaleHysteresisState(): ScaleHysteresisState {
  return { lastAngleDeg: Number.NaN, passedTickCount: 0, passedLabelCount: 0 };
}

// @guardian-ignore-trivial reason: "Zero-initialized reusable buffer mutated in-place by evaluateScaleLighting to avoid per-frame allocations"
export function createLiveScaleLighting(
  initial?: Partial<LiveScaleLighting>,
): LiveScaleLighting {
  return {
    passedTickCount: initial?.passedTickCount ?? 0,
    passedLabelCount: initial?.passedLabelCount ?? 0,
    nearTickStart: initial?.nearTickStart ?? 0,
    nearTickEnd: initial?.nearTickEnd ?? 0,
    nearLabelStart: initial?.nearLabelStart ?? 0,
    nearLabelEnd: initial?.nearLabelEnd ?? 0,
  };
}

const SCALE_JUMP_RESET_DEG = 30;
const NEAR_WINDOW_SIGMA_FACTOR = 2.6;

interface ScaleItem {
  val: number;
  deg: number;
}

function countPassedScaleItems(items: ReadonlyArray<ScaleItem>, thresholdValue: number): number {
  let count = 0;
  while (count < items.length && items[count].val <= thresholdValue) count += 1;
  return count;
}

function clampWindowRange(
  centerFloatIndex: number,
  halfSpan: number,
  count: number,
): [number, number] {
  const start = Math.max(0, Math.min(count, Math.floor(centerFloatIndex) - halfSpan));
  const end = Math.max(start, Math.min(count, Math.ceil(centerFloatIndex) + halfSpan + 1));
  return [start, end];
}

/**
 * Evaluates passed-tick/passed-label counts with value hysteresis (matching the legacy SVG
 * lighting thresholds) plus O(1) near-needle windows. Jumping more than 30° in one frame
 * snaps directly to the new needle position (welcome sweep / large throttle jumps).
 */
export function evaluateScaleLighting(
  kind: DialKind,
  angleDeg: number,
  hyst: ScaleHysteresisState,
  out: LiveScaleLighting,
): void {
  const ticks: ReadonlyArray<ScaleItem> = kind === 'speed' ? SPEED_TICKS : RPM_TICKS;
  const labels: ReadonlyArray<ScaleItem> = kind === 'speed' ? SPEED_LABELS : RPM_LABELS;
  const th = SCALE_LIGHTING_THRESHOLDS[kind];
  const safeAngle = Number.isFinite(angleDeg) ? angleDeg : DUAL_DIAL_START_DEG;
  const value = ((safeAngle - DUAL_DIAL_START_DEG) / DUAL_DIAL_SWEEP_DEG) * th.maxValue;

  const jumped =
    !Number.isFinite(hyst.lastAngleDeg) ||
    Math.abs(safeAngle - hyst.lastAngleDeg) > SCALE_JUMP_RESET_DEG;

  if (jumped) {
    hyst.passedTickCount = countPassedScaleItems(ticks, value + th.tickOn);
    hyst.passedLabelCount = countPassedScaleItems(labels, value + th.labelOn);
  } else {
    while (
      hyst.passedTickCount < ticks.length &&
      ticks[hyst.passedTickCount].val <= value + th.tickOn
    ) {
      hyst.passedTickCount += 1;
    }
    while (
      hyst.passedTickCount > 0 &&
      ticks[hyst.passedTickCount - 1].val > value + th.tickOff
    ) {
      hyst.passedTickCount -= 1;
    }
    while (
      hyst.passedLabelCount < labels.length &&
      labels[hyst.passedLabelCount].val <= value + th.labelOn
    ) {
      hyst.passedLabelCount += 1;
    }
    while (
      hyst.passedLabelCount > 0 &&
      labels[hyst.passedLabelCount - 1].val > value + th.labelOff
    ) {
      hyst.passedLabelCount -= 1;
    }
  }
  hyst.lastAngleDeg = safeAngle;

  const tickStepDeg = DUAL_DIAL_SWEEP_DEG / (ticks.length - 1);
  const labelStepDeg = DUAL_DIAL_SWEEP_DEG / (labels.length - 1);
  const tickHalf = Math.ceil((th.tickSigma * NEAR_WINDOW_SIGMA_FACTOR) / tickStepDeg);
  const labelHalf = Math.ceil((th.labelSigma * NEAR_WINDOW_SIGMA_FACTOR) / labelStepDeg);
  const [tickStart, tickEnd] = clampWindowRange(
    (safeAngle - DUAL_DIAL_START_DEG) / tickStepDeg,
    tickHalf,
    ticks.length,
  );
  const [labelStart, labelEnd] = clampWindowRange(
    (safeAngle - DUAL_DIAL_START_DEG) / labelStepDeg,
    labelHalf,
    labels.length,
  );

  out.passedTickCount = hyst.passedTickCount;
  out.passedLabelCount = hyst.passedLabelCount;
  out.nearTickStart = tickStart;
  out.nearTickEnd = tickEnd;
  out.nearLabelStart = labelStart;
  out.nearLabelEnd = labelEnd;
}

export const DIAL_LABEL_ATLAS_ROWS = 13;

export const DIAL_LABEL_ATLAS_ROW = {
  unlit: 0,
  lit: 1,
  white: 2,
  accentBase: 3,
  accentAmber: 4,
  accentCrimson: 5,
  rubyBase: 6,
  rubyHot: 7,
  glowBase: 8,
  glowAmber: 9,
  glowCrimson: 10,
  glowRubyBase: 11,
  glowRubyHot: 12,
} as const;

const ACCENT_ROWS = [
  DIAL_LABEL_ATLAS_ROW.accentBase,
  DIAL_LABEL_ATLAS_ROW.accentAmber,
  DIAL_LABEL_ATLAS_ROW.accentCrimson,
] as const;
const GLOW_ACCENT_ROWS = [
  DIAL_LABEL_ATLAS_ROW.glowBase,
  DIAL_LABEL_ATLAS_ROW.glowAmber,
  DIAL_LABEL_ATLAS_ROW.glowCrimson,
] as const;
const RUBY_ROWS = [DIAL_LABEL_ATLAS_ROW.rubyBase, DIAL_LABEL_ATLAS_ROW.rubyHot] as const;
const GLOW_RUBY_ROWS = [
  DIAL_LABEL_ATLAS_ROW.glowRubyBase,
  DIAL_LABEL_ATLAS_ROW.glowRubyHot,
] as const;

export interface DialLabelAtlasColors {
  primary: string;
  secondary: string;
  accentBase: string;
  accentAmber: string;
  accentCrimson: string;
  rubyBase: string;
  rubyHot: string;
}

export interface DialLabelAtlasBakeOptions {
  kind: DialKind;
  isDark: boolean;
  renderScale: number;
  fontFamily: string;
  fontWeight: string;
  colors: DialLabelAtlasColors;
}

export interface DialAtlasLayout {
  cols: number;
  rows: number;
  cellWLogical: number;
  cellHLogical: number;
  baselineLogical: number;
  cellW: number;
  cellH: number;
  canvasWidth: number;
  canvasHeight: number;
  anchorOffsetX: number;
  anchorOffsetY: number;
  crispFontPx: number;
  glowFontPx: number;
  glowStrokePx: number;
  baselineOffsetLogical: number;
  padLogical: number;
}

export function computeDialAtlasLayout(
  kind: DialKind,
  renderScale: number,
  maxGlyphWidth: number,
  ascent: number,
  descent: number,
): DialAtlasLayout {
  const crispFontPx = kind === 'speed' ? 15 : 24;
  const glowFontPx = kind === 'speed' ? 17 : 27;
  const glowStrokePx = kind === 'speed' ? 1.3 : 1.6;
  const baselineOffsetLogical = kind === 'speed' ? 5 : 7;
  const padLogical = 3;
  const rs = Number.isFinite(renderScale) && renderScale > 0 ? renderScale : 1;
  const safeWidth = Math.max(1, Number.isFinite(maxGlyphWidth) ? maxGlyphWidth : crispFontPx);
  const safeAscent = Math.max(1, Number.isFinite(ascent) ? ascent : glowFontPx * 0.78);
  const safeDescent = Math.max(0, Number.isFinite(descent) ? descent : glowFontPx * 0.15);

  const baselineLogical = padLogical + glowStrokePx / 2 + safeAscent;
  const cellWLogical = Math.ceil(safeWidth + glowStrokePx + padLogical * 2);
  const cellHLogical = Math.ceil(baselineLogical + safeDescent + glowStrokePx / 2 + padLogical);
  const cellW = Math.max(1, Math.ceil(cellWLogical * rs));
  const cellH = Math.max(1, Math.ceil(cellHLogical * rs));
  const cols = kind === 'speed' ? SPEED_LABELS.length : RPM_LABELS.length;
  return {
    cols,
    rows: DIAL_LABEL_ATLAS_ROWS,
    cellWLogical,
    cellHLogical,
    baselineLogical,
    cellW,
    cellH,
    canvasWidth: Math.max(1, cellW * cols),
    canvasHeight: Math.max(1, cellH * DIAL_LABEL_ATLAS_ROWS),
    anchorOffsetX: cellW / 2,
    anchorOffsetY: baselineLogical * rs,
    crispFontPx,
    glowFontPx,
    glowStrokePx,
    baselineOffsetLogical,
    padLogical,
  };
}

export interface AtlasCell {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface DialLabelAtlas {
  key: string;
  kind: DialKind;
  isDark: boolean;
  renderScale: number;
  layout: DialAtlasLayout;
  canvas: HTMLCanvasElement;
  cells: ReadonlyArray<ReadonlyArray<AtlasCell>>;
  dispose(): void;
}

export function buildDialLabelAtlasKey(opt: DialLabelAtlasBakeOptions): string {
  const c = opt.colors;
  return [
    opt.kind,
    opt.isDark ? 'd' : 'l',
    opt.renderScale.toFixed(4),
    opt.fontWeight,
    opt.fontFamily,
    c.primary,
    c.secondary,
    c.accentBase,
    c.accentAmber,
    c.accentCrimson,
    c.rubyBase,
    c.rubyHot,
  ].join('|');
}

export function bakeDialLabelAtlas(opt: DialLabelAtlasBakeOptions): DialLabelAtlas {
  const labels: ReadonlyArray<{ val: number }> =
    opt.kind === 'speed' ? SPEED_LABELS : RPM_LABELS;
  const probeFontPx = opt.kind === 'speed' ? 17 : 27;
  const probeStroke = opt.kind === 'speed' ? 1.3 : 1.6;
  let maxGlyphWidth = probeFontPx;
  let ascent = probeFontPx * 0.78;
  let descent = probeFontPx * 0.15;
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (measureCtx) {
    measureCtx.font = `${opt.fontWeight} ${probeFontPx}px ${opt.fontFamily}`;
    for (const item of labels) {
      const metrics = measureCtx.measureText(String(item.val));
      if (Number.isFinite(metrics.width)) maxGlyphWidth = Math.max(maxGlyphWidth, metrics.width);
      if (Number.isFinite(metrics.actualBoundingBoxAscent)) {
        ascent = Math.max(ascent, metrics.actualBoundingBoxAscent);
      }
      if (Number.isFinite(metrics.actualBoundingBoxDescent)) {
        descent = Math.max(descent, metrics.actualBoundingBoxDescent);
      }
    }
    maxGlyphWidth += probeStroke;
  }

  const layout = computeDialAtlasLayout(opt.kind, opt.renderScale, maxGlyphWidth, ascent, descent);
  const canvas = document.createElement('canvas');
  canvas.width = layout.canvasWidth;
  canvas.height = layout.canvasHeight;
  const ctx = canvas.getContext('2d');
  const cells: AtlasCell[][] = [];
  for (let row = 0; row < layout.rows; row++) {
    const rowCells: AtlasCell[] = [];
    for (let col = 0; col < layout.cols; col++) {
      rowCells.push({
        sx: col * layout.cellW,
        sy: row * layout.cellH,
        sw: layout.cellW,
        sh: layout.cellH,
      });
    }
    cells.push(rowCells);
  }

  if (ctx) {
    const c = opt.colors;
    const rows: ReadonlyArray<{ row: number; color: string; glow: boolean }> = [
      { row: DIAL_LABEL_ATLAS_ROW.unlit, color: c.secondary, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.lit, color: c.primary, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.white, color: '#ffffff', glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.accentBase, color: c.accentBase, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.accentAmber, color: c.accentAmber, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.accentCrimson, color: c.accentCrimson, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.rubyBase, color: c.rubyBase, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.rubyHot, color: c.rubyHot, glow: false },
      { row: DIAL_LABEL_ATLAS_ROW.glowBase, color: c.accentBase, glow: true },
      { row: DIAL_LABEL_ATLAS_ROW.glowAmber, color: c.accentAmber, glow: true },
      { row: DIAL_LABEL_ATLAS_ROW.glowCrimson, color: c.accentCrimson, glow: true },
      { row: DIAL_LABEL_ATLAS_ROW.glowRubyBase, color: c.rubyBase, glow: true },
      { row: DIAL_LABEL_ATLAS_ROW.glowRubyHot, color: c.rubyHot, glow: true },
    ];

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    const rs = Number.isFinite(opt.renderScale) && opt.renderScale > 0 ? opt.renderScale : 1;
    const centerXLogical = layout.anchorOffsetX / rs;
    const baselineLogical = layout.anchorOffsetY / rs;
    for (const spec of rows) {
      const fontPx = spec.glow ? layout.glowFontPx : layout.crispFontPx;
      ctx.font = `${opt.fontWeight} ${fontPx}px ${opt.fontFamily}`;
      ctx.fillStyle = spec.color;
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = layout.glowStrokePx;
      for (let col = 0; col < labels.length; col++) {
        ctx.setTransform(rs, 0, 0, rs, col * layout.cellW, spec.row * layout.cellH);
        const text = String(labels[col].val);
        ctx.fillText(text, centerXLogical, baselineLogical);
        if (spec.glow) ctx.strokeText(text, centerXLogical, baselineLogical);
      }
    }
  }

  const key = buildDialLabelAtlasKey(opt);
  return {
    key,
    kind: opt.kind,
    isDark: opt.isDark,
    renderScale: opt.renderScale,
    layout,
    canvas,
    cells,
    dispose() {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

function drawAtlasCell(
  ctx: CanvasRenderingContext2D,
  atlas: DialLabelAtlas,
  row: number,
  col: number,
  dx: number,
  dy: number,
  alpha: number,
): void {
  if (alpha <= 0.002) return;
  const cell = atlas.cells[row]?.[col];
  if (!cell) return;
  ctx.globalAlpha = alpha > 1 ? 1 : alpha;
  ctx.drawImage(atlas.canvas, cell.sx, cell.sy, cell.sw, cell.sh, dx, dy, cell.sw, cell.sh);
}

function drawAtlasAccent(
  ctx: CanvasRenderingContext2D,
  atlas: DialLabelAtlas,
  col: number,
  dx: number,
  dy: number,
  alpha: number,
  sportBlend: number,
  glow: boolean,
): void {
  const rows = glow ? GLOW_ACCENT_ROWS : ACCENT_ROWS;
  const sb = clamp01(sportBlend);
  if (sb <= 0.55) {
    const w = clamp01(sb / 0.55);
    if (w >= 0.999) {
      drawAtlasCell(ctx, atlas, rows[1], col, dx, dy, alpha);
    } else {
      drawAtlasCell(ctx, atlas, rows[0], col, dx, dy, alpha);
      if (w > 0.002) drawAtlasCell(ctx, atlas, rows[1], col, dx, dy, alpha * w);
    }
  } else {
    const w = clamp01((sb - 0.55) / 0.45);
    if (w >= 0.999) {
      drawAtlasCell(ctx, atlas, rows[2], col, dx, dy, alpha);
    } else {
      drawAtlasCell(ctx, atlas, rows[1], col, dx, dy, alpha);
      if (w > 0.002) drawAtlasCell(ctx, atlas, rows[2], col, dx, dy, alpha * w);
    }
  }
}

function drawAtlasRuby(
  ctx: CanvasRenderingContext2D,
  atlas: DialLabelAtlas,
  col: number,
  dx: number,
  dy: number,
  alpha: number,
  redlineProximity: number,
  glow: boolean,
): void {
  const rows = glow ? GLOW_RUBY_ROWS : RUBY_ROWS;
  const w = clamp01(redlineProximity);
  if (w >= 0.999) {
    drawAtlasCell(ctx, atlas, rows[1], col, dx, dy, alpha);
  } else {
    drawAtlasCell(ctx, atlas, rows[0], col, dx, dy, alpha);
    if (w > 0.002) drawAtlasCell(ctx, atlas, rows[1], col, dx, dy, alpha * w);
  }
}

function drawAtlasRpmPointer(
  ctx: CanvasRenderingContext2D,
  atlas: DialLabelAtlas,
  col: number,
  dx: number,
  dy: number,
  alpha: number,
  sportBlend: number,
  redlineProximity: number,
  isRuby: boolean,
  glow: boolean,
): void {
  if (isRuby) {
    drawAtlasRuby(ctx, atlas, col, dx, dy, alpha, redlineProximity, glow);
  } else {
    drawAtlasAccent(ctx, atlas, col, dx, dy, alpha, sportBlend, glow);
  }
}

function renderLiveScaleTicks(
  ctx: CanvasRenderingContext2D,
  opt: DynamicDialFrameOptions,
  wake: number,
): void {
  const { kind, isDark, glowEnabled, angleDeg, lighting } = opt;
  if (wake <= 0.002) return;
  const nearStart = lighting.nearTickStart;
  const nearEnd = lighting.nearTickEnd;
  const accentCss = opt.accentCss;
  const rubyCss = opt.rubyCss;
  const mutedCss = opt.textMutedCss;
  const nearColor = isDark ? '#ffffff' : accentCss;
  const isNear = (index: number) => index >= nearStart && index < nearEnd;

  ctx.lineCap = 'round';

  if (kind === 'speed') {
    const sigma = SCALE_LIGHTING_THRESHOLDS.speed.tickSigma;
    if (glowEnabled && isDark) {
      for (let i = 0; i < SPEED_TICKS.length; i++) {
        const tick = SPEED_TICKS[i];
        const prox = computeScaleProximity(tick.deg, angleDeg, sigma);
        if (prox <= 0.22) continue;
        ctx.beginPath();
        ctx.moveTo(tick.p1.x, tick.p1.y);
        ctx.lineTo(tick.p2.x, tick.p2.y);
        ctx.strokeStyle = accentCss;
        ctx.lineWidth = tick.isMajor ? 6.2 : 3.4;
        ctx.globalAlpha = prox * 0.38 * wake;
        ctx.stroke();
      }
    }
    const passedCount = Math.max(0, Math.min(SPEED_TICKS.length, lighting.passedTickCount));
    const drawBatch = (
      from: number,
      to: number,
      major: boolean,
      color: string,
      alpha: number,
      width: number,
    ) => {
      ctx.beginPath();
      let any = false;
      for (let i = from; i < to; i++) {
        if (isNear(i)) continue;
        const tick = SPEED_TICKS[i];
        if (tick.isMajor !== major) continue;
        ctx.moveTo(tick.p1.x, tick.p1.y);
        ctx.lineTo(tick.p2.x, tick.p2.y);
        any = true;
      }
      if (!any) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha * wake;
      ctx.stroke();
    };
    drawBatch(0, passedCount, true, accentCss, 0.92, 2.4);
    drawBatch(0, passedCount, false, accentCss, 0.92, 1.15);
    drawBatch(passedCount, SPEED_TICKS.length, true, mutedCss, 0.68, 2.4);
    drawBatch(passedCount, SPEED_TICKS.length, false, mutedCss, 0.36, 1.15);

    for (let i = nearStart; i < nearEnd; i++) {
      const tick = SPEED_TICKS[i];
      const prox = computeScaleProximity(tick.deg, angleDeg, sigma);
      const lit = i < passedCount;
      const baseOpacity = lit ? 0.92 : tick.isMajor ? 0.68 : 0.36;
      ctx.beginPath();
      ctx.moveTo(tick.p1.x, tick.p1.y);
      ctx.lineTo(tick.p2.x, tick.p2.y);
      ctx.strokeStyle = prox > 0.52 ? nearColor : lit ? accentCss : mutedCss;
      ctx.lineWidth = (tick.isMajor ? 2.4 : 1.15) + prox * 0.65;
      ctx.globalAlpha = Math.min(1, baseOpacity + prox * 0.45) * wake;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }

  const sigma = SCALE_LIGHTING_THRESHOLDS.rpm.tickSigma;
  const redlineProximity = clamp01(opt.redlineProximity);
  if (glowEnabled && isDark) {
    for (let i = 0; i < RPM_TICKS.length; i++) {
      const tick = RPM_TICKS[i];
      const prox = computeScaleProximity(tick.deg, angleDeg, sigma);
      const deepGlow = tick.isDeepRed ? redlineProximity * 0.35 : 0;
      const opacity = Math.max(prox * 0.42, deepGlow);
      if (opacity <= 0.002) continue;
      if (!(prox > 0.22 || (tick.isDeepRed && redlineProximity > 0.35))) continue;
      ctx.beginPath();
      ctx.moveTo(tick.p1.x, tick.p1.y);
      ctx.lineTo(tick.p2.x, tick.p2.y);
      ctx.strokeStyle = tick.isRed ? rubyCss : accentCss;
      ctx.lineWidth = tick.isMajor ? 6.4 : 3.4;
      ctx.globalAlpha = opacity * wake;
      ctx.stroke();
    }
  }
  const passedCount = Math.max(0, Math.min(RPM_TICKS.length, lighting.passedTickCount));
  const drawBatch = (
    from: number,
    to: number,
    major: boolean,
    red: boolean,
    color: string,
    alpha: number,
    width: number,
  ) => {
    ctx.beginPath();
    let any = false;
    for (let i = from; i < to; i++) {
      if (isNear(i)) continue;
      const tick = RPM_TICKS[i];
      if (tick.isMajor !== major || tick.isRed !== red) continue;
      ctx.moveTo(tick.p1.x, tick.p1.y);
      ctx.lineTo(tick.p2.x, tick.p2.y);
      any = true;
    }
    if (!any) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.globalAlpha = alpha * wake;
    ctx.stroke();
  };
  drawBatch(0, passedCount, true, false, accentCss, 0.92, 2.6);
  drawBatch(0, passedCount, false, false, accentCss, 0.92, 1.15);
  drawBatch(passedCount, RPM_TICKS.length, true, false, mutedCss, 0.7, 2.6);
  drawBatch(passedCount, RPM_TICKS.length, false, false, mutedCss, 0.38, 1.15);
  drawBatch(0, RPM_TICKS.length, true, true, rubyCss, 0.92, 2.6);
  drawBatch(0, RPM_TICKS.length, false, true, rubyCss, 0.92, 1.15);

  const pointerColor = opt.rpmPointerIsRuby ? rubyCss : accentCss;
  for (let i = nearStart; i < nearEnd; i++) {
    const tick = RPM_TICKS[i];
    const prox = computeScaleProximity(tick.deg, angleDeg, sigma);
    const lit = i < passedCount;
    const baseStroke = tick.isRed ? rubyCss : lit ? accentCss : mutedCss;
    const baseOpacity = lit || tick.isRed ? 0.92 : tick.isMajor ? 0.7 : 0.38;
    ctx.beginPath();
    ctx.moveTo(tick.p1.x, tick.p1.y);
    ctx.lineTo(tick.p2.x, tick.p2.y);
    ctx.strokeStyle = prox > 0.52 ? (isDark ? '#ffffff' : pointerColor) : baseStroke;
    ctx.lineWidth = (tick.isMajor ? 2.6 : 1.15) + prox * 0.7;
    ctx.globalAlpha = Math.min(1, baseOpacity + prox * 0.45) * wake;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function renderLiveScaleLabels(
  ctx: CanvasRenderingContext2D,
  opt: DynamicDialFrameOptions,
  wake: number,
): void {
  const atlas = opt.atlas;
  if (!atlas || wake <= 0.002) return;
  const viewBoxX = opt.kind === 'speed' ? 0 : 26;
  const rs = opt.renderScale;
  const lighting = opt.lighting;
  const labels: ReadonlyArray<{ val: number; deg: number; pos: { x: number; y: number }; isRed?: boolean }> =
    opt.kind === 'speed' ? SPEED_LABELS : RPM_LABELS;
  const th = SCALE_LIGHTING_THRESHOLDS[opt.kind];
  const passedCount = Math.max(0, Math.min(labels.length, lighting.passedLabelCount));
  const nearStart = lighting.nearLabelStart;
  const nearEnd = lighting.nearLabelEnd;
  const sportBlend = clamp01(opt.sportBlend);
  const redlineProximity = clamp01(opt.redlineProximity);
  const anchorOffsetX = atlas.layout.anchorOffsetX;
  const anchorOffsetY = atlas.layout.anchorOffsetY;
  const baselineOffset = atlas.layout.baselineOffsetLogical;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;

  const destX = (item: { pos: { x: number } }) =>
    Math.round((item.pos.x - viewBoxX) * rs - anchorOffsetX);
  const destY = (item: { pos: { y: number } }) =>
    Math.round((item.pos.y + baselineOffset) * rs - anchorOffsetY);

  // 1. Halos / glow sprites beneath crisp glyphs (dark mode only, matching legacy SVG)
  if (opt.glowEnabled && opt.isDark) {
    for (let i = 0; i < labels.length; i++) {
      const item = labels[i];
      const prox =
        i >= nearStart && i < nearEnd
          ? computeScaleProximity(item.deg, opt.angleDeg, th.labelSigma)
          : 0;
      const dx = destX(item);
      const dy = destY(item);
      if (opt.kind === 'speed') {
        if (prox > 0.28) {
          drawAtlasAccent(ctx, atlas, i, dx, dy, prox * 0.42 * wake, sportBlend, true);
        }
      } else {
        const isRed = Boolean(item.isRed);
        const rubyBoost = isRed ? redlineProximity : 0;
        if (prox > 0.24 || rubyBoost > 0.25) {
          const alpha = Math.max(prox * 0.48, rubyBoost * 0.55) * wake;
          if (isRed) {
            drawAtlasRuby(ctx, atlas, i, dx, dy, alpha, redlineProximity, true);
          } else {
            drawAtlasAccent(ctx, atlas, i, dx, dy, alpha, sportBlend, true);
          }
        }
      }
    }
  }

  // 2. Crisp main glyphs
  for (let i = 0; i < labels.length; i++) {
    const item = labels[i];
    const lit = i < passedCount;
    const prox =
      i >= nearStart && i < nearEnd
        ? computeScaleProximity(item.deg, opt.angleDeg, th.labelSigma)
        : 0;
    const dx = destX(item);
    const dy = destY(item);
    if (opt.kind === 'speed') {
      const alpha = Math.min(1, lit ? 0.96 : 0.62 + prox * 0.38) * wake;
      if (prox > 0.45) {
        if (opt.isDark) {
          drawAtlasCell(ctx, atlas, DIAL_LABEL_ATLAS_ROW.white, i, dx, dy, alpha);
        } else {
          drawAtlasAccent(ctx, atlas, i, dx, dy, alpha, sportBlend, false);
        }
      } else if (lit) {
        drawAtlasCell(ctx, atlas, DIAL_LABEL_ATLAS_ROW.lit, i, dx, dy, alpha);
      } else {
        drawAtlasCell(ctx, atlas, DIAL_LABEL_ATLAS_ROW.unlit, i, dx, dy, alpha);
      }
    } else {
      const isRed = Boolean(item.isRed);
      const rubyBoost = isRed ? redlineProximity : 0;
      const labelOpacity = isRed ? 0.88 + rubyBoost * 0.12 : lit ? 0.96 : 0.64 + prox * 0.36;
      const alpha = Math.min(1, labelOpacity) * wake;
      if (prox > 0.48) {
        if (opt.isDark) {
          drawAtlasCell(ctx, atlas, DIAL_LABEL_ATLAS_ROW.white, i, dx, dy, alpha);
        } else {
          drawAtlasRpmPointer(
            ctx,
            atlas,
            i,
            dx,
            dy,
            alpha,
            sportBlend,
            redlineProximity,
            opt.rpmPointerIsRuby,
            false,
          );
        }
      } else if (isRed) {
        drawAtlasRuby(ctx, atlas, i, dx, dy, alpha, redlineProximity, false);
      } else if (lit) {
        drawAtlasCell(ctx, atlas, DIAL_LABEL_ATLAS_ROW.lit, i, dx, dy, alpha);
      } else {
        drawAtlasCell(ctx, atlas, DIAL_LABEL_ATLAS_ROW.unlit, i, dx, dy, alpha);
      }
    }
  }
  ctx.globalAlpha = 1;
}

export interface OverspeedGradientCache {
  key: string;
  pourPocket: CanvasGradient;
  pourRim: CanvasGradient;
}

export interface OverspeedRenderOptions {
  m: number;
  waveIntensity: number;
  rRipple: number;
  coreRimAlpha: number;
  coreDeepAlpha: number;
  coreRingAlpha: number;
  needleRedMix: number;
  blueDim: number;
  tachoBlueDim: number;
  pourPocketGrad: CanvasGradient | null;
  pourRimGrad: CanvasGradient | null;
}

function parseCssColor(input: string): [number, number, number] | null {
  const value = input.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3) {
      return [
        parseInt(raw[0] + raw[0], 16),
        parseInt(raw[1] + raw[1], 16),
        parseInt(raw[2] + raw[2], 16),
      ];
    }
    return [
      parseInt(raw.slice(0, 2), 16),
      parseInt(raw.slice(2, 4), 16),
      parseInt(raw.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i.exec(value);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

export function mixCssColors(from: string, to: string, t: number): string {
  const amount = clamp01(t);
  if (amount <= 0.001) return from;
  if (amount >= 0.999) return to;
  const a = parseCssColor(from);
  const b = parseCssColor(to);
  if (!a || !b) return amount >= 0.5 ? to : from;
  const r = Math.round(a[0] + (b[0] - a[0]) * amount);
  const g = Math.round(a[1] + (b[1] - a[1]) * amount);
  const bl = Math.round(a[2] + (b[2] - a[2]) * amount);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function createOverspeedGradients(
  ctx: CanvasRenderingContext2D,
  isDark: boolean,
  renderScale: number,
): OverspeedGradientCache {
  const scale = renderScale > 0 ? renderScale : 1;
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const pourPocket = ctx.createRadialGradient(
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    0,
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    OVERSPEED_R_CENTER_WELL,
  );
  if (isDark) {
    pourPocket.addColorStop(0, 'rgba(76, 5, 25, 0.68)');
    pourPocket.addColorStop(0.36, 'rgba(116, 12, 42, 0.74)');
    pourPocket.addColorStop(0.74, 'rgba(190, 18, 60, 0.92)');
    pourPocket.addColorStop(1, 'rgba(244, 63, 94, 0.98)');
  } else {
    pourPocket.addColorStop(0, 'rgba(153, 27, 27, 0.72)');
    pourPocket.addColorStop(0.38, 'rgba(185, 28, 28, 0.78)');
    pourPocket.addColorStop(0.75, 'rgba(220, 38, 38, 0.92)');
    pourPocket.addColorStop(1, 'rgba(239, 68, 68, 0.98)');
  }

  const pourRim = ctx.createRadialGradient(
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    0,
    DIAL_CENTER_X,
    DIAL_CENTER_Y,
    OVERSPEED_R_CENTER_WELL,
  );
  if (isDark) {
    pourRim.addColorStop(0, 'rgba(244, 63, 94, 0)');
    pourRim.addColorStop(0.46, 'rgba(244, 63, 94, 0.10)');
    pourRim.addColorStop(0.80, 'rgba(244, 63, 94, 0.70)');
    pourRim.addColorStop(1, 'rgba(244, 63, 94, 0.98)');
  } else {
    pourRim.addColorStop(0, 'rgba(220, 38, 38, 0)');
    pourRim.addColorStop(0.46, 'rgba(220, 38, 38, 0.10)');
    pourRim.addColorStop(0.80, 'rgba(220, 38, 38, 0.70)');
    pourRim.addColorStop(1, 'rgba(239, 68, 68, 0.98)');
  }

  ctx.restore();
  return {
    key: `${isDark ? 'd' : 'l'}|${scale.toFixed(4)}`,
    pourPocket,
    pourRim,
  };
}

export interface DynamicDialFrameOptions {
  kind: DialKind;
  isDark: boolean;
  glowEnabled: boolean;
  renderScale: number;
  ratio: number;
  angleDeg: number;
  wake: number;
  sportBlend: number;
  redlineProximity: number;
  shiftLightIntensity: number;
  isShiftPulseActive: boolean;
  pointerCss: string;
  accentCss: string;
  coreCss: string;
  ambientCss: string;
  rubyCss: string;
  textMutedCss: string;
  rpmPointerIsRuby: boolean;
  lighting: LiveScaleLighting;
  atlas: DialLabelAtlas | null;
  glare: SharedGlareSprite | null;
  overspeed?: OverspeedRenderOptions | null;
}

/**
 * Renders the 60 FPS dynamic foreground layer: corona, ruby proximity boost, LED comet trail,
 * shift crown, live scale (batched vector ticks + pre-baked label atlas), active inner arc,
 * optical needle, and shared sapphire glass sprite on top. Zero `fillText`, `shadowBlur`,
 * `createRadialGradient`, or composite-op switching inside the per-frame path.
 */
export function renderDynamicDialCanvas(
  ctx: CanvasRenderingContext2D,
  opt: DynamicDialFrameOptions,
): void {
  const viewBoxX = opt.kind === 'speed' ? 0 : 26;
  const ratio = clamp01(opt.ratio);
  const wake = clamp01(opt.wake);
  const startRad = degToRad(DUAL_DIAL_START_DEG);
  const angleRad = degToRad(opt.angleDeg);
  const isSpeed = opt.kind === 'speed';
  const isLight = !opt.isDark;
  const os = opt.overspeed ?? null;
  const critCss = opt.isDark ? CRIT_NIGHT : CRIT_DAY;
  const speedBlueDim = isSpeed && os ? clamp01(os.blueDim) : 1;
  const tachoBlueDim = !isSpeed && os ? clamp01(os.tachoBlueDim) : 1;
  const pointerDim = isSpeed ? speedBlueDim : opt.rpmPointerIsRuby ? 1 : tachoBlueDim;
  const coronaDim = isSpeed ? speedBlueDim : opt.isShiftPulseActive ? 1 : tachoBlueDim;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(opt.renderScale, 0, 0, opt.renderScale, -viewBoxX * opt.renderScale, 0);

  // 0. Speed-only overspeed pour into central well + rim halo (cached radial gradients)
  if (isSpeed && os) {
    if (os.coreDeepAlpha > 0.002 && os.pourPocketGrad) {
      ctx.globalAlpha = clamp01(os.coreDeepAlpha);
      ctx.fillStyle = os.pourPocketGrad;
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, OVERSPEED_R_CENTER_WELL, 0, Math.PI * 2);
      ctx.fill();
    }
    if (os.coreRimAlpha > 0.002 && os.pourRimGrad) {
      ctx.globalAlpha = clamp01(os.coreRimAlpha);
      ctx.fillStyle = os.pourRimGrad;
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, OVERSPEED_R_CENTER_WELL, 0, Math.PI * 2);
      ctx.fill();
    }
    if (os.coreRingAlpha > 0.002) {
      const ringAlpha = clamp01(os.coreRingAlpha);
      ctx.strokeStyle = critCss;
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, OVERSPEED_R_CENTER_WELL, 0, Math.PI * 2);
      ctx.lineWidth = 10;
      ctx.globalAlpha = ringAlpha * 0.28;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, OVERSPEED_R_CENTER_WELL, 0, Math.PI * 2);
      ctx.lineWidth = 2.6;
      ctx.globalAlpha = ringAlpha;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 1. Outer ambient ring corona
  if (opt.glowEnabled) {
    const coronaOpacity =
      opt.kind === 'speed'
        ? opt.isDark
          ? (0.14 + opt.sportBlend * 0.18) * wake
          : 0.07
        : opt.isDark
          ? (0.14 + opt.sportBlend * 0.18 + opt.shiftLightIntensity * 0.24) * wake
          : 0.08;
    if (coronaOpacity > 0.002) {
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 204, 0, Math.PI * 2);
      ctx.strokeStyle =
        opt.kind === 'rpm' && opt.isShiftPulseActive ? opt.rubyCss : opt.ambientCss;
      ctx.lineWidth = opt.kind === 'rpm' && opt.isShiftPulseActive ? 8 : 6;
      ctx.globalAlpha = coronaOpacity * coronaDim;
      ctx.stroke();
    }
  }

  // 1b. RPM-only ruby redline proximity boost (matches legacy SVG dynamic rubyStop/deep/perimeter)
  if (opt.kind === 'rpm' && opt.redlineProximity > 0.002) {
    const rp = clamp01(opt.redlineProximity);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(
      DIAL_CENTER_X,
      DIAL_CENTER_Y,
      154,
      degToRad(REDLINE_START_DEG),
      degToRad(DUAL_DIAL_END_DEG),
    );
    ctx.strokeStyle = opt.isDark ? '#e11d48' : '#be123c';
    ctx.lineWidth = 66;
    ctx.globalAlpha = (opt.isDark ? 0.28 : 0.18) * rp;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      DIAL_CENTER_X,
      DIAL_CENTER_Y,
      155,
      degToRad(DEEP_REDLINE_START_DEG),
      degToRad(DUAL_DIAL_END_DEG),
    );
    ctx.strokeStyle = opt.isDark ? '#e11d48' : '#be123c';
    ctx.lineWidth = 62;
    ctx.globalAlpha = (opt.isDark ? 0.26 : 0.14) * rp;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      DIAL_CENTER_X,
      DIAL_CENTER_Y,
      187.5,
      degToRad(DEEP_REDLINE_START_DEG),
      degToRad(DUAL_DIAL_END_DEG),
    );
    ctx.strokeStyle = opt.isDark ? '#f43f5e' : '#be123c';
    ctx.lineWidth = 2.2 + 1.4 * rp;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.38 * rp;
    ctx.stroke();
  }

  // 2. Curved LED sweep trail behind needle (layered pure ctx.arc, zero dash tessellation)
  const sweepAvailable = opt.angleDeg - DUAL_DIAL_START_DEG;
  if (opt.glowEnabled && wake > 0.01 && sweepAvailable > 0.6) {
    const baseTrailAlpha =
      (opt.kind === 'speed' ? (opt.isDark ? 0.16 : 0.09) : opt.isDark ? 0.17 : 0.09) * wake;
    const outerSpan = Math.min(42, sweepAvailable);
    const outerStartDeg = opt.angleDeg - outerSpan;
    const bandCount = 3;
    ctx.strokeStyle = opt.pointerCss;
    ctx.lineWidth = 56;
    ctx.lineCap = 'butt';
    for (let i = 0; i < bandCount; i++) {
      const t0 = i / bandCount;
      const t1 = (i + 1) / bandCount;
      const segStart = outerStartDeg + outerSpan * t0;
      const segEnd = Math.min(opt.angleDeg, outerStartDeg + outerSpan * t1 + 0.2);
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 152, degToRad(segStart), degToRad(segEnd));
      ctx.globalAlpha = baseTrailAlpha * (0.34 + 0.66 * t1) * pointerDim;
      ctx.stroke();
    }

    const rimSpan = Math.min(26, sweepAvailable);
    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 186, degToRad(opt.angleDeg - rimSpan), angleRad);
    ctx.strokeStyle = opt.coreCss;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.globalAlpha =
      (opt.kind === 'speed'
        ? (opt.isDark ? 0.52 : 0.32)
        : opt.isDark
          ? 0.54
          : 0.32) *
      wake *
      pointerDim;
    ctx.stroke();
  }

  // 3. RPM-only restrained OEM shift-light crown near redline (>= 6350 RPM)
  if (opt.kind === 'rpm' && opt.shiftLightIntensity > 0.02) {
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 111, degToRad(248), degToRad(292));
    ctx.strokeStyle = opt.rubyCss;
    ctx.lineWidth = 4.5;
    ctx.globalAlpha = opt.shiftLightIntensity;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 111, degToRad(256), degToRad(284));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = opt.shiftLightIntensity * 0.85;
    ctx.stroke();
  }

  // 3a. Speed-only converging overspeed wave (under ticks/labels/needle)
  if (isSpeed && os && os.waveIntensity > 0.002) {
    const wi = clamp01(os.waveIntensity);
    const waveRadius = os.rRipple;
    const passes: ReadonlyArray<readonly [number, string, number]> = [
      [24, critCss, wi * (isLight ? 0.14 : 0.16)],
      [11, critCss, wi * (isLight ? 0.26 : 0.32)],
      [2.8, critCss, clamp01(wi * 0.92)],
      [1.1, CRIT_INNER, wi * (isLight ? 0.35 : 0.62)],
    ];
    ctx.lineCap = 'butt';
    for (const [lineWidth, strokeStyle, alpha] of passes) {
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, waveRadius, 0, Math.PI * 2);
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.globalAlpha = clamp01(alpha);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 3b. Live scale ticks (batched vector strokes + near-needle illumination)
  renderLiveScaleTicks(ctx, opt, wake);

  // 4. Luminous active inner speed / RPM arc (pure ctx.arc, zero shadowBlur)
  if (ratio > 0.004 && sweepAvailable > 0.2) {
    ctx.lineCap = 'round';
    if (opt.glowEnabled && opt.isDark) {
      ctx.beginPath();
      ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 102, startRad, angleRad);
      ctx.strokeStyle = opt.pointerCss;
      ctx.lineWidth = 18;
      ctx.globalAlpha =
        (opt.kind === 'rpm' ? (opt.isShiftPulseActive ? 0.32 : 0.2) : 0.18) * pointerDim;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 102, startRad, angleRad);
    ctx.strokeStyle = opt.pointerCss;
    ctx.lineWidth = 8;
    ctx.globalAlpha = (opt.kind === 'rpm' ? 0.9 : 0.86) * pointerDim;
    ctx.stroke();

    const cometSpan = Math.min(30, sweepAvailable);
    ctx.beginPath();
    ctx.arc(DIAL_CENTER_X, DIAL_CENTER_Y, 102, degToRad(opt.angleDeg - cometSpan), angleRad);
    ctx.strokeStyle = opt.coreCss;
    ctx.lineWidth = 3.4;
    ctx.globalAlpha =
      opt.kind === 'rpm' ? (opt.isDark ? 0.82 : 0.5) : opt.isDark ? 0.78 : 0.48;
    ctx.stroke();
  }

  // 4b. Live scale major numerals (pre-baked sprite atlas, drawn in physical pixels)
  renderLiveScaleLabels(ctx, opt, wake);
  ctx.setTransform(opt.renderScale, 0, 0, opt.renderScale, -viewBoxX * opt.renderScale, 0);
  ctx.globalAlpha = 1;

  // 5. Physically tangible rotated optical needle assembly
  if (wake > 0.005) {
    const needleMix = isSpeed && os ? clamp01(os.needleRedMix) : 0;
    const needlePointerCss =
      needleMix > 0.001 ? mixCssColors(opt.pointerCss, critCss, needleMix) : opt.pointerCss;
    ctx.save();
    ctx.translate(DIAL_CENTER_X, DIAL_CENTER_Y);
    ctx.rotate(angleRad);

    if (opt.glowEnabled) {
      ctx.fillStyle = needlePointerCss;
      const glowLayers: ReadonlyArray<
        readonly [number, number, number, number, number]
      > =
        opt.kind === 'rpm'
          ? [
              [90.5, -11.2, 188, -4.2, opt.isDark ? 0.12 : 0.07],
              [91.2, -8.4, 187.5, -2.7, opt.isDark ? 0.18 : 0.1],
              [92.0, -5.5, 187.0, -1.5, opt.isDark ? 0.26 : 0.14],
            ]
          : [
              [90.5, -11.2, 188, -4.2, opt.isDark ? 0.1 : 0.06],
              [91.2, -8.4, 187.5, -2.7, opt.isDark ? 0.16 : 0.09],
              [92.0, -5.5, 187.0, -1.5, opt.isDark ? 0.24 : 0.12],
            ];
      for (const [x0, y0, x1, y1, alpha] of glowLayers) {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x1, -y1);
        ctx.lineTo(x0, -y0);
        ctx.closePath();
        ctx.globalAlpha = alpha * wake;
        ctx.fill();
      }
    }

    const needleGrad = ctx.createLinearGradient(93, 0, 186.5, 0);
    needleGrad.addColorStop(0, needlePointerCss);
    needleGrad.addColorStop(0.68, opt.coreCss);
    needleGrad.addColorStop(1, '#ffffff');
    ctx.beginPath();
    ctx.moveTo(93, -2.6);
    ctx.lineTo(186.5, -0.9);
    ctx.lineTo(186.5, 0.9);
    ctx.lineTo(93, 2.6);
    ctx.closePath();
    ctx.fillStyle = needleGrad;
    ctx.globalAlpha = 0.96 * wake;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(95, 0);
    ctx.lineTo(185.5, 0);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    ctx.globalAlpha = (opt.isDark ? 0.96 : opt.kind === 'rpm' ? 0.8 : 0.78) * wake;
    ctx.stroke();

    // Pivot jewel highlights
    ctx.beginPath();
    ctx.arc(102, 0, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = needlePointerCss;
    ctx.globalAlpha = (opt.isDark ? (opt.kind === 'rpm' ? 0.36 : 0.35) : 0.2) * wake;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(102, 0, 3.4, 0, Math.PI * 2);
    ctx.fillStyle = opt.coreCss;
    ctx.globalAlpha = wake;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(102, 0, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = wake;
    ctx.fill();

    ctx.restore();
  }

  // 6. Shared sapphire crystal glass specular overlay (always topmost; 1:1 sprite blit)
  ctx.globalAlpha = 1;
  if (opt.glare) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dx = Math.round((opt.glare.logicalX - viewBoxX) * opt.renderScale);
    const dy = Math.round(opt.glare.logicalY * opt.renderScale);
    ctx.drawImage(opt.glare.canvas, dx, dy);
  } else {
    ctx.setTransform(opt.renderScale, 0, 0, opt.renderScale, -viewBoxX * opt.renderScale, 0);
    drawSapphireGlassOverlay(ctx, opt.isDark);
  }

  ctx.restore();
}
