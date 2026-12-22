import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { GearSelector } from '../../types/dashboard';
import { describeSvgArc, polarToCartesian } from '../../utils/fullscreenDash';

interface GearWellCardProps {
  selector: GearSelector;
  gear: number;
  isDark: boolean;
  glowEnabled: boolean;
  hasData?: boolean;
}

const CX = 142;
const CY = 121;

export function GearWellCard({
  selector,
  gear,
  isDark,
  glowEnabled,
  hasData = true,
}: GearWellCardProps) {
  const uid = useId().replace(/:/g, '');
  const id = (name: string) => `tx-gw-${uid}-${name}`;

  const hasValidDriveGear =
    hasData && selector === 'D' && Number.isFinite(gear) && Math.round(gear) >= 1;
  const gearDisplay = !hasData
    ? '—'
    : selector === 'D'
      ? hasValidDriveGear
        ? String(Math.min(6, Math.round(gear)))
        : 'D'
      : selector;
  const isDriveMode = hasData && selector === 'D';
  const isPowerMode = hasData && (selector === 'D' || selector === 'R');

  // Trigger crisp optical pulse ring & numeral pop whenever the displayed gear changes
  const prevDisplayRef = useRef(gearDisplay);
  const [shiftSeq, setShiftSeq] = useState(0);

  useEffect(() => {
    if (prevDisplayRef.current !== gearDisplay) {
      prevDisplayRef.current = gearDisplay;
      setShiftSeq((n) => n + 1);
    }
  }, [gearDisplay]);

  // Mode-aware optical accent palette (D inherits user accent, R stays semantic)
  const accentColor = !hasData
    ? isDark
      ? '#64748b'
      : '#94a3b8'
    : selector === 'R'
      ? isDark
        ? '#f97316'
        : '#dc2626'
      : selector === 'D'
        ? 'var(--accent)'
        : isDark
          ? '#94a3b8'
          : '#475569';

  const digitColor = !hasData
    ? isDark
      ? '#64748b'
      : '#94a3b8'
    : selector === 'R'
      ? isDark
        ? '#fff1e6'
        : '#b91c1c'
      : selector === 'D'
        ? isDark
          ? '#f2faff'
          : 'var(--accent)'
        : isDark
          ? '#e2ecf8'
          : '#1e293b';

  // Precision radial ticks around the deep recessed dial perimeter (72 high-density ticks)
  const ticks = useMemo(() => {
    const list: Array<{
      deg: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      isMajor: boolean;
      isTopZone: boolean;
    }> = [];
    for (let i = 0; i < 72; i++) {
      const deg = i * 5; // 0 = 3 o'clock, 270 = 12 o'clock
      const isMajor = i % 6 === 0;
      const innerR = isMajor ? 78.5 : 83.5;
      const outerR = 91.2;
      const p1 = polarToCartesian(CX, CY, innerR, deg);
      const p2 = polarToCartesian(CX, CY, outerR, deg);
      const distFromTop = Math.min(
        Math.abs(deg - 270),
        360 - Math.abs(deg - 270),
      );
      list.push({
        deg,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        isMajor,
        isTopZone: distFromTop <= 36,
      });
    }
    return list;
  }, []);

  const leftHaloArc = useMemo(
    () => describeSvgArc(CX, CY, 121.5, 136, 224),
    [],
  );
  const rightHaloArc = useMemo(
    () => describeSvgArc(CX, CY, 121.5, -44, 44),
    [],
  );
  const topHighlightArc = useMemo(
    () => describeSvgArc(CX, CY, 97.6, 226, 314),
    [],
  );
  const topBezelSheenArc = useMemo(
    () => describeSvgArc(CX, CY, 104.5, 206, 334),
    [],
  );
  const bottomBezelSheenArc = useMemo(
    () => describeSvgArc(CX, CY, 104.5, 36, 144),
    [],
  );

  return (
    <section className="tx-card tx-enter-1 min-h-0">
      <header className="tx-card-header">
        <div className="flex min-w-0 items-center gap-2">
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
            <circle cx="12" cy="12" r="3.4" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <h2 className="truncate text-[13px] font-semibold tracking-[0.06em] text-[var(--text-primary)]">
            ПЕРЕДАЧА
          </h2>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-1 py-0.5">
        <div className="relative flex h-full w-full items-center justify-center">
          <svg
            viewBox="0 0 284 242"
            preserveAspectRatio="xMidYMid meet"
            className="h-full w-full select-none"
            role="img"
            aria-label={`Текущая передача: ${gearDisplay}`}
          >
            <defs>
              {/* Multi-stop CNC-machined titanium outer chamfer */}
              <linearGradient id={id('bezel-outer')} x1="12%" y1="3%" x2="88%" y2="97%">
                <stop offset="0%" stopColor={isDark ? '#c6d6ea' : '#94a3b8'} />
                <stop offset="18%" stopColor={isDark ? '#58677d' : '#f1f5f9'} />
                <stop offset="38%" stopColor={isDark ? '#252f3f' : '#cbd5e1'} />
                <stop offset="56%" stopColor={isDark ? '#8a9bb3' : '#64748b'} />
                <stop offset="78%" stopColor={isDark ? '#1e2634' : '#e2e8f0'} />
                <stop offset="100%" stopColor={isDark ? '#a8b9d0' : '#475569'} />
              </linearGradient>

              {/* Anisotropic brushed gunmetal housing body */}
              <linearGradient id={id('bezel-main')} x1="0%" y1="14%" x2="100%" y2="86%">
                <stop offset="0%" stopColor={isDark ? '#7a8ca5' : '#64748b'} />
                <stop offset="22%" stopColor={isDark ? '#263041' : '#e2e8f0'} />
                <stop offset="46%" stopColor={isDark ? '#5c6c84' : '#94a3b8'} />
                <stop offset="68%" stopColor={isDark ? '#171f2b' : '#f8fafc'} />
                <stop offset="86%" stopColor={isDark ? '#4a5a71' : '#64748b'} />
                <stop offset="100%" stopColor={isDark ? '#8395ae' : '#475569'} />
              </linearGradient>

              {/* Diamond-cut inner specular lip catching instrument illumination */}
              <linearGradient id={id('bezel-inner')} x1="18%" y1="0%" x2="82%" y2="100%">
                <stop offset="0%" stopColor={isDark ? '#eef6ff' : '#ffffff'} stopOpacity={isDark ? 0.8 : 0.96} />
                <stop offset="38%" stopColor={isDark ? '#51627a' : '#94a3b8'} stopOpacity="0.42" />
                <stop offset="70%" stopColor={isDark ? '#1f2937' : '#64748b'} stopOpacity="0.35" />
                <stop offset="100%" stopColor={isDark ? '#b5c8e0' : '#475569'} stopOpacity={isDark ? 0.58 : 0.72} />
              </linearGradient>

              {/* Deep recessed OLED dial substrate */}
              <radialGradient id={id('dial-bg')} cx="50%" cy="42%" r="56%">
                <stop offset="0%" stopColor={isDark ? '#1c2b40' : '#ffffff'} />
                <stop offset="46%" stopColor={isDark ? '#101928' : '#f4f7fb'} />
                <stop offset="82%" stopColor={isDark ? '#080e18' : '#e2e8f0'} />
                <stop offset="100%" stopColor={isDark ? '#03060b' : '#cbd5e1'} />
              </radialGradient>

              {/* Deep cylindrical ambient occlusion wall shadow */}
              <radialGradient id={id('ao-ring')} cx="50%" cy="50%" r="50%">
                <stop offset="62%" stopColor="#000000" stopOpacity="0" />
                <stop offset="82%" stopColor="#000000" stopOpacity={isDark ? 0.36 : 0.06} />
                <stop offset="93%" stopColor="#000000" stopOpacity={isDark ? 0.78 : 0.19} />
                <stop offset="100%" stopColor="#000000" stopOpacity={isDark ? 0.96 : 0.34} />
              </radialGradient>

              {/* Stepped inner dish behind numeral */}
              <radialGradient id={id('center-dish')} cx="50%" cy="38%" r="58%">
                <stop offset="0%" stopColor={isDark ? '#203149' : '#ffffff'} />
                <stop offset="56%" stopColor={isDark ? '#101928' : '#f4f7fb'} />
                <stop offset="88%" stopColor={isDark ? '#090f19' : '#e5ecf4'} />
                <stop offset="100%" stopColor={isDark ? '#05080f' : '#d2dce8'} />
              </radialGradient>

              {/* Metallic bevel for stepped inner dish ring */}
              <linearGradient id={id('dish-ring')} x1="20%" y1="0%" x2="80%" y2="100%">
                <stop offset="0%" stopColor={isDark ? '#cde0f8' : '#ffffff'} stopOpacity={isDark ? 0.44 : 0.92} />
                <stop offset="50%" stopColor={isDark ? '#475569' : '#94a3b8'} stopOpacity="0.22" />
                <stop offset="100%" stopColor={isDark ? '#94a3b8' : '#475569'} stopOpacity={isDark ? 0.34 : 0.45} />
              </linearGradient>

              {/* Diagonal brushed metallic sheen across dial */}
              <linearGradient id={id('dial-sheen')} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="46%" stopColor="#dbeafe" stopOpacity={isDark ? 0.055 : 0.22} />
                <stop offset="52%" stopColor="#ffffff" stopOpacity={isDark ? 0.015 : 0.06} />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              {/* Volumetric 12 o'clock optical caustic wash */}
              <radialGradient id={id('top-wash')} cx="50%" cy="10%" r="54%">
                <stop offset="0%" stopColor={accentColor} stopOpacity={isDark ? 0.52 : 0.26} />
                <stop offset="48%" stopColor={accentColor} stopOpacity={isDark ? 0.14 : 0.06} />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
              </radialGradient>

              {/* Curved anti-reflective sapphire glass specular dome */}
              <linearGradient id={id('sapphire')} x1="16%" y1="0%" x2="72%" y2="68%">
                <stop offset="0%" stopColor={isDark ? '#e0f2fe' : '#ffffff'} stopOpacity={isDark ? 0.12 : 0.56} />
                <stop offset="32%" stopColor={isDark ? '#93c5fd' : '#ffffff'} stopOpacity={isDark ? 0.04 : 0.18} />
                <stop offset="58%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              {/* Outer floating halo arc gradient */}
              <linearGradient id={id('halo-vert')} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor={accentColor} stopOpacity="0.04" />
                <stop offset="50%" stopColor={accentColor} stopOpacity={isDark ? 0.9 : 0.72} />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0.04" />
              </linearGradient>

              {/* Upper bezel specular highlight arc */}
              <linearGradient id={id('top-arc-grad')} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={accentColor} stopOpacity="0" />
                <stop offset="50%" stopColor={accentColor} stopOpacity={isDark ? 0.98 : 0.84} />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
              </linearGradient>

              {/* Specular highlight sweeps across brushed titanium bezel */}
              <linearGradient id={id('bezel-glint')} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="50%" stopColor="#eef6ff" stopOpacity={isDark ? 0.44 : 0.85} />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              <clipPath id={id('dial-clip')}>
                <circle cx={CX} cy={CY} r="96.5" />
              </clipPath>
            </defs>

            {/* Outer delicate halo arcs + minus/plus indicators + side chevrons */}
            <g aria-hidden="true">
              <path
                d={leftHaloArc}
                fill="none"
                stroke={`url(#${id('halo-vert')})`}
                strokeWidth="1.7"
                strokeLinecap="round"
                opacity={isPowerMode ? 0.94 : 0.42}
              />
              <path
                d={rightHaloArc}
                fill="none"
                stroke={`url(#${id('halo-vert')})`}
                strokeWidth="1.7"
                strokeLinecap="round"
                opacity={isPowerMode ? 0.94 : 0.42}
              />

              {glowEnabled && isDark && (
                <>
                  <path
                    d={leftHaloArc}
                    fill="none"
                    stroke={accentColor}
                    strokeWidth="6.5"
                    strokeLinecap="round"
                    opacity={isPowerMode ? 0.16 : 0.05}
                  />
                  <path
                    d={rightHaloArc}
                    fill="none"
                    stroke={accentColor}
                    strokeWidth="6.5"
                    strokeLinecap="round"
                    opacity={isPowerMode ? 0.16 : 0.05}
                  />
                </>
              )}

              {/* Left - / - signs and > chevron */}
              <g
                stroke={isDark ? '#8ba0bc' : '#64748b'}
                strokeWidth="1.6"
                strokeLinecap="round"
                opacity={0.82}
              >
                <line x1="25" y1="31" x2="36" y2="31" />
                <line x1="25" y1="211" x2="36" y2="211" />
                <polyline points="8,116 13.5,121 8,126" fill="none" />
              </g>

              {/* Right + / + signs and active shift triangle */}
              <g
                stroke={isDark ? '#98aecb' : '#475569'}
                strokeWidth="1.6"
                strokeLinecap="round"
                opacity={0.88}
              >
                <line x1="248" y1="31" x2="259" y2="31" />
                <line x1="253.5" y1="25.5" x2="253.5" y2="36.5" />
                <line x1="248" y1="211" x2="259" y2="211" />
                <line x1="253.5" y1="205.5" x2="253.5" y2="216.5" />
              </g>
              <polygon
                points="274,115 279.2,124.5 268.8,124.5"
                fill={accentColor}
                opacity={isDriveMode ? 0.94 : 0.45}
              />
            </g>

            {/* Deep multi-stage outer cast shadow grounding bezel into cockpit panel */}
            <circle
              cx={CX}
              cy={CY + 4.5}
              r="112"
              fill="none"
              stroke={isDark ? 'rgba(0, 0, 0, 0.78)' : 'rgba(15, 23, 42, 0.16)'}
              strokeWidth="9.5"
              aria-hidden="true"
            />
            <circle
              cx={CX}
              cy={CY + 1.5}
              r="111.5"
              fill="none"
              stroke={isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(15, 23, 42, 0.08)'}
              strokeWidth="4"
              aria-hidden="true"
            />

            {/* Recessed OLED dial face */}
            <circle cx={CX} cy={CY} r="105" fill={`url(#${id('dial-bg')})`} />

            {/* Concentric precision lathe micro-grooves + diagonal brushed sheen + top optical wash */}
            <g aria-hidden="true">
              {[68, 72.5, 77, 81.5, 86, 90.5, 95].map((r, idx) => (
                <circle
                  key={r}
                  cx={CX}
                  cy={CY}
                  r={r}
                  fill="none"
                  stroke={isDark ? '#d8e6f8' : '#334155'}
                  strokeWidth={idx % 2 === 0 ? 0.6 : 0.35}
                  opacity={isDark ? (idx % 2 === 0 ? 0.065 : 0.035) : 0.065}
                />
              ))}

              <circle
                cx={CX}
                cy={CY}
                r="96.5"
                fill={`url(#${id('dial-sheen')})`}
                transform={`rotate(-28 ${CX} ${CY})`}
              />

              {/* Top 12 o'clock optical caustic wash */}
              <circle cx={CX} cy={CY} r="96.5" fill={`url(#${id('top-wash')})`} />
            </g>

            {/* Deep cylindrical ambient occlusion wall shadow */}
            <circle cx={CX} cy={CY} r="97.5" fill={`url(#${id('ao-ring')})`} />

            {/* High-density laser-etched radial scale ticks */}
            <g aria-hidden="true">
              {ticks.map((t) => (
                <line
                  key={t.deg}
                  x1={t.x1}
                  y1={t.y1}
                  x2={t.x2}
                  y2={t.y2}
                  stroke={
                    t.isTopZone
                      ? accentColor
                      : isDark
                        ? '#899cb6'
                        : '#64748b'
                  }
                  strokeWidth={t.isMajor ? 1.75 : 0.85}
                  strokeLinecap="round"
                  opacity={
                    t.isTopZone
                      ? t.isMajor
                        ? 0.96
                        : 0.64
                      : t.isMajor
                        ? 0.62
                        : 0.32
                  }
                />
              ))}

              {/* Volumetric 12 o'clock optical lightguide marker */}
              {glowEnabled && isDark && (
                <line
                  x1={CX}
                  y1={CY - 92.5}
                  x2={CX}
                  y2={CY - 76.5}
                  stroke={accentColor}
                  strokeWidth="8"
                  strokeLinecap="round"
                  opacity="0.32"
                />
              )}
              <line
                x1={CX}
                y1={CY - 92.5}
                x2={CX}
                y2={CY - 77.5}
                stroke={accentColor}
                strokeWidth="3.6"
                strokeLinecap="round"
                opacity={0.98}
              />
              <line
                x1={CX}
                y1={CY - 91}
                x2={CX}
                y2={CY - 79}
                stroke="#ffffff"
                strokeWidth="1.35"
                strokeLinecap="round"
                opacity={isDark ? 0.95 : 0.82}
              />
            </g>

            {/* Recessed stepped inner dish around active gear */}
            <circle
              cx={CX}
              cy={CY + 1.5}
              r="65"
              fill="none"
              stroke={isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.14)'}
              strokeWidth="3.2"
              aria-hidden="true"
            />
            <circle cx={CX} cy={CY} r="64.5" fill={`url(#${id('center-dish')})`} />
            <circle
              cx={CX}
              cy={CY}
              r="64.5"
              fill="none"
              stroke={`url(#${id('dish-ring')})`}
              strokeWidth="1.4"
            />
            <circle
              cx={CX}
              cy={CY}
              r="72.5"
              fill="none"
              stroke={isDark ? 'rgba(148, 163, 184, 0.11)' : 'rgba(100, 116, 139, 0.16)'}
              strokeWidth="0.9"
            />

            {/* Multi-stage CNC-machined 3D brushed titanium bezel */}
            <circle
              cx={CX}
              cy={CY}
              r="109.8"
              fill="none"
              stroke={`url(#${id('bezel-outer')})`}
              strokeWidth="3.6"
            />
            <circle
              cx={CX}
              cy={CY}
              r="104.2"
              fill="none"
              stroke={`url(#${id('bezel-main')})`}
              strokeWidth="8.2"
            />
            {/* Top & bottom curved specular light catches on machined metal */}
            <path
              d={topBezelSheenArc}
              fill="none"
              stroke={`url(#${id('bezel-glint')})`}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d={bottomBezelSheenArc}
              fill="none"
              stroke={`url(#${id('bezel-glint')})`}
              strokeWidth="1.2"
              strokeLinecap="round"
              opacity={0.62}
            />
            {/* Fine recessed machined step groove inside titanium bezel */}
            <circle
              cx={CX}
              cy={CY}
              r="100.3"
              fill="none"
              stroke={isDark ? 'rgba(4, 7, 13, 0.76)' : 'rgba(51, 65, 85, 0.24)'}
              strokeWidth="1.2"
            />
            {/* Diamond-cut inner specular lip */}
            <circle
              cx={CX}
              cy={CY}
              r="98.6"
              fill="none"
              stroke={`url(#${id('bezel-inner')})`}
              strokeWidth="2.1"
            />
            {/* Optical upper highlight reflection hugging inner bezel lip */}
            <path
              d={topHighlightArc}
              fill="none"
              stroke={`url(#${id('top-arc-grad')})`}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            {/* Deep dark seam separating bezel lip from recessed dial wall */}
            <circle
              cx={CX}
              cy={CY}
              r="96.5"
              fill="none"
              stroke={isDark ? 'rgba(2, 4, 8, 0.94)' : 'rgba(15, 23, 42, 0.28)'}
              strokeWidth="2"
            />

            {/* Gear shift rapid optical pulse ring around bezel */}
            {shiftSeq > 0 && hasData && (
              <circle
                key={`pulse-${shiftSeq}`}
                cx={CX}
                cy={CY}
                r="104"
                fill="none"
                stroke={accentColor}
                strokeWidth="3.6"
                className="tx-gear-ring-flash"
                aria-hidden="true"
              />
            )}

            {/* Anti-reflective curved sapphire crystal specular dome */}
            <g clipPath={`url(#${id('dial-clip')})`} aria-hidden="true">
              <ellipse
                cx={CX - 16}
                cy={CY - 58}
                rx="90"
                ry="50"
                fill={`url(#${id('sapphire')})`}
                transform={`rotate(-14 ${CX - 16} ${CY - 58})`}
              />
              <path
                d={`M ${CX - 68} ${CY - 64} A 94 94 0 0 1 ${CX + 68} ${CY - 64}`}
                fill="none"
                stroke={isDark ? 'rgba(186, 230, 253, 0.16)' : 'rgba(255, 255, 255, 0.72)'}
                strokeWidth="1.1"
                strokeLinecap="round"
              />
            </g>

            {/* Primary active gear numeral with optical bloom & depth */}
            <g
              key={`digit-${gearDisplay}-${shiftSeq}`}
              className="tx-gear-num-pop"
              style={{ transformOrigin: `${CX}px ${CY}px` }}
            >
              <text
                x={CX}
                y={CY + 29}
                textAnchor="middle"
                className="font-telemetry tabular-nums"
                fontSize="92"
                fontWeight="700"
                fill={digitColor}
              >
                {gearDisplay}
              </text>
            </g>
          </svg>
        </div>
      </div>
    </section>
  );
}
