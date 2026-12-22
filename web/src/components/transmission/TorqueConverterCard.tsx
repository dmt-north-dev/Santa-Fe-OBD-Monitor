import { useContext, useId, useMemo } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { EcuAccStandbyContext } from '../ui/ThermalGauge';
import {
  buildTrailArcSegments,
  computeScaleProximity,
  lerpRgb,
  rgbToCss,
  type RgbColor,
  type SpringConfig,
} from '../../utils/dualDialsPhysics';
import {
  describeSvgArc,
  formatRpmDisplay,
  polarToCartesian,
} from '../../utils/fullscreenDash';
import {
  buildSmoothSvgPath,
  useSpringNumber,
} from './useTransmissionMotion';

interface TorqueConverterCardProps {
  tccSlipRpm: number;
  tccLocked: boolean;
  rpm: number;
  slipHistory: number[];
  hasData?: boolean;
  hasRpmData?: boolean;
  isDark: boolean;
  glowEnabled: boolean;
}

const SLIP_MAX = 200;
const DIAL_CX = 140;
const DIAL_CY = 128;
const SLIP_START_DEG = 160; // 0 rpm (lower-left)
const SLIP_END_DEG = 380; // 200 rpm (lower-right, 100 at 270° top)
const SLIP_SWEEP_DEG = SLIP_END_DEG - SLIP_START_DEG; // 220°

const SLIP_SPRING_CONFIG: SpringConfig = {
  stiffness: 170,
  damping: 22,
  precision: 0.08,
};

function computeSlipRgb(slipRpm: number, isDark: boolean): RgbColor {
  const emerald: RgbColor = isDark
    ? { r: 52, g: 211, b: 153 }
    : { r: 5, g: 150, b: 105 };
  const amber: RgbColor = isDark
    ? { r: 245, g: 158, b: 11 }
    : { r: 217, g: 119, b: 6 };
  const ruby: RgbColor = isDark
    ? { r: 244, g: 63, b: 94 }
    : { r: 220, g: 38, b: 38 };

  if (slipRpm <= 25) return emerald;
  if (slipRpm <= 135) {
    return lerpRgb(emerald, amber, (slipRpm - 25) / 110);
  }
  return lerpRgb(amber, ruby, Math.min(1, (slipRpm - 135) / 55));
}

