import { memo, useContext, useId, useMemo } from 'react';
import { Thermometer } from 'lucide-react';
import {
  rgbToCss,
  type RgbColor,
  type SpringConfig,
} from '../../utils/dualDialsPhysics';
import {
  getAtfStatus,
  toAlertLevel,
} from '../../utils/telemetry';
import { StatusTag } from '../ui/StatusTag';
import { EcuAccStandbyContext } from '../ui/ThermalGauge';
import {
  ATF_MAJOR_LABELS,
  ATF_SCALE_MAX_C,
  ATF_SCALE_MIN_C,
  buildAtfVernierTicks,
  computeAtfHorizontalZones,
  getAtfZoneDescriptor,
  tempToAtfScalePct,
} from './atfGaugeMath';
import {
  buildSmoothSvgPath,
  useSpringNumber,
} from './useTransmissionMotion';

interface AtfTemperatureCardProps {
  atfTempC: number;
  atfWarnC: number;
  tccLocked: boolean;
  atfHistory: number[];
  atfMinC: number | null;
  atfMaxC: number | null;
  hasData?: boolean;
  pidSuffix: string;
  isDark: boolean;
  glowEnabled: boolean;
}

const ATF_SPRING_CONFIG: SpringConfig = {
  stiffness: 120,
  damping: 20,
  precision: 0.05,
};

