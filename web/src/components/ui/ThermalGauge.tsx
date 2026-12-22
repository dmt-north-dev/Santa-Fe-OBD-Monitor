import { createContext, memo, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { StatusLevel, TempStyleId } from '../../types/dashboard';
import {
  getThermalPercent,
  getThermalScaleSpec,
  getThermalZoneAt,
  statusColorVar,
} from '../../utils/telemetry';
import {
  TREND_SAMPLE_COUNT,
  buildMonotoneSplinePath,
  computeMovingAverage,
} from '../../utils/thermalChart';
import type { ThermalFluidKind } from '../../utils/thermalChart';

/**
 * Broadcasts whether live ECU telemetry is currently connected so thermal
 * gauges can render a calm "Нет данных" state instead of fake 0 °C warmup
 * readings when the adapter is disconnected or stale.
 */
export const EcuLiveDataContext = createContext<boolean | null>(null);
/** True while the adapter answers but the ECU is asleep (ACC standby) and frozen values must show as «—». */
export const EcuAccStandbyContext = createContext<boolean | null>(null);

interface ThermalGaugeProps {
  kind: 'coolant' | 'atf' | 'oil';
  tempC: number;
  warnC: number;
  level: StatusLevel;
  styleVariant?: TempStyleId;
  glow?: boolean;
  numberClassName: string;
  scalePreset?: 'compact' | 'standard' | 'large';
  hasData?: boolean;
}

const LED_CELLS = 14;
const WINTER_HISTORY_FLOOR_C = -50;

/* ============================================================================
 * COLUMN + TREND — «Столбец + тренд» (Segmented Vertical LEDs + Thermal Wave)
 * Supports negative winter temperatures with adaptive sub-zero scale expansion.
 * ========================================================================== */
function ColumnTrendGauge({
  kind,
  tempC,
  warnC,
  level,
  glow,
  numberClassName,
  hasData,
}: {
  kind: ThermalFluidKind;
  tempC: number;
  warnC: number;
  level: StatusLevel;
  glow: boolean;
  numberClassName: string;
  hasData: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const isAccStandby = useContext(EcuAccStandbyContext) === true;
  const zoneGradId = `${uid}-zone`;
  const critZoneGradId = `${uid}-crit-zone`;
  const dropLineGradId = `${uid}-drop`;

  const chartBoxRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState({ w: 420, h: 168 });

  const baseSpec = useMemo(
    () => getThermalScaleSpec(kind, warnC),
    [kind, warnC],
  );

  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        setBoxSize((prev) =>
          prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH },
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [history, setHistory] = useState<number[]>(() => {
    if (!hasData || !Number.isFinite(tempC)) return [];
    const initial = Number(
      Math.max(WINTER_HISTORY_FLOOR_C, Math.min(baseSpec.maxC, tempC)).toFixed(2),
    );
    return [initial];
  });

  useEffect(() => {
    if (!hasData || !Number.isFinite(tempC)) {
      setHistory((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const clamped = Number(
      Math.max(WINTER_HISTORY_FLOOR_C, Math.min(baseSpec.maxC, tempC)).toFixed(2),
    );
    setHistory((prev) => {
      if (prev.length === 0) {
        return [clamped];
      }
      const last = prev[prev.length - 1];
      if (Math.abs(clamped - last) < 0.05) {
        return prev;
      }
      const next = [...prev, clamped];
      return next.length > TREND_SAMPLE_COUNT
        ? next.slice(next.length - TREND_SAMPLE_COUNT)
        : next;
    });
  }, [hasData, tempC, baseSpec.maxC]);

  const safeTemp = Number.isFinite(tempC) ? tempC : 0;

  const minObservedTempC = useMemo(() => {
    if (!hasData) return undefined;
    if (history.length === 0) return safeTemp;
    return Math.min(safeTemp, ...history);
  }, [hasData, safeTemp, history]);

  const spec = useMemo(
    () => getThermalScaleSpec(kind, warnC, minObservedTempC),
    [kind, warnC, minObservedTempC],
  );

  const pct = hasData ? getThermalPercent(safeTemp, spec) : 0;
  const activeCells = hasData ? Math.round((pct / 100) * LED_CELLS) : 0;
  const activeColor = hasData ? statusColorVar(level) : 'var(--text-muted)';
  const displayTemp = hasData ? Math.round(safeTemp) : '—';

  const w = boxSize.w;
  const h = boxSize.h;
  const padTop = 10;
  const padBottom = 22;
  const padLeft = 0;
  const padRight = 13;
  const plotW = Math.max(60, w - padLeft - padRight);
  const plotH = Math.max(40, h - padTop - padBottom);
  const baselineY = h - padBottom;

  const toY = (t: number) =>
    padTop + plotH * (1 - getThermalPercent(t, spec) / 100);

  const { avgCoords, linePath, avgPath, areaPath, lastPt } = useMemo(() => {
    if (!hasData || history.length === 0) {
      return {
        coords: [] as Array<{ x: number; y: number }>,
        avgCoords: [] as Array<{ x: number; y: number }>,
        linePath: '',
        avgPath: '',
        areaPath: '',
        lastPt: { x: padLeft + plotW, y: baselineY },
      };
    }
    const toPointY = (t: number) =>
      padTop + plotH * (1 - getThermalPercent(t, spec) / 100);
    const pts =
      history.length === 1
        ? [{ x: padLeft + plotW, y: toPointY(history[0]) }]
        : history.map((val, i) => ({
            x: padLeft + (i / Math.max(1, history.length - 1)) * plotW,
            y: toPointY(val),
          }));
    const avgVals = history.length > 1 ? computeMovingAverage(history, 3) : [];
    const avgPts = avgVals.map((val, i) => ({
      x: padLeft + (i / Math.max(1, avgVals.length - 1)) * plotW,
      y: toPointY(val),
    }));
    const mainD = pts.length > 1 ? buildMonotoneSplinePath(pts) : '';
    const avgD = avgPts.length > 1 ? buildMonotoneSplinePath(avgPts) : '';
    const last = pts[pts.length - 1] ?? { x: padLeft + plotW, y: baselineY };
    const areaD =
      pts.length > 1
        ? `${mainD} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${baselineY.toFixed(2)} Z`
        : '';
    return {
      coords: pts,
      avgCoords: avgPts,
      linePath: mainD,
      avgPath: avgD,
      areaPath: areaD,
      lastPt: last,
    };
  }, [hasData, history, plotW, plotH, padLeft, padTop, baselineY, spec]);

  // Thermal zone vertical stops in user-space coordinates (top = maxC -> bottom = minC)
  const yCold = toY(spec.coldEndC);
  const yWarn = toY(spec.warnStartC);
  const yCrit = toY(spec.critStartC);
  const critStop = Math.max(0, Math.min(100, 100 - getThermalPercent(spec.critStartC, spec)));
  const warnStop = Math.max(0, Math.min(100, 100 - getThermalPercent(spec.warnStartC, spec)));
  const coldStop = Math.max(0, Math.min(100, 100 - getThermalPercent(spec.coldEndC, spec)));

  // Vertical solid time-division gridlines (5 intervals)
  const timeDivisions = 5;
  const verticalGridXs = Array.from({ length: timeDivisions - 1 }, (_, i) =>
    padLeft + ((i + 1) / timeDivisions) * plotW,
  );

  // Subtle horizontal reference ticks (solid hairlines, zero dashes)
  const scaleTicks = useMemo(() => {
    const unique = new Set<number>([...spec.midTicks, spec.warnStartC]);
    return Array.from(unique)
      .filter((t) => t > spec.minC + 6 && t < spec.maxC - 6)
      .sort((a, b) => a - b);
  }, [spec]);

  return (
    <div className="flex flex-1 items-center gap-4 px-1">
      {/* Left 14-cell segmented vertical thermal LED column */}
      <div className="flex h-[168px] shrink-0 items-center gap-2 [@media(max-height:640px)]:h-[130px]">
        <div className="flex h-full min-w-[26px] flex-col justify-between py-0.5 text-right">
          <span className="font-telemetry text-[10.5px] font-bold leading-none text-[var(--status-crit)]">
            H
          </span>
          <span
            data-testid={`thermal-min-label-${kind}`}
            className="font-telemetry text-[10.5px] font-bold leading-none text-[var(--status-cold)]"
          >
            {spec.minC}°
          </span>
        </div>

        <div className="flex h-full w-8 flex-col-reverse justify-between rounded-xl border border-[var(--border-divider)] bg-[var(--bg-card-recessed)] p-1.5 [@media(max-height:640px)]:p-1">
          {Array.from({ length: LED_CELLS }, (_, idx) => {
            const cellTemp =
              spec.minC + ((idx + 0.5) / LED_CELLS) * (spec.maxC - spec.minC);
            const cellZone = getThermalZoneAt(cellTemp, spec);
            const isActive = idx < activeCells;
            const isTopLit = idx === Math.max(0, activeCells - 1) && activeCells > 0;
            const cellColor = statusColorVar(cellZone);
            const inactiveBg =
              cellZone === 'critical'
                ? 'var(--rpm-track-crit)'
                : cellZone === 'warning'
                  ? 'var(--rpm-track-warn)'
                  : 'var(--rpm-track)';

            return (
              <div
                key={idx}
                className="h-[7px] w-full rounded-[2px] transition-colors duration-150 [@media(max-height:640px)]:h-[5.5px]"
                style={{
                  backgroundColor: isActive ? cellColor : inactiveBg,
                  boxShadow:
                    isTopLit && glow
                      ? `0 0 8px color-mix(in srgb, ${cellColor} 65%, transparent)`
                      : 'none',
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Right hero digits floating over realistic automotive thermal telemetry plot */}
      <div
        ref={chartBoxRef}
        className="relative flex h-[168px] flex-1 flex-col items-center justify-center overflow-hidden rounded-xl border border-[var(--border-divider)] bg-[var(--bg-card-recessed)]/70 px-3 [@media(max-height:640px)]:h-[130px]"
        style={{
          boxShadow: 'inset 0 2px 10px rgba(0, 0, 0, 0.14)',
        }}
      >
        {/* Subtle recessed instrument glass top sheen */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-10"
          style={{
            background: 'var(--hud-glass-sheen)',
            opacity: 0.55,
          }}
          aria-hidden="true"
        />

        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden="true"
        >
          <defs>
            {/* True physical Y-mapped thermal zone color gradient */}
            <linearGradient
              id={zoneGradId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={padTop}
              x2="0"
              y2={baselineY}
            >
              <stop offset="0%" stopColor="var(--status-crit)" />
              <stop offset={`${critStop.toFixed(1)}%`} stopColor="var(--status-crit)" />
              <stop offset={`${warnStop.toFixed(1)}%`} stopColor="var(--status-warn)" />
              <stop
                offset={`${Math.min(99, warnStop + 4).toFixed(1)}%`}
                stopColor="var(--status-ok)"
              />
              <stop
                offset={`${Math.max(1, coldStop - 3).toFixed(1)}%`}
                stopColor="var(--status-ok)"
              />
              <stop
                offset={`${Math.min(100, coldStop + 3).toFixed(1)}%`}
                stopColor="var(--status-cold)"
              />
              <stop offset="100%" stopColor="var(--status-cold)" />
            </linearGradient>

            {/* Overheat ceiling zone gradient */}
            <linearGradient
              id={critZoneGradId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="0"
              y2={yWarn}
            >
              <stop offset="0%" stopColor="var(--status-crit)" stopOpacity="0.14" />
              <stop offset="100%" stopColor="var(--status-crit)" stopOpacity="0.03" />
            </linearGradient>

            {/* Solid vertical current-sample drop-line fade */}
            <linearGradient
              id={dropLineGradId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={lastPt.y}
              x2="0"
              y2={baselineY}
            >
              <stop offset="0%" stopColor={activeColor} stopOpacity="0.65" />
              <stop offset="100%" stopColor={activeColor} stopOpacity="0.06" />
            </linearGradient>
          </defs>

          {/* Translucent operating corridor (normal range) — solid hairline borders */}
          <rect
            x="0"
            y={yWarn}
            width={w}
            height={Math.max(0, yCold - yWarn)}
            fill="var(--status-ok)"
            fillOpacity="0.055"
          />

          {/* Translucent overheat ceiling zone above warning threshold */}
          <rect
            x="0"
            y="0"
            width={w}
            height={Math.max(0, yWarn)}
            fill={`url(#${critZoneGradId})`}
          />

          {/* Subtle solid vertical time-division graticule */}
          {verticalGridXs.map((gx, i) => (
            <line
              key={`vg-${i}`}
              x1={gx}
              y1={padTop}
              x2={gx}
              y2={baselineY}
              stroke="var(--text-muted)"
              strokeWidth="0.75"
              strokeOpacity="0.12"
            />
          ))}

          {/* Solid horizontal temperature scale gridlines */}
          {scaleTicks.map((t) => {
            const ty = toY(t);
            const isWarn = t === spec.warnStartC;
            const isZeroFreeze = t === 0 && spec.minC < 0;
            return (
              <g key={`hg-${t}`}>
                <line
                  x1="0"
                  y1={ty}
                  x2={w}
                  y2={ty}
                  stroke={
                    isWarn
                      ? 'var(--status-crit)'
                      : isZeroFreeze
                        ? 'var(--status-cold)'
                        : 'var(--text-muted)'
                  }
                  strokeWidth={isWarn || isZeroFreeze ? '0.9' : '0.75'}
                  strokeOpacity={isWarn ? '0.32' : isZeroFreeze ? '0.34' : '0.14'}
                />
                {/* Left-edge solid micro-tick */}
                <line
                  x1="0"
                  y1={ty}
                  x2="5"
                  y2={ty}
                  stroke={
                    isWarn
                      ? 'var(--status-crit)'
                      : isZeroFreeze
                        ? 'var(--status-cold)'
                        : 'var(--text-secondary)'
                  }
                  strokeWidth="1"
                  strokeOpacity={isWarn ? '0.58' : isZeroFreeze ? '0.62' : '0.36'}
                />
              </g>
            );
          })}

          {/* Solid cold-to-normal lower corridor boundary */}
          <line
            x1="0"
            y1={yCold}
            x2={w}
            y2={yCold}
            stroke="var(--status-ok)"
            strokeWidth="0.75"
            strokeOpacity="0.22"
          />

          {/* Solid critical redline ceiling hairline (distinct above warning) */}
          {yCrit > 4 && (
            <line
              x1="0"
              y1={yCrit}
              x2={w}
              y2={yCrit}
              stroke="var(--status-crit)"
              strokeWidth="0.7"
              strokeOpacity="0.2"
            />
          )}

          {/* Solid bottom time axis baseline + crisp inward ruler notches */}
          <line
            x1="0"
            y1={baselineY}
            x2={w}
            y2={baselineY}
            stroke="var(--border-subtle)"
            strokeWidth="0.9"
            strokeOpacity="0.68"
          />
          {Array.from({ length: 21 }, (_, idx) => {
            const tx = padLeft + (idx / 20) * plotW;
            const isMajor = idx % 4 === 0;
            return (
              <line
                key={`bt-${idx}`}
                x1={tx}
                y1={baselineY}
                x2={tx}
                y2={baselineY - (isMajor ? 5 : 2.5)}
                stroke="var(--text-muted)"
                strokeWidth={isMajor ? '0.95' : '0.7'}
                strokeOpacity={isMajor ? '0.42' : '0.22'}
              />
            );
          })}

          {/* Legible left-edge temperature scale markings (11 px, high contrast in Day & Night) */}
          {scaleTicks.map((t) => {
            const ty = toY(t);
            const isWarn = t === spec.warnStartC;
            const isZeroFreeze = t === 0 && spec.minC < 0;
            return (
              <text
                key={`lbl-${t}`}
                x="8"
                y={Math.max(12, ty - 3)}
                className="font-telemetry"
                fontSize="11"
                fontWeight="600"
                fill={
                  isWarn
                    ? 'var(--status-crit)'
                    : isZeroFreeze
                      ? 'var(--status-cold)'
                      : 'var(--text-secondary)'
                }
                fillOpacity={isWarn || isZeroFreeze ? '0.92' : '0.84'}
              >
                {t}°
              </text>
            );
          })}

          {/* Legible bottom-edge timeline markers (11 px, high contrast in Day & Night) */}
          {hasData && (
            <>
              <text
                x="8"
                y={h - 5}
                className="font-telemetry"
                fontSize="11"
                fontWeight="600"
                fill="var(--text-secondary)"
                fillOpacity="0.82"
              >
                -10м
              </text>
              <text
                x={padLeft + plotW * 0.5}
                y={h - 5}
                textAnchor="middle"
                className="font-telemetry"
                fontSize="11"
                fontWeight="600"
                fill="var(--text-secondary)"
                fillOpacity="0.82"
              >
                -5м
              </text>
              <text
                x={lastPt.x - 1}
                y={h - 5}
                textAnchor="end"
                className="font-telemetry"
                fontSize="11"
                fontWeight="600"
                fill="var(--text-secondary)"
                fillOpacity="0.88"
              >
                сейчас
              </text>
            </>
          )}

          {/* 2D thermal-zone gradient area under curve */}
          {areaPath && (
            <path
              d={areaPath}
              fill={`url(#${zoneGradId})`}
              fillOpacity="0.16"
            />
          )}

          {/* Solid thermal-inertia moving-average baseline trace */}
          {avgCoords.length > 1 && (
            <path
              d={avgPath}
              fill="none"
              stroke="var(--text-secondary)"
              strokeWidth="1.05"
              strokeOpacity="0.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Lightweight filter-free translucent under-halo trace */}
          {glow && linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={`url(#${zoneGradId})`}
              strokeWidth="5.6"
              strokeOpacity="0.22"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Primary crisp OBD telemetry trace (Y-mapped thermal zone color) */}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={`url(#${zoneGradId})`}
              strokeWidth="2.35"
              strokeOpacity="0.96"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Ultra-fine specular highlight along top edge of curve */}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="#ffffff"
              strokeWidth="0.65"
              strokeOpacity="0.18"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Solid vertical drop-line and right-edge index leader at live point */}
          {hasData && (
            <>
              <line
                x1={lastPt.x}
                y1={lastPt.y}
                x2={lastPt.x}
                y2={baselineY}
                stroke={`url(#${dropLineGradId})`}
                strokeWidth="1"
              />
              <line
                x1={lastPt.x}
                y1={lastPt.y}
                x2={w}
                y2={lastPt.y}
                stroke={activeColor}
                strokeWidth="1"
                strokeOpacity="0.48"
              />

              {/* Perfectly circular live telemetry endpoint beacon */}
              <circle
                cx={lastPt.x}
                cy={lastPt.y}
                r="7.2"
                fill={activeColor}
                fillOpacity="0.16"
                stroke={activeColor}
                strokeWidth="0.85"
                strokeOpacity="0.42"
              />
              <circle cx={lastPt.x} cy={lastPt.y} r="3.4" fill={activeColor} />
              <circle cx={lastPt.x} cy={lastPt.y} r="1.35" fill="#ffffff" fillOpacity="0.92" />
            </>
          )}
        </svg>

        <div
          className={`relative z-10 flex w-full flex-col items-center justify-center ${
            hasData ? '' : 'pb-5'
          }`}
        >
          <div className="flex w-full items-baseline pl-9 pr-1">
            <span
              className={`font-telemetry flex-1 text-center font-semibold leading-[0.88] tracking-[-0.03em] transition-colors duration-200 ${numberClassName}`}
              style={{
                color: activeColor,
                textShadow:
                  hasData && glow && level !== 'cold'
                    ? `0 0 22px color-mix(in srgb, ${activeColor} 28%, transparent)`
                    : 'none',
              }}
            >
              {displayTemp}
            </span>
            <span
              className={`font-ui w-9 shrink-0 text-right text-2xl font-normal text-[var(--text-secondary)] ${
                hasData ? 'opacity-85' : 'opacity-30'
              }`}
            >
              °C
            </span>
          </div>
          {!hasData && !isAccStandby && (
            <span className="mt-1 rounded-full border border-[var(--border-divider)] bg-[var(--bg-card)]/90 px-2.5 py-0.5 text-[11px] font-medium tracking-[0.02em] text-[var(--text-muted)]">
              Нет данных
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * Unified Thermal Gauge Renderer (Column + Trend)
 * ========================================================================== */
export const ThermalGauge = memo(function ThermalGauge({
  kind,
  tempC,
  warnC,
  level,
  glow = true,
  numberClassName,
  hasData,
}: ThermalGaugeProps) {
  const ctxLive = useContext(EcuLiveDataContext);
  const isFiniteTemp = Number.isFinite(tempC);
  const resolvedHasData =
    hasData !== undefined
      ? hasData && isFiniteTemp
      : ctxLive !== null
        ? ctxLive && isFiniteTemp
        : isFiniteTemp;

  return (
    <ColumnTrendGauge
      kind={kind}
      tempC={tempC}
      warnC={warnC}
      level={level}
      glow={glow}
      numberClassName={numberClassName}
      hasData={resolvedHasData}
    />
  );
});