export function TorqueConverterCard({
  tccSlipRpm,
  tccLocked,
  rpm,
  slipHistory,
  hasData = true,
  hasRpmData = true,
  isDark,
  glowEnabled,
}: TorqueConverterCardProps) {
  const uid = useId().replace(/:/g, '');
  const id = (name: string) => `tx-tcc-${uid}-${name}`;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;

  const isLive = hasData && Number.isFinite(tccSlipRpm);
  const clampedTarget = isLive ? Math.max(0, Math.min(SLIP_MAX, tccSlipRpm)) : 0;
  const smoothedSlip = useSpringNumber(clampedTarget, SLIP_SPRING_CONFIG, 0);

  const slipRatio = isLive ? Math.max(0, Math.min(1, smoothedSlip / SLIP_MAX)) : 0;
  const needleAngleDeg = SLIP_START_DEG + slipRatio * SLIP_SWEEP_DEG;

  const activeRgb: RgbColor = isLive
    ? computeSlipRgb(smoothedSlip, isDark)
    : isDark
      ? { r: 100, g: 116, b: 139 }
      : { r: 100, g: 116, b: 139 };
  const activeColor = rgbToCss(activeRgb);
  const coreColor = rgbToCss(
    lerpRgb(activeRgb, { r: 248, g: 252, b: 255 }, isDark ? 0.72 : 0.48),
  );
  const emeraldZoneColor = isDark ? '#34d399' : '#059669';
  const rubyZoneColor = isDark ? '#e11d48' : '#dc2626';

  // Badge styling adapts cleanly to data availability, lock status & slip severity
  const isHighSlip = isLive && !tccLocked && tccSlipRpm >= 160;
  const badgeStyle = !isLive
    ? {
        bg: isDark ? 'rgba(30, 41, 59, 0.7)' : 'rgba(226, 232, 240, 0.75)',
        border: isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.42)',
        text: isDark ? '#94a3b8' : '#475569',
        shadow: undefined,
      }
    : tccLocked
      ? {
          bg: isDark ? 'rgba(16, 48, 38, 0.85)' : '#d1fae5',
          border: isDark ? 'rgba(52, 211, 153, 0.48)' : 'rgba(5, 150, 105, 0.42)',
          text: isDark ? '#4ade80' : '#065f46',
          shadow:
            glowEnabled && isDark
              ? '0 0 12px rgba(52, 211, 153, 0.24)'
              : undefined,
        }
      : isHighSlip
        ? {
            bg: isDark ? 'rgba(58, 22, 28, 0.85)' : '#fee2e2',
            border: isDark ? 'rgba(244, 63, 94, 0.5)' : 'rgba(220, 38, 38, 0.45)',
            text: isDark ? '#fb7185' : '#991b1b',
            shadow:
              glowEnabled && isDark
                ? '0 0 12px rgba(244, 63, 94, 0.24)'
                : undefined,
          }
        : {
            bg: isDark ? 'rgba(46, 35, 16, 0.85)' : '#fef3c7',
            border: isDark ? 'rgba(245, 158, 11, 0.46)' : 'rgba(217, 119, 6, 0.45)',
            text: isDark ? '#fbbf24' : '#92400e',
            shadow:
              glowEnabled && isDark
                ? '0 0 10px rgba(245, 158, 11, 0.2)'
                : undefined,
          };

  // Scale ticks (every 5 rpm = 41 ticks, major every 20 rpm = 11 crisp numerals)
  const scaleTicks = useMemo(() => {
    const items: Array<{
      value: number;
      deg: number;
      isMajor: boolean;
      isMedium: boolean;
      isGreen: boolean;
      isRed: boolean;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      labelPos?: { x: number; y: number };
    }> = [];

    for (let v = 0; v <= SLIP_MAX; v += 5) {
      const ratio = v / SLIP_MAX;
      const deg = SLIP_START_DEG + ratio * SLIP_SWEEP_DEG;
      const isMajor = v % 20 === 0;
      const isMedium = v % 10 === 0 && !isMajor;
      const outerR = 100.5;
      const innerR = isMajor ? 88.5 : isMedium ? 92.8 : 95.8;
      const p1 = polarToCartesian(DIAL_CX, DIAL_CY, innerR, deg);
      const p2 = polarToCartesian(DIAL_CX, DIAL_CY, outerR, deg);
      items.push({
        value: v,
        deg,
        isMajor,
        isMedium,
        isGreen: v <= 20,
        isRed: v >= 160,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        labelPos: isMajor
          ? polarToCartesian(DIAL_CX, DIAL_CY, 71.5, deg)
          : undefined,
      });
    }
    return items;
  }, []);

  const greenZoneArc = useMemo(
    () =>
      describeSvgArc(
        DIAL_CX,
        DIAL_CY,
        95.5,
        SLIP_START_DEG,
        SLIP_START_DEG + (20 / SLIP_MAX) * SLIP_SWEEP_DEG,
      ),
    [],
  );
  const redZoneArc = useMemo(
    () =>
      describeSvgArc(
        DIAL_CX,
        DIAL_CY,
        95.5,
        SLIP_START_DEG + (160 / SLIP_MAX) * SLIP_SWEEP_DEG,
        SLIP_END_DEG,
      ),
    [],
  );
  const topBezelSheenArc = useMemo(
    () => describeSvgArc(DIAL_CX, DIAL_CY, 111.5, 205, 335),
    [],
  );

  // Curved comet trail from 0 up to live smoothed needle angle
  const trailSegments = useMemo(
    () =>
      isLive
        ? buildTrailArcSegments(needleAngleDeg, SLIP_START_DEG, 185, 14)
        : [],
    [isLive, needleAngleDeg],
  );

  // Tapered physical 3D optical blade riding cleanly over the tick ring without covering numerals
  const needleTail = polarToCartesian(DIAL_CX, DIAL_CY, 79.5, needleAngleDeg);
  const needleTip = polarToCartesian(DIAL_CX, DIAL_CY, 102.5, needleAngleDeg);
  const needleLeft = polarToCartesian(DIAL_CX, DIAL_CY, 80.5, needleAngleDeg - 2.35);
  const needleRight = polarToCartesian(DIAL_CX, DIAL_CY, 80.5, needleAngleDeg + 2.35);
  // Subtle offset shadow cast by needle onto recessed dial face
  const shadowTail = polarToCartesian(DIAL_CX + 1.5, DIAL_CY + 2.2, 80, needleAngleDeg);
  const shadowTip = polarToCartesian(DIAL_CX + 1.5, DIAL_CY + 2.2, 102, needleAngleDeg);

  const bezelReflectArc = describeSvgArc(
    DIAL_CX,
    DIAL_CY,
    105.2,
    Math.max(SLIP_START_DEG, needleAngleDeg - 20),
    Math.min(SLIP_END_DEG, needleAngleDeg + 20),
  );

  // Mini 60s slip history chart geometry (SVG viewBox 0 0 212 66)
  const chartGeom = useMemo(() => {
    const xMin = 24;
    const xMax = 202;
    const yTop = 8;
    const yBottom = 50;
    const count = Math.max(2, slipHistory.length);
    const pts = slipHistory.map((v, idx) => {
      const normY = Math.max(0, Math.min(1, v / SLIP_MAX));
      const x = xMin + (idx / (count - 1)) * (xMax - xMin);
      const y = yBottom - normY * (yBottom - yTop);
      return { x, y };
    });
    const line = buildSmoothSvgPath(pts, yTop, yBottom);
    const last = pts[pts.length - 1] ?? { x: xMax, y: yBottom };
    const area =
      pts.length > 1
        ? `${line} L ${last.x.toFixed(1)} ${yBottom} L ${pts[0].x.toFixed(1)} ${yBottom} Z`
        : '';
    return { line, area, last, xMin, xMax, yTop, yBottom };
  }, [slipHistory]);

  const maxSlipRpm = useMemo(() => {
    let peak = tccSlipRpm;
    for (const v of slipHistory) {
      if (v > peak) peak = v;
    }
    return Math.round(peak);
  }, [tccSlipRpm, slipHistory]);

  return (
    <section className="tx-card tx-enter-3 min-h-0">
      <header className="tx-card-header">
        <div className="flex min-w-0 items-center gap-2">
          {/* Minimalist torque converter / clutch concentric vector icon */}
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-[var(--text-secondary)]"
            aria-hidden="true"
          >
            <ellipse cx="12" cy="12" rx="4" ry="7.5" />
            <path d="M6.4 5.8a9 9 0 0 0 0 12.4" />
            <path d="M17.6 5.8a9 9 0 0 1 0 12.4" />
            <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
          </svg>
          <h2 className="truncate text-[13px] font-semibold tracking-[0.05em] text-[var(--text-primary)]">
            ГИДРОТРАНСФОРМАТОР (ГДТ)
          </h2>
        </div>

        <span
          data-testid="tcc-status-badge"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold tracking-[0.04em] whitespace-nowrap transition-colors duration-250"
          style={{
            backgroundColor: badgeStyle.bg,
            border: `1px solid ${badgeStyle.border}`,
            color: badgeStyle.text,
            boxShadow: badgeStyle.shadow,
          }}
        >
          {isLive &&
            (tccLocked ? (
              <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <Unlock className="h-3 w-3 shrink-0" aria-hidden="true" />
            ))}
          <span>
            {!isLive
              ? isAccStandby
                ? '—'
                : 'Нет данных ЭБУ'
              : tccLocked
                ? 'ЗАБЛОК.'
                : 'РАЗБЛОК.'}
          </span>
        </span>
      </header>

      {/* Body: Maximized 3D recessed dial with clean vertical separation above mini-telemetry strip */}
      <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-1.5 px-3 pt-0.5 pb-2.5 [@media(max-height:640px)]:gap-1 [@media(max-height:640px)]:pb-1.5">
        {/* Main 3D 0-200 Slip Gauge */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center">
          <svg
            viewBox="0 0 280 186"
            preserveAspectRatio="xMidYMid meet"
            className="h-full w-full select-none"
            role="img"
            aria-label={
              isLive
                ? `Проскальзывание ГДТ: ${tccSlipRpm} об/мин, ${tccLocked ? 'заблокирован' : 'разблокирован'}`
                : isAccStandby
                  ? 'Проскальзывание ГДТ: —'
                  : 'Проскальзывание ГДТ: нет данных ЭБУ'
            }
          >
            <defs>
              {/* Multi-stop CNC-machined brushed titanium outer bezel */}
              <linearGradient id={id('bezel-outer')} x1="12%" y1="4%" x2="88%" y2="96%">
                <stop offset="0%" stopColor={isDark ? '#c6d6ea' : '#94a3b8'} />
                <stop offset="20%" stopColor={isDark ? '#54647a' : '#f1f5f9'} />
                <stop offset="40%" stopColor={isDark ? '#242e3e' : '#cbd5e1'} />
                <stop offset="58%" stopColor={isDark ? '#8a9bb3' : '#64748b'} />
                <stop offset="80%" stopColor={isDark ? '#1c2432' : '#e2e8f0'} />
                <stop offset="100%" stopColor={isDark ? '#a8b9d0' : '#475569'} />
              </linearGradient>

              <linearGradient id={id('bezel-main')} x1="0%" y1="14%" x2="100%" y2="86%">
                <stop offset="0%" stopColor={isDark ? '#788aa4' : '#64748b'} />
                <stop offset="24%" stopColor={isDark ? '#242f40' : '#e2e8f0'} />
                <stop offset="48%" stopColor={isDark ? '#5c6c84' : '#94a3b8'} />
                <stop offset="72%" stopColor={isDark ? '#171f2b' : '#f8fafc'} />
                <stop offset="100%" stopColor={isDark ? '#8294ad' : '#475569'} />
              </linearGradient>

              <linearGradient id={id('bezel-inner')} x1="18%" y1="0%" x2="82%" y2="100%">
                <stop offset="0%" stopColor={isDark ? '#eef6ff' : '#ffffff'} stopOpacity={isDark ? 0.78 : 0.96} />
                <stop offset="42%" stopColor={isDark ? '#4d5d75' : '#94a3b8'} stopOpacity="0.38" />
                <stop offset="100%" stopColor={isDark ? '#b0c3dc' : '#475569'} stopOpacity={isDark ? 0.56 : 0.7} />
              </linearGradient>

              <linearGradient id={id('bezel-glint')} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="50%" stopColor="#eef6ff" stopOpacity={isDark ? 0.45 : 0.88} />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              {/* Deep OLED dial substrate */}
              <radialGradient id={id('dial-face')} cx="50%" cy="44%" r="55%">
                <stop offset="0%" stopColor={isDark ? '#1e2b3e' : '#ffffff'} />
                <stop offset="48%" stopColor={isDark ? '#101826' : '#f4f7fb'} />
                <stop offset="84%" stopColor={isDark ? '#080e17' : '#e2e8f0'} />
                <stop offset="100%" stopColor={isDark ? '#03060b' : '#cbd5e1'} />
              </radialGradient>

              {/* Deep cylindrical ambient occlusion dial rim shadow */}
              <radialGradient id={id('ao-wall')} cx="50%" cy="50%" r="50%">
                <stop offset="62%" stopColor="#000000" stopOpacity="0" />
                <stop offset="84%" stopColor="#000000" stopOpacity={isDark ? 0.42 : 0.08} />
                <stop offset="94%" stopColor="#000000" stopOpacity={isDark ? 0.8 : 0.2} />
                <stop offset="100%" stopColor="#000000" stopOpacity={isDark ? 0.96 : 0.34} />
              </radialGradient>

              {/* Stepped recessed inner dish behind slip readout */}
              <radialGradient id={id('inner-dish')} cx="50%" cy="40%" r="56%">
                <stop offset="0%" stopColor={isDark ? '#1d2b40' : '#ffffff'} />
                <stop offset="68%" stopColor={isDark ? '#0e1624' : '#f1f5f9'} />
                <stop offset="100%" stopColor={isDark ? '#060a12' : '#d8e2ee'} />
              </radialGradient>

              <linearGradient id={id('dish-ring')} x1="20%" y1="0%" x2="80%" y2="100%">
                <stop offset="0%" stopColor={isDark ? '#c6dbf5' : '#ffffff'} stopOpacity={isDark ? 0.38 : 0.9} />
                <stop offset="50%" stopColor={isDark ? '#475569' : '#94a3b8'} stopOpacity="0.2" />
                <stop offset="100%" stopColor={isDark ? '#94a3b8' : '#475569'} stopOpacity={isDark ? 0.3 : 0.42} />
              </linearGradient>

              {/* Diagonal optical brushed sheen */}
              <linearGradient id={id('dial-sheen')} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="47%" stopColor="#dbeafe" stopOpacity={isDark ? 0.05 : 0.2} />
                <stop offset="53%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              {/* Anti-reflective curved sapphire crystal dome glare */}
              <linearGradient id={id('sapphire')} x1="16%" y1="2%" x2="72%" y2="68%">
                <stop offset="0%" stopColor={isDark ? '#e0f2fe' : '#ffffff'} stopOpacity={isDark ? 0.115 : 0.56} />
                <stop offset="34%" stopColor={isDark ? '#93c5fd' : '#ffffff'} stopOpacity={isDark ? 0.035 : 0.16} />
                <stop offset="58%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              <clipPath id={id('glass-clip')}>
                <circle cx={DIAL_CX} cy={DIAL_CY} r="103.5" />
              </clipPath>
            </defs>

            {/* Multi-stage outer cast housing shadow */}
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY + 4}
              r="119"
              fill="none"
              stroke={isDark ? 'rgba(0, 0, 0, 0.78)' : 'rgba(15, 23, 42, 0.16)'}
              strokeWidth="9.5"
              aria-hidden="true"
            />

            {/* Dial substrate */}
            <circle cx={DIAL_CX} cy={DIAL_CY} r="113" fill={`url(#${id('dial-face')})`} />

            {/* Concentric precision lathe micro-grooves + diagonal brushed metal sheen */}
            <g aria-hidden="true">
              {[62, 68, 74, 80, 86, 92, 98].map((r, idx) => (
                <circle
                  key={r}
                  cx={DIAL_CX}
                  cy={DIAL_CY}
                  r={r}
                  fill="none"
                  stroke={isDark ? '#d6e5f8' : '#334155'}
                  strokeWidth={idx % 2 === 0 ? 0.6 : 0.35}
                  opacity={isDark ? (idx % 2 === 0 ? 0.062 : 0.032) : 0.062}
                />
              ))}
              <circle
                cx={DIAL_CX}
                cy={DIAL_CY}
                r="103.5"
                fill={`url(#${id('dial-sheen')})`}
                transform={`rotate(-28 ${DIAL_CX} ${DIAL_CY})`}
              />
            </g>

            {/* Deep cylindrical ambient occlusion bowl shadow */}
            <circle cx={DIAL_CX} cy={DIAL_CY} r="104.5" fill={`url(#${id('ao-wall')})`} />

            {/* Emerald norm zone (0-20) & muted ruby high-slip zone (160-200) */}
            <g aria-hidden="true">
              <path
                d={greenZoneArc}
                fill="none"
                stroke={emeraldZoneColor}
                strokeWidth="9.5"
                strokeLinecap="butt"
                opacity={isDark ? 0.26 : 0.24}
              />
              <path
                d={greenZoneArc}
                fill="none"
                stroke={emeraldZoneColor}
                strokeWidth="2.6"
                strokeLinecap="round"
                opacity={isDark ? 0.92 : 0.82}
              />
              <path
                d={redZoneArc}
                fill="none"
                stroke={rubyZoneColor}
                strokeWidth="9.5"
                strokeLinecap="butt"
                opacity={isDark ? 0.24 : 0.2}
              />
              <path
                d={redZoneArc}
                fill="none"
                stroke={rubyZoneColor}
                strokeWidth="2.6"
                strokeLinecap="round"
                opacity={isDark ? 0.85 : 0.76}
              />
            </g>

            {/* Curved optical comet light trail from 0 to needle */}
            <g aria-hidden="true">
              {trailSegments.map((seg) => (
                <path
                  key={seg.index}
                  d={describeSvgArc(DIAL_CX, DIAL_CY, 94.5, seg.startDeg, seg.endDeg)}
                  fill="none"
                  stroke={activeColor}
                  strokeWidth={7.8 * seg.widthFactor}
                  strokeLinecap="round"
                  opacity={seg.opacity * (isDark ? 0.52 : 0.34)}
                />
              ))}
            </g>

            {/* Precision laser-etched ticks & scale numerals with needle proximity reflection */}
            <g aria-hidden="true">
              {scaleTicks.map((t) => {
                const prox = isLive
                  ? computeScaleProximity(t.deg, needleAngleDeg, 22)
                  : 0;
                const baseStroke = t.isGreen
                  ? emeraldZoneColor
                  : t.isRed
                    ? rubyZoneColor
                    : isDark
                      ? '#9eb0c8'
                      : '#64748b';
                const stroke = prox > 0.35 ? activeColor : baseStroke;
                const opacity = Math.min(
                  1,
                  (t.isMajor ? 0.88 : t.isMedium ? 0.56 : 0.34) + prox * 0.55,
                );

                return (
                  <g key={t.value}>
                    <line
                      x1={t.x1}
                      y1={t.y1}
                      x2={t.x2}
                      y2={t.y2}
                      stroke={stroke}
                      strokeWidth={t.isMajor ? 1.85 : t.isMedium ? 1.1 : 0.85}
                      strokeLinecap="round"
                      opacity={opacity}
                    />
                    {t.labelPos && (
                      <text
                        x={t.labelPos.x}
                        y={t.labelPos.y + 3.8}
                        textAnchor="middle"
                        className="font-telemetry tabular-nums"
                        fontSize="11.2"
                        fontWeight={prox > 0.45 ? '700' : '600'}
                        fill={
                          prox > 0.42
                            ? isDark
                              ? '#f4f9ff'
                              : activeColor
                            : t.isRed
                              ? isDark
                                ? '#fca5a5'
                                : '#b91c1c'
                              : isDark
                                ? '#b1c0d4'
                                : '#475569'
                        }
                        opacity={0.78 + prox * 0.22}
                      >
                        {t.value}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Stepped recessed central telemetry dish */}
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY + 1.5}
              r="55.5"
              fill="none"
              stroke={isDark ? 'rgba(0, 0, 0, 0.7)' : 'rgba(15, 23, 42, 0.14)'}
              strokeWidth="2.8"
              aria-hidden="true"
            />
            <circle cx={DIAL_CX} cy={DIAL_CY} r="55" fill={`url(#${id('inner-dish')})`} />
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY}
              r="55"
              fill="none"
              stroke={`url(#${id('dish-ring')})`}
              strokeWidth="1.35"
            />

            {/* Multi-stage CNC brushed titanium bezel */}
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY}
              r="116.8"
              fill="none"
              stroke={`url(#${id('bezel-outer')})`}
              strokeWidth="3.8"
            />
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY}
              r="111.2"
              fill="none"
              stroke={`url(#${id('bezel-main')})`}
              strokeWidth="8.2"
            />
            <path
              d={topBezelSheenArc}
              fill="none"
              stroke={`url(#${id('bezel-glint')})`}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            {/* Fine machined groove inside titanium bezel */}
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY}
              r="107.2"
              fill="none"
              stroke={isDark ? 'rgba(4, 7, 13, 0.78)' : 'rgba(51, 65, 85, 0.24)'}
              strokeWidth="1.2"
            />
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY}
              r="105.6"
              fill="none"
              stroke={`url(#${id('bezel-inner')})`}
              strokeWidth="2.1"
            />
            <circle
              cx={DIAL_CX}
              cy={DIAL_CY}
              r="103.5"
              fill="none"
              stroke={isDark ? 'rgba(2, 4, 8, 0.94)' : 'rgba(15, 23, 42, 0.26)'}
              strokeWidth="2"
            />

            {/* Localized optical light reflection cast by needle onto inner titanium bezel */}
            {isLive && glowEnabled && (
              <path
                d={bezelReflectArc}
                fill="none"
                stroke={activeColor}
                strokeWidth="3.2"
                strokeLinecap="round"
                opacity={isDark ? 0.76 : 0.4}
              />
            )}

            {/* Physical offset shadow cast by optical needle onto dial face */}
            <line
              x1={shadowTail.x}
              y1={shadowTail.y}
              x2={shadowTip.x}
              y2={shadowTip.y}
              stroke="#000000"
              strokeWidth="4.5"
              strokeLinecap="round"
              opacity={isLive ? (isDark ? 0.55 : 0.16) : 0.18}
              aria-hidden="true"
            />

            {/* Sharp 3D optical glowing needle with white hot inner filament */}
            <g
              opacity={isLive ? 1 : 0.45}
              aria-hidden="true"
            >
              {isLive && glowEnabled && (
                <line
                  x1={needleTail.x}
                  y1={needleTail.y}
                  x2={needleTip.x}
                  y2={needleTip.y}
                  stroke={activeColor}
                  strokeWidth={isDark ? 7 : 5}
                  strokeLinecap="round"
                  opacity={isDark ? 0.28 : 0.18}
                />
              )}
              <polygon
                points={`${needleTip.x},${needleTip.y} ${needleLeft.x},${needleLeft.y} ${needleRight.x},${needleRight.y}`}
                fill={activeColor}
                opacity="0.98"
              />
              <line
                x1={needleTail.x}
                y1={needleTail.y}
                x2={needleTip.x}
                y2={needleTip.y}
                stroke={coreColor}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </g>

            {/* Curved sapphire crystal specular dome above needle */}
            <g clipPath={`url(#${id('glass-clip')})`} aria-hidden="true">
              <ellipse
                cx={DIAL_CX - 18}
                cy={DIAL_CY - 62}
                rx="96"
                ry="54"
                fill={`url(#${id('sapphire')})`}
                transform={`rotate(-14 ${DIAL_CX - 18} ${DIAL_CY - 62})`}
              />
              <path
                d={`M ${DIAL_CX - 74} ${DIAL_CY - 68} A 101 101 0 0 1 ${DIAL_CX + 74} ${DIAL_CY - 68}`}
                fill="none"
                stroke={isDark ? 'rgba(186, 230, 253, 0.17)' : 'rgba(255, 255, 255, 0.74)'}
                strokeWidth="1.1"
                strokeLinecap="round"
              />
            </g>

            {/* Center slip readout inside recessed dish */}
            <text
              x={DIAL_CX}
              y={DIAL_CY - 23}
              textAnchor="middle"
              className="font-ui"
              fontSize="6.8"
              fontWeight="600"
              letterSpacing="0.03em"
              fill={isDark ? '#9eb0c8' : '#64748b'}
            >
              ПРОСКАЛЬЗЫВАНИЕ
            </text>
            <text
              data-testid="tcc-slip-value"
              x={DIAL_CX}
              y={DIAL_CY + 16}
              textAnchor="middle"
              className="font-telemetry tabular-nums"
              fontSize="43"
              fontWeight="700"
              fill={
                !isLive
                  ? isDark
                    ? '#64748b'
                    : '#94a3b8'
                  : tccSlipRpm >= 160
                    ? activeColor
                    : isDark
                      ? '#f4f8fd'
                      : '#0f172a'
              }
            >
              {isLive ? tccSlipRpm : '—'}
            </text>
            <text
              x={DIAL_CX}
              y={DIAL_CY + 34}
              textAnchor="middle"
              className="font-ui"
              fontSize="11.5"
              fontWeight="500"
              fill={isDark ? '#8fa1b9' : '#64748b'}
              opacity={isLive ? 1 : 0.6}
            >
              об/мин
            </text>
          </svg>
        </div>

        {/* Lower Recessed Mini-Telemetry Strip (60s live slip chart + non-duplicated GDT metrics) */}
        <div className="tx-recessed relative z-10 grid shrink-0 grid-cols-[1.15fr_1fr] items-center gap-2.5 px-2.5 py-1.5 [@media(max-height:640px)]:py-1">
          {/* Left: Live 60-second slip mini-chart (0-200) */}
          <div className="min-w-0">
            <svg
              viewBox="0 0 212 66"
              className="h-[56px] w-full overflow-visible [@media(max-height:640px)]:h-[48px]"
              role="img"
              aria-label="График проскальзывания ГДТ за 60 секунд"
            >
              <defs>
                <linearGradient id={id('slip-area')} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={activeColor} stopOpacity={isDark ? 0.36 : 0.25} />
                  <stop offset="100%" stopColor={activeColor} stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {[
                { val: '200', y: chartGeom.yTop },
                { val: '100', y: (chartGeom.yTop + chartGeom.yBottom) / 2 },
                { val: '0', y: chartGeom.yBottom },
              ].map((row) => (
                <g key={row.val}>
                  <line
                    x1={chartGeom.xMin}
                    y1={row.y}
                    x2={chartGeom.xMax}
                    y2={row.y}
                    stroke={isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.2)'}
                    strokeWidth="0.75"
                  />
                  <text
                    x={chartGeom.xMin - 4}
                    y={row.y + 3}
                    textAnchor="end"
                    className="font-telemetry tabular-nums"
                    fontSize="8.2"
                    fill={isDark ? '#6f8097' : '#64748b'}
                  >
                    {row.val}
                  </text>
                </g>
              ))}

              {[0, 10, 20, 30, 40, 50, 60].map((sec, idx) => {
                const x =
                  chartGeom.xMin + (idx / 6) * (chartGeom.xMax - chartGeom.xMin);
                return (
                  <g key={sec}>
                    <line
                      x1={x}
                      y1={chartGeom.yTop}
                      x2={x}
                      y2={chartGeom.yBottom}
                      stroke={isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(100, 116, 139, 0.12)'}
                      strokeWidth="0.7"
                    />
                    <text
                      x={x}
                      y={62}
                      textAnchor={idx === 6 ? 'end' : idx === 0 ? 'start' : 'middle'}
                      className="font-telemetry tabular-nums"
                      fontSize="8"
                      fill={isDark ? '#6f8097' : '#64748b'}
                    >
                      {sec === 60 ? '60 с' : sec}
                    </text>
                  </g>
                );
              })}

              {isLive && slipHistory.length > 0 ? (
                <>
                  {chartGeom.area && (
                    <path d={chartGeom.area} fill={`url(#${id('slip-area')})`} />
                  )}
                  {chartGeom.line && (
                    <>
                      {glowEnabled && isDark && (
                        <path
                          d={chartGeom.line}
                          fill="none"
                          stroke={activeColor}
                          strokeWidth="3.6"
                          strokeLinecap="round"
                          opacity="0.24"
                        />
                      )}
                      <path
                        d={chartGeom.line}
                        fill="none"
                        stroke={activeColor}
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </>
                  )}

                  <circle
                    cx={chartGeom.last.x}
                    cy={chartGeom.last.y}
                    r="4.5"
                    fill={activeColor}
                    className="tx-beacon-ring"
                  />
                  <circle
                    cx={chartGeom.last.x}
                    cy={chartGeom.last.y}
                    r="2.6"
                    fill={activeColor}
                    stroke="#ffffff"
                    strokeWidth="0.9"
                  />
                </>
              ) : (
                <text
                  x={(chartGeom.xMin + chartGeom.xMax) / 2}
                  y={(chartGeom.yTop + chartGeom.yBottom) / 2 + 3}
                  textAnchor="middle"
                  className="font-ui"
                  fontSize="9"
                  fontWeight="500"
                  fill={isDark ? '#64748b' : '#64748b'}
                  opacity="0.85"
                >
                  {isAccStandby ? '—' : 'Нет данных'}
                </text>
              )}
            </svg>
          </div>

          {/* Right: Non-duplicated compact GDT telemetry rows */}
          <div
            className="flex flex-col justify-center gap-1.5 border-l pl-2.5 text-[11px] leading-tight"
            style={{
              borderColor: isDark
                ? 'rgba(148, 163, 184, 0.14)'
                : 'rgba(148, 163, 184, 0.34)',
            }}
          >
            <div className="flex items-baseline justify-between gap-1.5">
              <span className="whitespace-nowrap text-[var(--text-secondary)]">ДВС:</span>
              <span className="font-telemetry whitespace-nowrap text-[var(--text-primary)]">
                {hasRpmData && Number.isFinite(rpm) ? (
                  <>
                    {formatRpmDisplay(rpm)}{' '}
                    <span className="font-ui text-[10px] font-normal text-[var(--text-secondary)]">
                      об/мин
                    </span>
                  </>
                ) : (
                  <span className="text-[var(--text-muted)]">—</span>
                )}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-1.5">
              <span className="whitespace-nowrap text-[var(--text-secondary)]">Пик 60 с:</span>
              <span
                className="font-telemetry whitespace-nowrap"
                style={{
                  color: !isLive
                    ? 'var(--text-muted)'
                    : maxSlipRpm >= 160
                      ? rubyZoneColor
                      : 'var(--text-primary)',
                }}
              >
                {isLive ? (
                  <>
                    {maxSlipRpm}{' '}
                    <span className="font-ui text-[10px] font-normal text-[var(--text-secondary)]">
                      об/мин
                    </span>
                  </>
                ) : (
                  '—'
                )}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