export const AtfTemperatureCard = memo(function AtfTemperatureCard({
  atfTempC,
  atfWarnC,
  tccLocked: _tccLocked,
  atfHistory,
  atfMinC,
  atfMaxC,
  hasData = true,
  pidSuffix,
  isDark,
  glowEnabled,
}: AtfTemperatureCardProps) {
  const uid = useId().replace(/:/g, '');
  const id = (name: string) => `tx-atf-${uid}-${name}`;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;

  const isLive = hasData && Number.isFinite(atfTempC);
  const safeAtfTemp = isLive ? atfTempC : 0;
  const displayTempC = Math.round(safeAtfTemp);
  const atfStatus = isLive
    ? getAtfStatus(displayTempC, atfWarnC)
    : { level: 'normal' as const, label: 'Нет данных' };
  const alertLevel = isLive ? toAlertLevel(atfStatus.level) : undefined;
  const isOverheat = isLive && atfStatus.level === 'critical';

  const clampedTarget = isLive
    ? Math.max(ATF_SCALE_MIN_C, Math.min(ATF_SCALE_MAX_C, safeAtfTemp))
    : 0;
  const smoothedAtf = useSpringNumber(
    clampedTarget,
    ATF_SPRING_CONFIG,
    isLive ? Math.max(0, clampedTarget - 22) : 0,
  );

  const liveRgb = useMemo<RgbColor>(() => {
    if (!isLive) {
      return isDark ? { r: 100, g: 116, b: 139 } : { r: 100, g: 116, b: 139 };
    }
    if (atfStatus.level === 'critical') {
      return isDark ? { r: 248, g: 113, b: 113 } : { r: 220, g: 38, b: 38 };
    }
    if (atfStatus.level === 'warning') {
      return isDark ? { r: 251, g: 191, b: 36 } : { r: 199, g: 103, b: 0 };
    }
    if (atfStatus.level === 'cold') {
      return isDark ? { r: 56, g: 189, b: 248 } : { r: 2, g: 132, b: 199 };
    }
    return isDark ? { r: 52, g: 211, b: 153 } : { r: 4, g: 120, b: 87 };
  }, [isLive, atfStatus.level, isDark]);

  const liveColor = rgbToCss(liveRgb);

  // Horizontal precision ATF scale geometry (0..150 °C)
  const cursorPct = isLive ? tempToAtfScalePct(smoothedAtf) : 0;
  const zones = useMemo(
    () => computeAtfHorizontalZones(atfWarnC),
    [atfWarnC],
  );
  const vernierTicks = useMemo(
    () => buildAtfVernierTicks(atfWarnC),
    [atfWarnC],
  );

  const zoneDescriptor = isLive
    ? getAtfZoneDescriptor(displayTempC, atfStatus.level)
    : isAccStandby
      ? '—'
      : 'Нет данных ЭБУ';

  // Center Zone: 15-minute live ATF dynamics chart (SVG viewBox 0 0 380 180)
  // Default 0..120 °C keeps normal 70–95 °C variation clear; auto-expands to 150 °C above 110 °C
  // and expands downward in 10 °C steps during sub-zero winter cold starts.
  const { chartFloor, chartCeiling } = useMemo(() => {
    if (!isLive) {
      return { chartFloor: 0, chartCeiling: 120 };
    }
    const finiteSamples = atfHistory.filter((v) => Number.isFinite(v));
    const allSamples = Number.isFinite(atfTempC)
      ? [atfTempC, ...finiteSamples]
      : finiteSamples;
    const peak = allSamples.length > 0 ? Math.max(...allSamples) : 0;
    const trough = allSamples.length > 0 ? Math.min(...allSamples) : 0;
    const ceiling = peak > 110 ? 150 : 120;
    const floor =
      trough < 0
        ? Math.max(-50, Math.min(-20, Math.floor((trough - 5) / 10) * 10))
        : 0;
    return { chartFloor: floor, chartCeiling: ceiling };
  }, [isLive, atfTempC, atfHistory]);

  const trendChart = useMemo(() => {
    const xMin = 42;
    const xMax = 368;
    const yTop = 14;
    const yBottom = 156;
    const span = Math.max(1, chartCeiling - chartFloor);
    const yForTemp = (temp: number) => {
      const norm = Math.max(0, Math.min(1, (temp - chartFloor) / span));
      return yBottom - norm * (yBottom - yTop);
    };

    const count = Math.max(2, atfHistory.length);
    const pts = atfHistory.map((temp, idx) => ({
      x: xMin + (idx / (count - 1)) * (xMax - xMin),
      y: yForTemp(Number.isFinite(temp) ? temp : chartFloor),
    }));

    const line = buildSmoothSvgPath(pts, yTop, yBottom);
    const last = pts[pts.length - 1] ?? { x: xMax, y: yForTemp(safeAtfTemp) };
    const area =
      pts.length > 1
        ? `${line} L ${last.x.toFixed(1)} ${yBottom} L ${pts[0].x.toFixed(1)} ${yBottom} Z`
        : '';

    const yTicks =
      chartFloor < 0
        ? [chartFloor, 0, 40, 70, chartCeiling === 150 ? 110 : 95, chartCeiling]
        : chartCeiling === 150
          ? [0, 40, 70, 100, 125, 150]
          : [0, 40, 70, 95, 120];

    return {
      xMin,
      xMax,
      yTop,
      yBottom,
      line,
      area,
      last,
      yTicks,
      yForTemp,
      optimumY: yForTemp(70),
    };
  }, [atfHistory, safeAtfTemp, chartFloor, chartCeiling]);

  return (
    <section
      className="tx-card tx-enter-4 flex-1 min-h-0"
      data-alert={alertLevel ?? 'none'}
    >
      <header className="tx-card-header">
        <div className="flex min-w-0 items-center gap-2">
          <Thermometer
            className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
            strokeWidth={1.7}
            aria-hidden="true"
          />
          <h2 className="truncate text-[13px] font-semibold tracking-[0.06em] text-[var(--text-primary)]">
            ТЕМПЕРАТУРА ATF
            {pidSuffix && (
              <span className="ml-1.5 text-[10px] font-normal tracking-normal text-[var(--text-muted)]">
                {pidSuffix}
              </span>
            )}
          </h2>
        </div>

        <StatusTag
          level={isLive ? atfStatus.level : 'neutral'}
          label={isLive ? atfStatus.label : isAccStandby ? '—' : 'Нет данных'}
          icon={isLive ? 'auto' : 'none'}
        />
      </header>

      {/* 3-Column Internal Layout: Left 42% Precision Horizontal Gauge | Center 38% 15m Chart | Right 20% Cutaway Schematic */}
      <div className="grid flex-1 min-h-0 grid-cols-1 items-stretch gap-4 px-4 pt-2.5 pb-3 lg:grid-cols-[42%_38%_1fr]">
        {/* LEFT ZONE (~42%): Hero Digital Temp + Precision Horizontal OEM Scale + Session Min/Max/Optimum */}
        <div className="flex min-w-0 flex-col justify-between gap-2.5 py-0.5 select-none">
          {/* Primary numeric ATF temperature & thermal corridor state */}
          <div className="flex items-end justify-between gap-3">
            <div
              className="flex items-baseline gap-1.5"
              style={{ color: isLive ? liveColor : 'var(--text-muted)' }}
            >
              <span
                data-testid="atf-hero-value"
                className="font-telemetry text-[clamp(3.1rem,4.6vw,3.95rem)] font-bold leading-[0.88] tracking-[-0.025em]"
                style={{
                  textShadow:
                    isLive && glowEnabled && isDark
                      ? `0 0 20px ${rgbToCss(liveRgb, 0.36)}`
                      : undefined,
                }}
              >
                {isLive ? displayTempC : '—'}
              </span>
              <span
                className="font-ui text-xl font-semibold"
                style={{ opacity: isLive ? 0.88 : 0.45 }}
              >
                °C
              </span>
            </div>

            <div className="flex flex-col items-end gap-0.5 pb-0.5 text-right">
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isOverheat ? 'tx-overheat-pulse' : ''}`}
                  style={{
                    backgroundColor: liveColor,
                    opacity: isLive ? 1 : 0.45,
                    boxShadow:
                      isLive && glowEnabled && isDark
                        ? `0 0 8px ${rgbToCss(liveRgb, 0.85)}`
                        : undefined,
                  }}
                  aria-hidden="true"
                />
                <span
                  className={`font-ui text-[11px] font-semibold tracking-[0.02em] ${
                    isLive ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {zoneDescriptor}
                </span>
              </div>
              <span className="font-telemetry text-[10px] font-medium tabular-nums text-[var(--text-muted)]">
                Шкала 0–150 °C
              </span>
            </div>
          </div>

          {/* Precision Horizontal Gauge Assembly (EngineScreen-inspired OEM recessed drum) */}
          <div className="flex w-full flex-col">
            {/* Optimum corridor bracket (70–95 °C) cleanly framed above the scale */}
            <div className="relative mb-1 h-[18px] w-full" aria-hidden="true">
              <div
                className="absolute bottom-0 flex flex-col items-center"
                style={{
                  left: `${zones.optimum.leftPct}%`,
                  width: `${zones.optimum.widthPct}%`,
                }}
              >
                <span
                  className="font-telemetry mb-[2px] whitespace-nowrap text-[10px] font-semibold leading-none tabular-nums"
                  style={{
                    color: isDark ? '#34d399' : '#047857',
                  }}
                >
                  70–95 °C
                </span>
                <div
                  className="h-[5px] w-full rounded-t-[3px] border-x border-t"
                  style={{
                    borderColor: isDark
                      ? 'rgba(52, 211, 153, 0.7)'
                      : 'rgba(4, 120, 87, 0.7)',
                  }}
                />
              </div>
            </div>

            {/* Recessed horizontal optical drum track */}
            <div
              data-testid="atf-horizontal-gauge"
              role="meter"
              aria-label={
                isLive
                  ? `Шкала температуры ATF: ${displayTempC} °C`
                  : isAccStandby
                    ? 'Шкала температуры ATF: —'
                    : 'Шкала температуры ATF: нет данных'
              }
              aria-valuemin={ATF_SCALE_MIN_C}
              aria-valuemax={ATF_SCALE_MAX_C}
              aria-valuenow={isLive ? displayTempC : undefined}
              className="relative h-[38px] w-full overflow-hidden rounded-xl border border-[var(--border-subtle)]"
              style={{
                background: 'var(--hud-drum-bg)',
                boxShadow: 'var(--hud-drum-shadow)',
              }}
            >
              {/* Cold zone top precision rail (0–45 °C) */}
              <div
                className="pointer-events-none absolute top-0 h-[2.5px]"
                style={{
                  left: `${zones.cold.leftPct}%`,
                  width: `${zones.cold.widthPct}%`,
                  backgroundColor: 'var(--status-cold)',
                  opacity: isDark ? 0.55 : 0.65,
                }}
              />

              {/* Highlighted Optimum Corridor (70–95 °C) */}
              <div
                className="pointer-events-none absolute inset-y-0"
                style={{
                  left: `${zones.optimum.leftPct}%`,
                  width: `${zones.optimum.widthPct}%`,
                  backgroundColor: 'var(--status-ok)',
                  opacity: isDark ? 0.13 : 0.15,
                }}
              />
              <div
                className="pointer-events-none absolute top-0 h-[2.5px]"
                style={{
                  left: `${zones.optimum.leftPct}%`,
                  width: `${zones.optimum.widthPct}%`,
                  backgroundColor: 'var(--status-ok)',
                  opacity: 0.85,
                }}
              />
              <div
                className="pointer-events-none absolute bottom-0 h-[2px]"
                style={{
                  left: `${zones.optimum.leftPct}%`,
                  width: `${zones.optimum.widthPct}%`,
                  backgroundColor: 'var(--status-ok)',
                  opacity: 0.7,
                }}
              />

              {/* Warning zone band & top rail */}
              <div
                className="pointer-events-none absolute inset-y-0"
                style={{
                  left: `${zones.warning.leftPct}%`,
                  width: `${zones.warning.widthPct}%`,
                  backgroundColor: 'var(--status-warn)',
                  opacity: 0.15,
                }}
              />
              <div
                className="pointer-events-none absolute top-0 h-[2.5px]"
                style={{
                  left: `${zones.warning.leftPct}%`,
                  width: `${zones.warning.widthPct}%`,
                  backgroundColor: 'var(--status-warn)',
                  opacity: 0.78,
                }}
              />

              {/* Critical overheat zone band & top rail */}
              <div
                className={`pointer-events-none absolute inset-y-0 right-0 ${isOverheat ? 'tx-overheat-pulse' : ''}`}
                style={{
                  left: `${zones.critical.leftPct}%`,
                  backgroundColor: 'var(--status-crit)',
                  opacity: 0.22,
                }}
              />
              <div
                className="pointer-events-none absolute top-0 right-0 h-[2.5px]"
                style={{
                  left: `${zones.critical.leftPct}%`,
                  backgroundColor: 'var(--status-crit)',
                  opacity: 0.9,
                }}
              />

              {/* Ambient trough backlight bloom behind active value */}
              {isLive && glowEnabled && cursorPct > 1 && (
                <div
                  className="pointer-events-none absolute inset-y-0 left-0"
                  style={{
                    width: `${cursorPct}%`,
                    background: `linear-gradient(90deg, transparent 0%, color-mix(in srgb, ${liveColor} 15%, transparent) 62%, color-mix(in srgb, ${liveColor} 32%, transparent) 100%)`,
                  }}
                />
              )}

              {/* Recessed inner channel containing 3D backlit prism bar */}
              <div className="pointer-events-none absolute inset-x-[4px] top-[8px] bottom-[8px] overflow-hidden rounded-[6px] bg-[var(--rpm-track)]/45">
                <div
                  className="relative h-full overflow-hidden rounded-[5px]"
                  style={{
                    width: `${cursorPct}%`,
                    background: `linear-gradient(180deg, color-mix(in srgb, ${liveColor} 68%, #ffffff) 0%, ${liveColor} 44%, color-mix(in srgb, ${liveColor} 78%, #000000) 100%)`,
                    boxShadow: glowEnabled
                      ? `inset 0 1px 0 rgba(255, 255, 255, 0.44), 0 0 12px color-mix(in srgb, ${liveColor} 55%, transparent)`
                      : 'inset 0 1px 0 rgba(255, 255, 255, 0.32)',
                  }}
                >
                  {/* Fine micro-prism optical grooves */}
                  <div
                    className="absolute inset-0"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(90deg, transparent 0px, transparent 8px, rgba(0, 0, 0, 0.22) 8px, rgba(0, 0, 0, 0.22) 9.5px)',
                    }}
                  />
                </div>
              </div>

              {/* Engraved vernier graduation ticks along top & bottom rails (every 10 °C) */}
              <div
                className="pointer-events-none absolute inset-0 z-[8]"
                aria-hidden="true"
              >
                {vernierTicks.map((tick) => {
                  const tickColor =
                    tick.zone === 'critical'
                      ? 'var(--status-crit)'
                      : tick.zone === 'warning'
                        ? 'var(--status-warn)'
                        : tick.zone === 'optimum'
                          ? 'var(--status-ok)'
                          : tick.zone === 'cold'
                            ? 'var(--status-cold)'
                            : 'var(--text-primary)';

                  return (
                    <div
                      key={tick.tempC}
                      className="absolute inset-y-0 -translate-x-1/2"
                      style={{ left: `${tick.posPct}%` }}
                    >
                      <span
                        className="block rounded-b-full"
                        style={{
                          width: tick.isMajor ? '1.5px' : '1px',
                          height: tick.isMajor ? '7.5px' : '4.5px',
                          backgroundColor: tickColor,
                          opacity: tick.isMajor ? 0.68 : 0.34,
                        }}
                      />
                      <span
                        className="absolute bottom-0 left-0 block rounded-t-full"
                        style={{
                          width: tick.isMajor ? '1.5px' : '1px',
                          height: tick.isMajor ? '7.5px' : '4.5px',
                          backgroundColor: tickColor,
                          opacity: tick.isMajor ? 0.68 : 0.34,
                        }}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Anti-reflective upper instrument glass specular reflection */}
              <div
                className="pointer-events-none absolute inset-0 z-[12]"
                style={{ background: 'var(--hud-glass-sheen)' }}
              />

              {/* Spring-damped precision dual-layer optical needle assembly */}
              {isLive && (
                <div
                  className={`pointer-events-none absolute inset-y-0 z-20 -translate-x-1/2 ${isOverheat ? 'tx-overheat-pulse' : ''}`}
                  style={{ left: `${cursorPct}%` }}
                  aria-hidden="true"
                >
                  {/* Top beveled micro-chevron */}
                  <svg
                    viewBox="0 0 12 6"
                    className="absolute top-0 left-1/2 h-[6px] w-[12px] -translate-x-1/2"
                  >
                    <polygon points="1,0 11,0 6,5.8" fill={liveColor} />
                    <polygon
                      points="3,0 9,0 6,3.6"
                      fill="#ffffff"
                      fillOpacity="0.52"
                    />
                  </svg>

                  {/* Outer glowing needle casing */}
                  <div
                    className="absolute top-[3px] bottom-[3px] left-1/2 w-[3px] -translate-x-1/2 rounded-full"
                    style={{
                      backgroundColor: liveColor,
                      boxShadow: glowEnabled
                        ? `0 0 2px rgba(15, 23, 42, 0.55), 0 0 9px 1px color-mix(in srgb, ${liveColor} 82%, transparent)`
                        : '0 0 2px rgba(15, 23, 42, 0.5)',
                    }}
                  />

                  {/* Razor-sharp luminous white inner filament */}
                  <div className="absolute top-[4px] bottom-[4px] left-1/2 w-[1px] -translate-x-1/2 rounded-full bg-white/95" />

                  {/* Bottom micro-pointer anchored to lower bezel */}
                  <svg
                    viewBox="0 0 10 5"
                    className="absolute bottom-0 left-1/2 h-[5px] w-[10px] -translate-x-1/2"
                  >
                    <polygon
                      points="5,0 9.5,5 0.5,5"
                      fill={liveColor}
                      fillOpacity="0.92"
                    />
                  </svg>
                </div>
              )}
            </div>

            {/* Proportional scale labels aligned with engraved major ticks (0°, 50°, 100°, 150°) */}
            <div className="relative mt-1.5 h-3.5 w-full text-[11px] font-medium leading-none">
              {ATF_MAJOR_LABELS.map((label) => {
                const transformClass =
                  label.align === 'center'
                    ? '-translate-x-1/2'
                    : label.align === 'right'
                      ? '-translate-x-full'
                      : '';
                const colorClass =
                  label.tone === 'cold'
                    ? 'text-[var(--status-cold)]'
                    : label.tone === 'warn'
                      ? 'text-[var(--status-warn)]'
                      : label.tone === 'crit'
                        ? 'text-[var(--status-crit)]'
                        : 'text-[var(--text-muted)]';

                return (
                  <span
                    key={label.tempC}
                    className={`font-telemetry absolute top-0 whitespace-nowrap tabular-nums ${transformClass} ${colorClass}`}
                    style={{ left: `${label.posPct}%` }}
                  >
                    {label.tempC} °C
                  </span>
                );
              })}
            </div>
          </div>

          {/* Session telemetry footer aligned neatly along bottom */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[var(--border-divider)]/60 pt-2 text-[11px] text-[var(--text-secondary)]">
            <span data-testid="atf-session-min" className="font-telemetry tabular-nums">
              <span className="font-ui font-normal text-[var(--text-muted)]">
                Мин:{' '}
              </span>
              {isLive && atfMinC !== null ? `${atfMinC} °C` : '—'}
            </span>
            <span className="opacity-35" aria-hidden="true">
              |
            </span>
            <span data-testid="atf-session-max" className="font-telemetry tabular-nums">
              <span className="font-ui font-normal text-[var(--text-muted)]">
                Макс:{' '}
              </span>
              {isLive && atfMaxC !== null ? `${atfMaxC} °C` : '—'}
            </span>
          </div>
        </div>

        {/* CENTER ZONE (~38%): Live 15-Minute ATF Temperature Dynamics Graph */}
        <div className="flex min-w-0 items-center justify-center">
          <svg
            viewBox="0 0 380 180"
            className="h-full max-h-[192px] w-full overflow-visible select-none"
            role="img"
            aria-label="График динамики температуры ATF за 15 минут"
          >
            <defs>
              {/* Vertical thermodynamic spectrum stroke gradient */}
              <linearGradient
                id={id('trend-stroke')}
                x1="0%"
                y1="100%"
                x2="0%"
                y2="0%"
              >
                <stop offset="0%" stopColor={isDark ? '#38bdf8' : '#0284c7'} />
                <stop offset="44%" stopColor={isDark ? '#38bdf8' : '#0284c7'} />
                <stop offset="62%" stopColor={isDark ? '#34d399' : '#059669'} />
                <stop offset="84%" stopColor={isDark ? '#fbbf24' : '#d97706'} />
                <stop offset="100%" stopColor={isDark ? '#f87171' : '#dc2626'} />
              </linearGradient>

              <linearGradient
                id={id('trend-fill')}
                x1="0%"
                y1="0%"
                x2="0%"
                y2="100%"
              >
                <stop offset="0%" stopColor={liveColor} stopOpacity={isDark ? 0.34 : 0.24} />
                <stop offset="65%" stopColor={liveColor} stopOpacity={isDark ? 0.1 : 0.07} />
                <stop offset="100%" stopColor={liveColor} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal grid lines & Y-axis labels */}
            {trendChart.yTicks.map((temp) => {
              const y = trendChart.yForTemp(temp);
              const isOptimumLine = temp === 70;
              return (
                <g key={temp}>
                  <line
                    x1={trendChart.xMin}
                    y1={y}
                    x2={trendChart.xMax}
                    y2={y}
                    stroke={
                      isOptimumLine
                        ? isDark
                          ? 'rgba(52, 211, 153, 0.5)'
                          : 'rgba(5, 150, 105, 0.55)'
                        : isDark
                          ? 'rgba(148, 163, 184, 0.13)'
                          : 'rgba(100, 116, 139, 0.2)'
                    }
                    strokeWidth={isOptimumLine ? '1.1' : '0.8'}
                    strokeDasharray={isOptimumLine ? undefined : undefined}
                  />
                  <text
                    x={trendChart.xMin - 6}
                    y={y + 3.2}
                    textAnchor="end"
                    className="font-telemetry tabular-nums"
                    fontSize="9.2"
                    fontWeight={isOptimumLine ? '700' : '500'}
                    fill={
                      isOptimumLine
                        ? isDark
                          ? '#34d399'
                          : '#047857'
                        : isDark
                          ? '#7b8ca4'
                          : '#64748b'
                    }
                  >
                    {temp} °C
                  </text>
                </g>
              );
            })}

            {/* Vertical grid lines & 0..15 min X-axis labels */}
            {[0, 5, 10, 15].map((min, idx) => {
              const x =
                trendChart.xMin +
                (idx / 3) * (trendChart.xMax - trendChart.xMin);
              return (
                <g key={min}>
                  <line
                    x1={x}
                    y1={trendChart.yTop}
                    x2={x}
                    y2={trendChart.yBottom}
                    stroke={
                      isDark
                        ? 'rgba(148, 163, 184, 0.11)'
                        : 'rgba(100, 116, 139, 0.16)'
                    }
                    strokeWidth="0.8"
                  />
                  <text
                    x={x}
                    y={173}
                    textAnchor={
                      idx === 0 ? 'start' : idx === 3 ? 'end' : 'middle'
                    }
                    className="font-telemetry tabular-nums"
                    fontSize="9.2"
                    fill={isDark ? '#7b8ca4' : '#64748b'}
                  >
                    {min} мин
                  </text>
                </g>
              );
            })}

            {/* Subtle area fill & glowing thermodynamic trend curve (only when live ATF data exists) */}
            {isLive && atfHistory.length > 0 ? (
              <>
                {trendChart.area && (
                  <path d={trendChart.area} fill={`url(#${id('trend-fill')})`} />
                )}
                {trendChart.line && (
                  <>
                    {glowEnabled && isDark && (
                      <path
                        d={trendChart.line}
                        fill="none"
                        stroke={`url(#${id('trend-stroke')})`}
                        strokeWidth="5"
                        strokeLinecap="round"
                        opacity="0.22"
                      />
                    )}
                    <path
                      d={trendChart.line}
                      fill="none"
                      stroke={`url(#${id('trend-stroke')})`}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </>
                )}

                {/* Pulsing optical beacon dot on live right edge */}
                <circle
                  cx={trendChart.last.x}
                  cy={trendChart.last.y}
                  r="6.5"
                  fill={liveColor}
                  className="tx-beacon-ring"
                />
                <circle
                  cx={trendChart.last.x}
                  cy={trendChart.last.y}
                  r="3.8"
                  fill={liveColor}
                  stroke="#ffffff"
                  strokeWidth="1.2"
                />
              </>
            ) : (
              <text
                x={(trendChart.xMin + trendChart.xMax) / 2}
                y={(trendChart.yTop + trendChart.yBottom) / 2 + 4}
                textAnchor="middle"
                className="font-ui"
                fontSize="11.5"
                fontWeight="500"
                fill={isDark ? '#64748b' : '#64748b'}
                opacity="0.85"
              >
                {isAccStandby ? '—' : 'Нет данных'}
              </text>
            )}
          </svg>
        </div>

        {/* RIGHT ZONE (~20%): Cutaway Automatic Transmission Wireframe + Real Status Rows */}
        <div className="tx-recessed flex min-w-0 flex-col justify-between px-3 py-2.5">
          {/* Technical cutaway automatic transmission wireframe with breathing thermal ATF channels */}
          <div className="flex flex-1 items-center justify-center">
            <svg
              viewBox="0 0 184 102"
              className="h-[104px] w-full max-w-[196px] select-none"
              role="img"
              aria-label="Схема циркуляции ATF в АКПП"
            >
              <defs>
                <linearGradient id={id('atf-fluid')} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={liveColor} stopOpacity="0.45" />
                  <stop offset="50%" stopColor={liveColor} stopOpacity="0.95" />
                  <stop offset="100%" stopColor={liveColor} stopOpacity="0.55" />
                </linearGradient>
              </defs>

              {/* Outer cast aluminum 6AT transmission casing wireframe */}
              <g
                fill={isDark ? 'rgba(20, 29, 43, 0.65)' : 'rgba(255, 255, 255, 0.72)'}
                stroke={isDark ? '#70829b' : '#64748b'}
                strokeWidth="1.3"
                strokeLinejoin="round"
              >
                {/* Bellhousing + main gearcase + tailhousing silhouette */}
                <path d="M 16 14 L 30 14 L 46 25 L 116 25 L 128 32 L 154 32 L 154 41 L 166 41 L 166 57 L 154 57 L 154 66 L 130 66 L 122 76 L 118 84 L 48 84 L 44 76 L 26 84 L 16 84 Z" />
              </g>

              {/* Left torque converter (bellhousing) cutaway fins & input hub */}
              <g
                fill="none"
                stroke={isDark ? '#5d6f88' : '#64748b'}
                strokeWidth="1.15"
              >
                <rect x="8" y="44" width="8" height="10" rx="1.2" />
                <path d="M 24 23 C 39 23 44 33 44 49 C 44 65 39 75 24 75 Z" />
                <line x1="27" y1="30" x2="40" y2="30" />
                <line x1="27" y1="36" x2="42" y2="36" />
                <line x1="27" y1="42" x2="43" y2="42" />
                <line x1="27" y1="56" x2="43" y2="56" />
                <line x1="27" y1="62" x2="42" y2="62" />
                <line x1="27" y1="68" x2="40" y2="68" />
                {/* Planetary clutch drum outlines */}
                <rect x="52" y="31" width="18" height="36" rx="2" />
                <rect x="74" y="34" width="38" height="30" rx="2" />
                <rect x="116" y="37" width="14" height="24" rx="1.5" />
                {/* Valve body & lower oil pan ribs */}
                <path d="M 52 72 H 116 M 60 72 V 82 M 76 72 V 82 M 92 72 V 82 M 108 72 V 82" />
                {/* Output shaft collar */}
                <line x1="130" y1="49" x2="165" y2="49" strokeDasharray="3 2" />
              </g>

              {/* Illuminated breathing internal ATF fluid channels (GPU opacity-only, zero feDropShadow filter) */}
              <g
                className={
                  !isLive
                    ? undefined
                    : isOverheat
                      ? 'tx-overheat-pulse'
                      : 'tx-atf-breathe'
                }
                opacity={isLive ? 1 : 0.28}
              >
                {/* Lightweight filter-free optical soft contour halo */}
                {isLive && glowEnabled && (
                  <g opacity={isDark ? 0.28 : 0.16}>
                    <path
                      d="M 28 33 C 37 33 40 39 40 49 C 40 59 37 65 28 65"
                      fill="none"
                      stroke={liveColor}
                      strokeWidth="6.4"
                      strokeLinecap="round"
                    />
                    <rect
                      x="74"
                      y="40"
                      width="38"
                      height="18"
                      rx="4.5"
                      fill={liveColor}
                    />
                    <path
                      d="M 41 49 H 76 M 110 49 H 128 M 61 67 V 77 H 104 V 64"
                      fill="none"
                      stroke={liveColor}
                      strokeWidth="5.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                )}
                {/* Torque converter fluid torus highlight */}
                <path
                  d="M 28 33 C 37 33 40 39 40 49 C 40 59 37 65 28 65"
                  fill="none"
                  stroke={liveColor}
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  opacity="0.78"
                />
                {/* Main central shaft & planetary fluid gallery */}
                <rect
                  x="76"
                  y="42"
                  width="34"
                  height="14"
                  rx="2.5"
                  fill={`url(#${id('atf-fluid')})`}
                  opacity="0.9"
                />
                {/* Hydraulic feed line from sump to clutch drum & converter */}
                <path
                  d="M 41 49 H 76 M 110 49 H 128 M 61 67 V 77 H 104 V 64"
                  fill="none"
                  stroke={liveColor}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Lower sump ATF reservoir thermal shimmer */}
                <rect
                  x="56"
                  y="76"
                  width="54"
                  height="5"
                  rx="2"
                  fill={liveColor}
                  opacity="0.5"
                />
              </g>

              {/* Crisp planetary gear tooth details over fluid core */}
              <g
                stroke={isDark ? '#cbd5e1' : '#334155'}
                strokeWidth="0.9"
                opacity={isDark ? 0.55 : 0.45}
              >
                <line x1="57" y1="35" x2="57" y2="63" />
                <line x1="64" y1="35" x2="64" y2="63" />
                <line x1="84" y1="36" x2="84" y2="62" />
                <line x1="96" y1="36" x2="96" y2="62" />
              </g>
            </svg>
          </div>

          {/* Strictly real threshold row (no duplicate Режим or ГДТ status) */}
          <div
            className="mt-1.5 flex items-baseline justify-between gap-2 border-t pt-2 text-[11px] leading-tight"
            style={{
              borderColor: isDark
                ? 'rgba(148, 163, 184, 0.14)'
                : 'rgba(148, 163, 184, 0.34)',
            }}
          >
            <span className="text-[var(--text-secondary)]">Порог:</span>
            <span className="font-telemetry whitespace-nowrap text-[var(--text-primary)]">
              {atfWarnC} °C
            </span>
          </div>
        </div>
      </div>
    </section>
  );
});
