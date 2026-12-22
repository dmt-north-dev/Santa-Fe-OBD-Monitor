import { useEffect, useReducer, useRef, useState } from 'react';
import {
  RPM_MAX,
  RPM_SEGMENTS_COUNT,
  getRpmSegments,
} from '../../utils/telemetry';
import {
  createPeakHoldState,
  PEAK_HOLD_MS,
  reducePeakHold,
} from '../../utils/peakHold';

interface RpmTachometerProps {
  rpm: number;
  glow?: boolean;
  numberClassName: string;
}

const MAJOR_TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const TOTAL_SUBDIVISIONS = 32; // 0.25k RPM vernier ticks (matches 32 blades 1:1)

/**
 * Smoothly interpolates visual gauge motion at 60fps between 1Hz ECU updates,
 * while respecting reduced-motion preference and idling cleanly when settled.
 */
function useSmoothRpm(targetRpm: number): number {
  const [displayRpm, setDisplayRpm] = useState(targetRpm);
  const currentRef = useRef(targetRpm);
  const targetRef = useRef(targetRpm);
  const lastPublishRef = useRef(0);

  useEffect(() => {
    targetRef.current = targetRpm;

    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      currentRef.current = targetRpm;
      setDisplayRpm(targetRpm);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(50, Math.max(8, now - lastTime));
      lastTime = now;
      const diff = targetRef.current - currentRef.current;

      if (Math.abs(diff) < 3) {
        currentRef.current = targetRef.current;
        setDisplayRpm(targetRef.current);
        return;
      }

      // Responsive exponential damping like an OEM digital stepper needle
      const factor = 1 - Math.exp(-dt / 120);
      currentRef.current += diff * factor;
      if (now - lastPublishRef.current >= 32) {
        lastPublishRef.current = now;
        setDisplayRpm(currentRef.current);
      }
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [targetRpm]);

  return displayRpm;
}

/**
 * Tracks recent peak RPM for the Sport Wedge Peak-Hold segment marker.
 *
 * The decay timer lifecycle is driven by `state.decayPending` transitions, not a
 * per-render cleanup: arming it only when the flag flips true and clearing it only
 * when the flag flips false (or on unmount). This keeps a pending hold alive while
 * rpm keeps streaming below the peak, instead of cancelling it on every tick.
 */
function usePeakHoldRpm(rpm: number): number {
  const [state, dispatch] = useReducer(reducePeakHold, rpm, createPeakHoldState);
  const holdTimerRef = useRef<number | null>(null);

  useEffect(() => {
    dispatch({ type: 'rpm', rpm });
  }, [rpm]);

  useEffect(() => {
    if (state.decayPending && holdTimerRef.current === null) {
      holdTimerRef.current = window.setTimeout(() => {
        holdTimerRef.current = null;
        dispatch({ type: 'decay' });
      }, PEAK_HOLD_MS);
    } else if (!state.decayPending && holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, [state.decayPending]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, []);

  return state.peak;
}

function getBladeHeightPx(progress: number): number {
  // Authentic progressive automotive sport-wedge contour: 14px at 0 RPM -> 52px at 8000 RPM
  return Math.round(14 + 38 * Math.pow(Math.max(0, Math.min(1, progress)), 1.32));
}

function getZoneColorAtRpm(rpm: number): string {
  if (rpm >= 6600) return 'var(--status-crit)';
  if (rpm > 6000) return 'var(--status-warn)';
  return 'var(--accent)';
}

/**
 * Frameless Optitron N-Line automotive tachometer (0–8000 RPM, ~6600 RPM redline):
 * 32 sculpted light-pipe blades with fractional leading-edge illumination,
 * synchronized sweeping optical needle, Peak-Hold marker, and calibrated lower scale.
 */
export function RpmTachometer({
  rpm,
  glow = true,
  numberClassName,
}: RpmTachometerProps) {
  const smoothRpm = useSmoothRpm(rpm);
  const peakRpm = usePeakHoldRpm(rpm);
  const segments = getRpmSegments(smoothRpm);

  const clampedRpm = Math.max(0, Math.min(RPM_MAX, smoothRpm));
  const pct = (clampedRpm / RPM_MAX) * 100;
  const exactSegPos = (clampedRpm / RPM_MAX) * RPM_SEGMENTS_COUNT;
  const activeCount = segments.filter((s) => s.active).length;

  const peakIndex = Math.min(
    RPM_SEGMENTS_COUNT - 1,
    Math.max(0, Math.round((peakRpm / RPM_MAX) * RPM_SEGMENTS_COUNT) - 1),
  );
  const showPeak = peakIndex >= activeCount && peakRpm > smoothRpm + 80;

  const currentZoneColor = getZoneColorAtRpm(clampedRpm);
  const needleHeightPx = getBladeHeightPx(pct / 100) + 4;
  const clampedNeedlePct = Math.max(0.6, Math.min(99.4, pct));

  return (
    <div className="flex flex-1 flex-col justify-between gap-2.5">
      <div className="flex flex-1 items-center justify-center">
        <span
          className={`font-telemetry font-medium leading-none tracking-tight text-[var(--text-primary)] ${numberClassName}`}
        >
          {rpm}
        </span>
      </div>

      <div
        className="w-full select-none"
        aria-label={`Шкала оборотов: ${Math.round(smoothRpm)} об/мин`}
      >
        {/* Frameless optitron blade stage seated directly on the instrument dial */}
        <div className="relative w-full pt-1.5 pr-2 pl-0.5">
          {/* 32 sculpted 3D light-pipe blades + synchronized sweeping optical needle */}
          <div className="relative z-[5]">
            {/* Soft optical backlight bloom confined behind the lit blades (never washes over numerals below) */}
            {glow && pct > 1 && (
              <div
                className="pointer-events-none absolute bottom-0 left-0 z-0 h-[34px] transition-[width] duration-150"
                style={{
                  width: `${Math.min(100, pct + 2)}%`,
                  background: `radial-gradient(ellipse 66% 100% at 92% 100%, color-mix(in srgb, ${currentZoneColor} 22%, transparent) 0%, color-mix(in srgb, ${currentZoneColor} 8%, transparent) 55%, transparent 100%)`,
                }}
                aria-hidden="true"
              />
            )}

            <div className="relative z-[2] grid h-[54px] grid-cols-[repeat(32,minmax(0,1fr))] items-end gap-[3px]">
              {segments.map((seg) => {
                const progress = seg.index / (RPM_SEGMENTS_COUNT - 1);
                const heightPx = getBladeHeightPx(progress);

                // Smooth fractional illumination on the leading edge for fluid 60fps response
                const rawFill = exactSegPos - seg.index;
                const fill = Math.max(0, Math.min(1, rawFill));
                const isPartialTip = fill > 0.06 && fill < 0.96;
                const isFullLit = fill >= 0.96;
                const isPeak = showPeak && seg.index === peakIndex;
                const isTip =
                  (isPartialTip || (isFullLit && seg.index === Math.floor(exactSegPos) - 1)) &&
                  clampedRpm > 40;

                const activeColor =
                  seg.zone === 'critical'
                    ? 'var(--status-crit)'
                    : seg.zone === 'warning'
                      ? 'var(--status-warn)'
                      : 'var(--accent)';

                const inactiveColor =
                  seg.zone === 'critical'
                    ? 'var(--rpm-track-crit)'
                    : seg.zone === 'warning'
                      ? 'var(--rpm-track-warn)'
                      : 'var(--rpm-track)';

                const isLit = isFullLit || isPartialTip || isPeak;
                // Natural optical luminance falloff from the hot sweeping tip back toward 0 RPM
                const distFromTip = Math.max(0, exactSegPos - seg.index);
                const tipBoost = Math.max(0, 1 - distFromTip / Math.max(5, exactSegPos * 0.65));

                const unlitBackground = `linear-gradient(180deg, color-mix(in srgb, ${inactiveColor} 82%, var(--text-primary) 18%) 0%, ${inactiveColor} 22%, color-mix(in srgb, ${inactiveColor} 76%, #000000 24%) 100%)`;

                const litBackground = isTip
                  ? `linear-gradient(180deg, #ffffff 0%, color-mix(in srgb, ${activeColor} 42%, #ffffff) 15%, ${activeColor} 48%, color-mix(in srgb, ${activeColor} 76%, #000000) 88%, color-mix(in srgb, ${activeColor} 65%, #ffffff) 100%)`
                  : isPeak
                    ? `linear-gradient(180deg, #ffffff 0%, color-mix(in srgb, ${activeColor} 58%, #ffffff) 24%, ${activeColor} 74%, color-mix(in srgb, ${activeColor} 70%, #000000) 100%)`
                    : `linear-gradient(180deg, color-mix(in srgb, ${activeColor} ${Math.round(56 - tipBoost * 18)}%, #ffffff) 0%, ${activeColor} 36%, color-mix(in srgb, ${activeColor} 78%, #000000) 88%, color-mix(in srgb, ${activeColor} 72%, #ffffff) 100%)`;

                const unlitCapColor =
                  seg.zone === 'critical'
                    ? 'color-mix(in srgb, var(--status-crit) 85%, transparent)'
                    : seg.zone === 'warning'
                      ? 'color-mix(in srgb, var(--status-warn) 74%, transparent)'
                      : undefined;

                return (
                  <div
                    key={seg.index}
                    className="relative w-full overflow-hidden"
                    style={{
                      height: `${heightPx}px`,
                      transform: 'skewX(-14deg)',
                      transformOrigin: 'bottom center',
                      borderRadius: '2px 2px 1px 1px',
                      background: unlitBackground,
                      borderTop: !isLit && unlitCapColor ? `2px solid ${unlitCapColor}` : undefined,
                      boxShadow: !isLit
                        ? 'inset 0 1px 1.5px rgba(0, 0, 0, 0.3), inset 1px 0 0 rgba(255, 255, 255, 0.06)'
                        : undefined,
                    }}
                  >
                    {/* Illuminated acrylic light-pipe overlay (supports smooth partial tip luminance) */}
                    {isLit && (
                      <div
                        className="absolute inset-0"
                        style={{
                          background: litBackground,
                          opacity: isPeak ? 0.95 : isPartialTip ? 0.35 + fill * 0.65 : 0.88 + tipBoost * 0.12,
                          boxShadow: glow
                            ? isTip
                              ? `inset 0 1px 0 rgba(255, 255, 255, 0.92), inset 1px 0 0 rgba(255, 255, 255, 0.38), 0 0 10px color-mix(in srgb, ${activeColor} 75%, transparent)`
                              : `inset 0 1px 0 rgba(255, 255, 255, 0.62), inset 1px 0 0 rgba(255, 255, 255, 0.22), 0 0 6px color-mix(in srgb, ${activeColor} 38%, transparent)`
                            : 'inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 1px 0 0 rgba(255, 255, 255, 0.18)',
                        }}
                      />
                    )}
                  </div>
                );
              })}

              {/* Synchronized analog-digital optical sweeping needle */}
              {clampedRpm > 40 && (
                <div
                  className="pointer-events-none absolute bottom-0 z-10"
                  style={{
                    left: `${clampedNeedlePct}%`,
                    height: `${needleHeightPx}px`,
                    transform: 'translateX(-50%) skewX(-14deg)',
                    transformOrigin: 'bottom center',
                  }}
                  aria-hidden="true"
                >
                  {/* Colored optical needle body */}
                  <div
                    className="h-full w-[2.5px] rounded-full"
                    style={{
                      background: `linear-gradient(180deg, #ffffff 0%, ${currentZoneColor} 45%, ${currentZoneColor} 100%)`,
                      boxShadow: glow
                        ? `0 0 3px rgba(0, 0, 0, 0.45), 0 0 10px 1px color-mix(in srgb, ${currentZoneColor} 85%, transparent)`
                        : '0 0 2px rgba(0, 0, 0, 0.4)',
                    }}
                  />
                  {/* Razor-thin luminous white inner core */}
                  <div
                    className="absolute inset-y-[1px] left-1/2 w-[1px] -translate-x-1/2 rounded-full bg-white/95"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Machined optical baseline rail (frameless horizon line under blades) */}
          <div className="relative z-[6] mt-1.5">
            <div
              className="relative h-[3px] w-full overflow-hidden rounded-full bg-[var(--border-divider)]"
              style={{
                boxShadow: 'inset 0 1px 1px rgba(0, 0, 0, 0.3)',
              }}
            >
              {/* Painted amber caution band (6000–6600 RPM) */}
              <div
                className="pointer-events-none absolute inset-y-0"
                style={{
                  left: '75%',
                  width: '7.5%',
                  backgroundColor: 'var(--status-warn)',
                  opacity: 0.58,
                }}
              />
              {/* Painted crimson redline band (6600–8000 RPM) */}
              <div
                className="pointer-events-none absolute inset-y-0 right-0"
                style={{
                  left: '82.5%',
                  backgroundColor: 'var(--status-crit)',
                  opacity: 0.82,
                }}
              />
              {/* Active illuminated fiber-optic trace along baseline */}
              {/* Container width tracks RPM; the inner layer keeps the full-scale gradient width so zone colours stay pinned to 75% / 82.5% (no clip-path compositing). */}
              <div
                className="h-full overflow-hidden rounded-l-full"
                style={{ width: `${pct}%` }}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${10000 / Math.max(pct, 0.01)}%`,
                    background:
                      'linear-gradient(90deg, color-mix(in srgb, var(--accent) 45%, transparent) 0%, var(--accent) 75%, var(--status-warn) 75.5%, var(--status-warn) 82.5%, var(--status-crit) 83%, var(--status-crit) 100%)',
                    boxShadow: glow ? `0 0 6px ${currentZoneColor}` : 'none',
                  }}
                />
              </div>
            </div>

            {/* Crisp optical pointer bead anchored directly on the baseline rail */}
            {clampedRpm > 40 && (
              <div
                className="pointer-events-none absolute top-1/2 z-10 h-[5px] w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
                style={{
                  left: `${clampedNeedlePct}%`,
                  boxShadow: glow
                    ? `0 0 0 1px ${currentZoneColor}, 0 0 8px 1px ${currentZoneColor}`
                    : `0 0 0 1px ${currentZoneColor}`,
                }}
                aria-hidden="true"
              />
            )}
          </div>

          {/* Precision vernier graduation ticks & calibrated numerals (0..8) BELOW the scale */}
          <div className="relative mt-1">
            {/* 33 engraved ruler ticks (major / half-thousand / quarter-thousand) */}
            <div className="relative h-[9px] w-full" aria-hidden="true">
              {Array.from({ length: TOTAL_SUBDIVISIONS + 1 }, (_, idx) => {
                const tickRpm = (idx / TOTAL_SUBDIVISIONS) * RPM_MAX;
                const posPct = (idx / TOTAL_SUBDIVISIONS) * 100;
                const isMajor = idx % 4 === 0;
                const isHalf = !isMajor && idx % 2 === 0;
                const isRed = tickRpm >= 6600;
                const isWarn = !isRed && tickRpm > 6000;
                const isPassed = clampedRpm >= tickRpm - 80 && idx > 0;

                const tickHeight = isMajor ? 8 : isHalf ? 5 : 2.5;
                const tickWidth = isMajor ? (isRed ? 1.75 : 1.5) : 1;
                const tickColor = isRed
                  ? 'var(--status-crit)'
                  : isWarn
                    ? 'var(--status-warn)'
                    : isPassed
                      ? 'var(--accent)'
                      : 'var(--text-muted)';
                const tickOpacity = isMajor
                  ? isRed || isPassed
                    ? 0.95
                    : 0.72
                  : isHalf
                    ? isRed || isWarn
                      ? 0.72
                      : isPassed
                        ? 0.68
                        : 0.48
                    : isRed
                      ? 0.45
                      : 0.3;

                return (
                  <span
                    key={idx}
                    className="absolute top-0 rounded-b-full transition-colors duration-150"
                    style={{
                      left: `${posPct}%`,
                      transform:
                        idx === 0
                          ? 'none'
                          : idx === TOTAL_SUBDIVISIONS
                            ? 'translateX(-100%)'
                            : 'translateX(-50%)',
                      width: `${tickWidth}px`,
                      height: `${tickHeight}px`,
                      backgroundColor: tickColor,
                      opacity: tickOpacity,
                    }}
                  />
                );
              })}
            </div>

            {/* Calibrated 0–8 numerals seated cleanly beneath major ticks */}
            <div className="relative mt-1 h-[14px] w-full">
              {MAJOR_TICKS.map((tick) => {
                const posPct = (tick / 8) * 100;
                const isRed = tick >= 7;
                const isPassed = clampedRpm >= tick * 1000 - 180 && tick > 0;
                const isCurrentNearest =
                  clampedRpm > 250 && Math.abs(clampedRpm - tick * 1000) <= 450;

                return (
                  <span
                    key={tick}
                    className="font-telemetry absolute top-0 text-[11.5px] leading-none transition-colors duration-150"
                    style={{
                      left: `${posPct}%`,
                      transform:
                        tick === 0
                          ? 'none'
                          : tick === 8
                            ? 'translateX(-100%)'
                            : 'translateX(-50%)',
                      color: isRed
                        ? 'var(--status-crit)'
                        : isCurrentNearest
                          ? 'var(--text-primary)'
                          : isPassed
                            ? 'var(--text-primary)'
                            : 'var(--text-muted)',
                      fontWeight: isRed || isCurrentNearest || isPassed ? 700 : 500,
                      opacity: isRed ? 0.96 : isPassed || isCurrentNearest ? 1 : 0.78,
                      textShadow:
                        glow && (isCurrentNearest || (isRed && clampedRpm >= 6600))
                          ? `0 0 8px color-mix(in srgb, ${isRed ? 'var(--status-crit)' : 'var(--accent)'} 48%, transparent)`
                          : 'none',
                    }}
                  >
                    {tick}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
