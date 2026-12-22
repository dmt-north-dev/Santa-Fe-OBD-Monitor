import {
  memo,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type {
  DashboardSettings,
  EngineHoursState,
  GearSelector,
  TelemetryData,
} from '../../types/dashboard';
import {
  BAR_SPRING_CONFIG,
  DUAL_DIAL_START_DEG,
  DUAL_DIAL_SWEEP_DEG,
  LOAD_IDLE_DEADBAND_PCT,
  NEEDLE_SPRING_CONFIG,
  RPM_IDLE_DEADBAND_RATIO,
  SPEED_IDLE_DEADBAND_RATIO,
  THERMAL_SPRING_CONFIG,
  WELCOME_CEREMONY_DURATION_MS,
  applySettledDeadband,
  clamp01,
  computeDualDialsMood,
  computeScaleProximity,
  computeThermalVisual,
  createSpringState,
  evaluateWelcomeCeremony,
  getDualDialsAccentPalette,
  lerp,
  rgbToCss,
  stepSpring,
  type SpringState,
} from '../../utils/dualDialsPhysics';
import type { LiveTelemetryStore } from '../../utils/liveTelemetryStore';
import type { CameraAlertLevel } from '../../utils/cameraBridge';
import {
  createInitialOverspeedMotionOutput,
  createOverspeedMotionState,
  isOverspeedMotionActive,
  isReducedOverspeedSettled,
  stepOverspeedMotion,
  type OverspeedMotionOutput,
} from '../../utils/overspeedMotion';
import {
  computeFullscreenMetrics,
  describeSvgArc,
  polarToCartesian,
  toneColorForLevel,
  toneColorForLoad,
} from '../../utils/fullscreenDash';
import {
  TELEMETRY_FONT_OPTIONS,
  getGearModeTone,
  getThermalScaleSpec,
} from '../../utils/telemetry';
import { EcuAccStandbyContext, EcuLiveDataContext } from '../ui/ThermalGauge';
import { DualThermalArc } from './DualThermalArc';
import {
  DIAL_VIEWBOX_HEIGHT,
  DIAL_VIEWBOX_WIDTH,
  bakeDialLabelAtlas,
  bakeSharedGlareSprite,
  buildDialLabelAtlasKey,
  computeDialCanvasMetrics,
  createLiveScaleLighting,
  createOverspeedGradients,
  createScaleHysteresisState,
  evaluateScaleLighting,
  mixCssColors,
  renderDynamicDialCanvas,
  renderStaticDialCanvas,
  syncCanvasBackingSize,
  type DialCanvasMetrics,
  type DialLabelAtlas,
  type DialLabelAtlasColors,
  type LiveScaleLighting,
  type OverspeedGradientCache,
  type ScaleHysteresisState,
  type SharedGlareSprite,
} from './dualDialCanvasRenderer';

interface DashDualDialsProps {
  telemetry: TelemetryData;
  liveTelemetryStore?: LiveTelemetryStore;
  engineHours: EngineHoursState;
  settings: DashboardSettings;
  resolvedTheme: 'dark' | 'light';
  ceremonyReady?: boolean;
  cameraLevel?: CameraAlertLevel;
  cameraExcessKmh?: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

const SELECTORS: GearSelector[] = ['P', 'R', 'N', 'D'];
const ARIA_LABEL_THROTTLE_MS = 2_000;
const TT_FORS_CSS_FAMILY =
  TELEMETRY_FONT_OPTIONS.find((f) => f.id === 'tt-fors')?.cssFamily ??
  "'TT Fors', 'TT Fors Variable', 'Poppins', sans-serif";

function shouldSkipWelcomeCeremony(): boolean {
  if (typeof window === 'undefined') return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get('autostart') === '1') return true;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  return false;
}

function quantizeUnit(value: number): number {
  return Math.round(value * 20) / 20;
}

function quantizeChannel(value: number): number {
  return Math.min(255, Math.round(value / 8) * 8);
}

function quantizeRgb(color: { r: number; g: number; b: number }) {
  return {
    r: quantizeChannel(color.r),
    g: quantizeChannel(color.g),
    b: quantizeChannel(color.b),
  };
}

function quantizeMood(mood: ReturnType<typeof computeDualDialsMood>) {
  return {
    ...mood,
    sportBlend: quantizeUnit(mood.sportBlend),
    redlineProximity: quantizeUnit(mood.redlineProximity),
    shiftLightIntensity: quantizeUnit(mood.shiftLightIntensity),
    accentRgb: quantizeRgb(mood.accentRgb),
    coreRgb: quantizeRgb(mood.coreRgb),
    ambientRgb: quantizeRgb(mood.ambientRgb),
    rubyRgb: quantizeRgb(mood.rubyRgb),
  };
}

const liveAttrCache = new WeakMap<Element, Record<string, string>>();
const liveTextCache = new WeakMap<Element, string>();

function setLiveText(el: Element | null | undefined, value: string): void {
  if (!el) return;
  if (liveTextCache.get(el) === value) return;
  liveTextCache.set(el, value);
  el.textContent = value;
}

function setLiveAttr(el: Element | null | undefined, name: string, value: string): void {
  if (!el) return;
  let cache = liveAttrCache.get(el);
  if (!cache) {
    cache = {};
    liveAttrCache.set(el, cache);
  }
  if (cache[name] === value) return;
  cache[name] = value;
  el.setAttribute(name, value);
}

function setLiveStyle(
  el: HTMLElement | SVGElement | null | undefined,
  prop: string,
  value: string,
): void {
  if (!el) return;
  let cache = liveAttrCache.get(el);
  if (!cache) {
    cache = {};
    liveAttrCache.set(el, cache);
  }
  const key = `style:${prop}`;
  if (cache[key] === value) return;
  cache[key] = value;
  el.style.setProperty(prop, value);
}

function getHostNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function resolveScaleFontSpec(
  telemetryFont: string,
  sectionEl: HTMLElement | null,
): { family: string; weight: string } {
  if (telemetryFont.startsWith('custom-')) {
    return { family: TT_FORS_CSS_FAMILY, weight: '700' };
  }
  if (typeof window !== 'undefined' && sectionEl) {
    const computed = window.getComputedStyle(sectionEl);
    const cssFamily = computed.getPropertyValue('--font-telemetry').trim();
    const cssWeight = computed.getPropertyValue('--telemetry-weight').trim();
    if (cssFamily) {
      return { family: cssFamily, weight: cssWeight || '700' };
    }
  }
  const preset = TELEMETRY_FONT_OPTIONS.find((f) => f.id === telemetryFont);
  return {
    family: preset?.cssFamily ?? "'Helios', 'HeliosC', 'Helvetica Neue', 'Arimo', sans-serif",
    weight: telemetryFont === 'tt-commons' ? '600' : '700',
  };
}

function StandbyDualThermalArc({
  uid,
  kind,
  reveal,
  isDark,
  readoutFontStyle,
}: {
  uid: string;
  kind: 'coolant' | 'atf';
  reveal: number;
  isDark: boolean;
  readoutFontStyle?: CSSProperties;
}) {
  const isCoolant = kind === 'coolant';
  const startDeg = isCoolant ? 110 : 70;
  const endDeg = isCoolant ? 174 : 6;
  const dir = endDeg > startDeg ? 1 : -1;
  const housingStartDeg = startDeg - dir * 1.4;
  const housingEndDeg = endDeg + dir * 1.4;
  const coldMarkPos = polarToCartesian(240, 240, 219, startDeg - dir * 5.6);
  const hotMarkPos = polarToCartesian(240, 240, 219, endDeg + dir * 5.6);
  const mutedStroke = isDark ? '#64748b' : '#64748b';
  const frameId = `${uid}-th-standby-${kind}-frame`;

  return (
    <g
      data-testid={`dual-thermal-${kind}`}
      data-thermal-level="nodata"
      opacity={0.18 + reveal * 0.82}
    >
      <defs>
        <linearGradient
          id={frameId}
          x1={isCoolant ? '10%' : '90%'}
          y1="20%"
          x2={isCoolant ? '75%' : '25%'}
          y2="95%"
        >
          <stop offset="0%" stopColor={isDark ? '#6f8096' : '#64748b'} />
          <stop offset="45%" stopColor={isDark ? '#273140' : '#94a3b8'} />
          <stop offset="100%" stopColor={isDark ? '#54647a' : '#475569'} />
        </linearGradient>
      </defs>

      <g aria-hidden="true">
        <path
          d={describeSvgArc(240, 240, 219.8, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={isDark ? 'rgba(0, 0, 0, 0.78)' : 'rgba(15, 23, 42, 0.16)'}
          strokeWidth="19"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, 219, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={`url(#${frameId})`}
          strokeWidth="16.4"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, 219, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={isDark ? '#05080f' : '#cbd5e1'}
          strokeWidth="13.4"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, 219, startDeg, endDeg)}
          fill="none"
          stroke={isDark ? '#141c2a' : '#dfe7f0'}
          strokeWidth="7.4"
          strokeLinecap="butt"
          strokeDasharray="6 3"
        />

        {/* Subtle OEM Cold (C) & Hot (H) end-cap marks */}
        <text
          data-testid={`dual-thermal-${kind}-mark-c`}
          x={coldMarkPos.x}
          y={coldMarkPos.y + 3.5}
          className="font-ui"
          fontSize="10.5"
          fontWeight="700"
          textAnchor="middle"
          fill={isDark ? '#788da8' : '#64748b'}
          opacity={0.64}
        >
          C
        </text>
        <text
          data-testid={`dual-thermal-${kind}-mark-h`}
          x={hotMarkPos.x}
          y={hotMarkPos.y + 3.5}
          className="font-ui"
          fontSize="10.5"
          fontWeight="700"
          textAnchor="middle"
          fill={isDark ? '#b85d70' : '#be123c'}
          opacity={0.56}
        >
          H
        </text>
      </g>

      {isCoolant ? (
        <g transform="translate(58, 449)" data-testid="dual-thermal-coolant-readout">
          <g
            aria-hidden="true"
            stroke={mutedStroke}
            fill="none"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.7}
          >
            <path d="M 9 2.2 V 11.4" />
            <path d="M 9 4.5 H 12.2" strokeWidth="1.25" />
            <path d="M 9 7.2 H 12.2" strokeWidth="1.25" />
            <path d="M 9 9.8 H 11.5" strokeWidth="1.25" />
            <circle cx="9" cy="12.6" r="2.0" fill={mutedStroke} stroke="none" />
            <path d="M 1.8 14.5 Q 4 13.1 6.2 14.5 M 11.8 14.5 Q 14 13.1 16.2 14.5" strokeWidth="1.35" />
            <path d="M 2.5 17.6 Q 5.7 16.2 9 17.6 Q 12.3 19 15.5 17.6" strokeWidth="1.35" />
          </g>
          <text x="23" y="15.5" className="font-ui" textAnchor="start">
            <tspan fontSize="12" fontWeight="600" letterSpacing="0.08em" fill={mutedStroke}>
              ОЖ
            </tspan>
            <tspan
              dx="6"
              className="font-telemetry tabular-nums"
              fontSize="22.5"
              fill="var(--text-muted)"
              style={readoutFontStyle}
            >
              —
            </tspan>
          </text>
        </g>
      ) : (
        <g transform="translate(346, 449)" data-testid="dual-thermal-atf-readout">
          <g
            aria-hidden="true"
            stroke={mutedStroke}
            fill="none"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.7}
          >
            <circle cx="9" cy="10" r="6.2" />
            <path d="M 9 1.6 V 3.4 M 9 16.6 V 18.4 M 0.6 10 H 2.4 M 15.6 10 H 17.4" strokeWidth="1.65" />
            <path d="M 3.1 4.1 L 4.4 5.4 M 13.6 14.6 L 14.9 15.9 M 14.9 4.1 L 13.6 5.4 M 4.4 14.6 L 3.1 15.9" strokeWidth="1.5" />
            <path d="M 9 6.2 V 11.4" strokeWidth="1.45" />
            <circle cx="9" cy="12.2" r="1.6" fill={mutedStroke} stroke="none" />
          </g>
          <text x="23" y="15.5" className="font-ui" textAnchor="start">
            <tspan fontSize="12" fontWeight="600" letterSpacing="0.08em" fill={mutedStroke}>
              АКПП
            </tspan>
            <tspan
              dx="6"
              className="font-telemetry tabular-nums"
              fontSize="22.5"
              fill="var(--text-muted)"
              style={readoutFontStyle}
            >
              —
            </tspan>
          </text>
        </g>
      )}
    </g>
  );
}

const ATF_ARC_RADIUS = 219;
const ATF_CHANNEL_INNER_R = 211;
const ATF_CHANNEL_OUTER_R = 227;
const ATF_BEZEL_REFLECT_R = 203.2;
const ATF_ARC_START = 70;
const ATF_ARC_END = 6;

/**
 * Adaptive OEM ATF outer thermal sub-gauge:
 * - Unified 0–120 °C nominal range, automatically expanding to 0–150 °C when overheating (> 110 °C)
 *   so 3-digit overheat temperatures never peg at the top of the arc.
 * - Readout lockup shifted inward (x=322) so 3-digit values (e.g. 135 °C) never clip right edge.
 */
function AdaptiveAtfThermalArc({
  uid,
  smoothedTempC,
  displayTempC,
  warnC,
  reveal,
  isDark,
  glowEnabled,
  readoutFontStyle,
}: {
  uid: string;
  smoothedTempC: number;
  displayTempC: number;
  warnC: number;
  reveal: number;
  isDark: boolean;
  glowEnabled: boolean;
  readoutFontStyle?: CSSProperties;
}) {
  const id = (name: string) => `${uid}-th-atf-${name}`;
  const peakAtfC = Math.max(smoothedTempC, displayTempC);

  const thermal = useMemo(
    () => computeThermalVisual('atf', smoothedTempC, warnC, isDark),
    [smoothedTempC, warnC, isDark],
  );

  const scaleSpec = useMemo(
    () => getThermalScaleSpec('atf', warnC, undefined, peakAtfC),
    [warnC, peakAtfC],
  );

  const effectiveTempC =
    reveal >= 0.999
      ? smoothedTempC
      : scaleSpec.minC + (smoothedTempC - scaleSpec.minC) * reveal;

  const layout = useMemo(() => {
    const minC = scaleSpec.minC;
    const maxC = scaleSpec.maxC;
    const midMarkC = maxC === 150 ? 100 : 80;
    const majorMarksC: [number, number, number] = [minC, midMarkC, maxC];
    const ratio = clamp01((effectiveTempC - minC) / (maxC - minC));
    const totalSweep = ATF_ARC_END - ATF_ARC_START; // -64
    const dir = -1;
    const absSweep = Math.abs(totalSweep);
    const tipAngleDeg = Number((ATF_ARC_START + totalSweep * ratio).toFixed(2));
    const segmentCount = 20;
    const gapDeg = 0.85;
    const slotDeg = absSweep / segmentCount;
    const halfGap = gapDeg / 2;

    const segments = Array.from({ length: segmentCount }, (_, i) => {
      const segStartRatio = i / segmentCount;
      const segEndRatio = (i + 1) / segmentCount;
      const segMidRatio = (segStartRatio + segEndRatio) / 2;
      const segEndTemp = minC + segEndRatio * (maxC - minC);
      const isRedZone = segEndTemp >= scaleSpec.critStartC || i >= segmentCount - 2;
      const rawA = ATF_ARC_START + dir * (i * slotDeg + halfGap);
      const rawB = ATF_ARC_START + dir * ((i + 1) * slotDeg - halfGap);

      let fill = 0;
      if (ratio >= segEndRatio) {
        fill = 1;
      } else if (ratio > segStartRatio) {
        fill = clamp01((ratio - segStartRatio) / (segEndRatio - segStartRatio));
      }

      const distFromTip = Math.max(0, ratio - segMidRatio);
      const headFade =
        fill <= 0
          ? 0
          : Number(
              Math.max(0.34, 1 - (distFromTip / Math.max(0.18, ratio)) * 0.62).toFixed(3),
            );

      return {
        index: i,
        startDeg: Number(rawA.toFixed(2)),
        endDeg: Number(rawB.toFixed(2)),
        fill: Number(fill.toFixed(3)),
        isRedZone,
        headFade,
      };
    });

    const stepC = maxC === 150 ? 15 : 10;
    const tickValues: number[] = [];
    for (let t = minC; t <= maxC; t += stepC) {
      tickValues.push(t);
    }
    if (!tickValues.includes(midMarkC)) {
      tickValues.push(midMarkC);
    }
    if (!tickValues.includes(maxC)) {
      tickValues.push(maxC);
    }
    tickValues.sort((a, b) => a - b);

    const ticks = tickValues.map((t) => {
      const r = clamp01((t - minC) / (maxC - minC));
      const deg = Number((ATF_ARC_START + totalSweep * r).toFixed(2));
      const isMajor = majorMarksC.includes(t);
      return {
        tempC: t,
        deg,
        isMajor,
        isRedZone: t >= scaleSpec.critStartC,
        label: isMajor ? String(t) : undefined,
      };
    });

    return { majorMarksC, ratio, tipAngleDeg, segments, ticks };
  }, [effectiveTempC, scaleSpec]);

  const housingStartDeg = ATF_ARC_START + 1.4;
  const housingEndDeg = ATF_ARC_END - 1.4;
  const tipInner = polarToCartesian(240, 240, ATF_ARC_RADIUS - 4.8, layout.tipAngleDeg);
  const tipOuter = polarToCartesian(240, 240, ATF_ARC_RADIUS + 4.8, layout.tipAngleDeg);
  const tipCenter = polarToCartesian(240, 240, ATF_ARC_RADIUS, layout.tipAngleDeg);
  const coldMarkPos = polarToCartesian(240, 240, ATF_ARC_RADIUS, ATF_ARC_START + 5.6);
  const hotMarkPos = polarToCartesian(240, 240, ATF_ARC_RADIUS, ATF_ARC_END - 5.6);
  const minLabelPos = polarToCartesian(240, 240, ATF_ARC_RADIUS, ATF_ARC_START + 10.6);
  const maxLabelPos = polarToCartesian(240, 240, ATF_ARC_RADIUS, ATF_ARC_END - 10.6);
  const readoutTextColor = thermal.isCritical ? thermal.rubyColor : 'var(--text-primary)';

  return (
    <g
      data-testid="dual-thermal-atf"
      data-thermal-level={thermal.level}
      data-atf-scale-max={scaleSpec.maxC}
      opacity={0.18 + reveal * 0.82}
    >
      <defs>
        <linearGradient id={id('frame')} x1="90%" y1="20%" x2="25%" y2="95%">
          <stop offset="0%" stopColor={isDark ? '#6f8096' : '#64748b'} />
          <stop offset="45%" stopColor={isDark ? '#273140' : '#94a3b8'} />
          <stop offset="100%" stopColor={isDark ? '#54647a' : '#475569'} />
        </linearGradient>
        <linearGradient id={id('glass')} x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#e2eeff" stopOpacity={isDark ? 0.16 : 0.62} />
          <stop offset="55%" stopColor="#ffffff" stopOpacity={isDark ? 0.04 : 0.16} />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {glowEnabled && layout.ratio > 0.02 && (
        <g aria-hidden="true">
          <path
            d={describeSvgArc(240, 240, ATF_BEZEL_REFLECT_R, ATF_ARC_START, layout.tipAngleDeg)}
            fill="none"
            stroke={thermal.color}
            strokeWidth="3.6"
            strokeLinecap="round"
            opacity={isDark ? 0.24 + thermal.overheatIntensity * 0.22 : 0.12}
          />
          <path
            d={describeSvgArc(
              240,
              240,
              ATF_BEZEL_REFLECT_R - 1.4,
              ATF_ARC_START + (layout.tipAngleDeg - ATF_ARC_START) * 0.45,
              layout.tipAngleDeg,
            )}
            fill="none"
            stroke={thermal.coreColor}
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity={isDark ? 0.44 : 0.18}
          />
        </g>
      )}

      <g aria-hidden="true">
        <path
          d={describeSvgArc(240, 240, ATF_ARC_RADIUS + 0.8, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={isDark ? 'rgba(0, 0, 0, 0.78)' : 'rgba(15, 23, 42, 0.16)'}
          strokeWidth="19"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, ATF_ARC_RADIUS, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={`url(#${id('frame')})`}
          strokeWidth="16.4"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, ATF_ARC_RADIUS, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={isDark ? '#05080f' : '#cbd5e1'}
          strokeWidth="13.4"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, ATF_CHANNEL_INNER_R + 0.5, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={isDark ? 'rgba(0, 0, 0, 0.82)' : 'rgba(15, 23, 42, 0.2)'}
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d={describeSvgArc(240, 240, ATF_CHANNEL_OUTER_R + 0.5, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={isDark ? 'rgba(203, 219, 240, 0.14)' : 'rgba(255, 255, 255, 0.62)'}
          strokeWidth="0.9"
          strokeLinecap="round"
        />
      </g>

      <g aria-hidden="true">
        {glowEnabled && isDark && layout.ratio > 0.01 && (
          <path
            d={describeSvgArc(240, 240, ATF_ARC_RADIUS, ATF_ARC_START, layout.tipAngleDeg)}
            fill="none"
            stroke={thermal.color}
            strokeWidth="12.5"
            strokeLinecap="round"
            opacity={thermal.isCritical ? 0.34 : 0.2}
            className={thermal.isCritical ? 'dual-thermal-crit-pulse' : undefined}
          />
        )}

        {layout.segments.map((seg) => {
          const segPath = describeSvgArc(240, 240, ATF_ARC_RADIUS, seg.startDeg, seg.endDeg);
          const isLit = seg.fill > 0.02;
          const inactiveFill = seg.isRedZone
            ? isDark
              ? `rgba(175, 24, 56, ${(0.28 + thermal.overheatIntensity * 0.52).toFixed(2)})`
              : `rgba(190, 18, 60, ${(0.18 + thermal.overheatIntensity * 0.35).toFixed(2)})`
            : isDark
              ? '#141c2a'
              : '#dfe7f0';
          const activeColor = seg.isRedZone ? thermal.rubyColor : thermal.color;
          const activeOpacity = Math.min(
            1,
            (0.34 + seg.headFade * 0.66) * Math.min(1, seg.fill * 1.15),
          );

          return (
            <g key={seg.index}>
              <path
                d={segPath}
                fill="none"
                stroke={inactiveFill}
                strokeWidth="7.4"
                strokeLinecap="butt"
                className={
                  seg.isRedZone && thermal.isCritical ? 'dual-thermal-icon-pulse' : undefined
                }
              />
              {!isLit && (
                <path
                  d={describeSvgArc(240, 240, ATF_ARC_RADIUS - 2.3, seg.startDeg, seg.endDeg)}
                  fill="none"
                  stroke={isDark ? 'rgba(226, 238, 255, 0.055)' : 'rgba(255, 255, 255, 0.45)'}
                  strokeWidth="0.9"
                  strokeLinecap="butt"
                />
              )}
              {isLit && (
                <>
                  {glowEnabled && isDark && (
                    <path
                      d={segPath}
                      fill="none"
                      stroke={activeColor}
                      strokeWidth="10.2"
                      strokeLinecap="butt"
                      opacity={activeOpacity * 0.28}
                    />
                  )}
                  <path
                    d={segPath}
                    fill="none"
                    stroke={activeColor}
                    strokeWidth="7.4"
                    strokeLinecap="butt"
                    opacity={activeOpacity}
                  />
                  <path
                    d={describeSvgArc(240, 240, ATF_ARC_RADIUS - 1.4, seg.startDeg, seg.endDeg)}
                    fill="none"
                    stroke={thermal.coreColor}
                    strokeWidth="1.6"
                    strokeLinecap="butt"
                    opacity={activeOpacity * (isDark ? 0.58 : 0.4)}
                  />
                </>
              )}
              {seg.isRedZone && thermal.overheatIntensity > 0.35 && (
                <path
                  d={segPath}
                  fill="none"
                  stroke={thermal.rubyColor}
                  strokeWidth={isLit ? 9.6 : 7.8}
                  strokeLinecap="butt"
                  opacity={thermal.overheatIntensity * (thermal.isCritical ? 0.78 : 0.42)}
                  className={thermal.isCritical ? 'dual-thermal-icon-pulse' : undefined}
                />
              )}
            </g>
          );
        })}

        {layout.ratio > 0.005 && (
          <g>
            {glowEnabled && (
              <circle
                cx={tipCenter.x}
                cy={tipCenter.y}
                r="8.2"
                fill={thermal.isCritical ? thermal.rubyColor : thermal.color}
                opacity={isDark ? 0.42 : 0.22}
              />
            )}
            <line
              x1={tipInner.x}
              y1={tipInner.y}
              x2={tipOuter.x}
              y2={tipOuter.y}
              stroke={thermal.isCritical ? thermal.rubyColor : thermal.color}
              strokeWidth="4.4"
              strokeLinecap="round"
              opacity={0.95}
            />
            <line
              x1={tipInner.x}
              y1={tipInner.y}
              x2={tipOuter.x}
              y2={tipOuter.y}
              stroke="#ffffff"
              strokeWidth="2"
              strokeLinecap="round"
              opacity={isDark ? 0.96 : 0.88}
            />
          </g>
        )}

        <path
          d={describeSvgArc(240, 240, ATF_ARC_RADIUS - 4.6, housingStartDeg, housingEndDeg)}
          fill="none"
          stroke={`url(#${id('glass')})`}
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </g>

      <g aria-hidden="true">
        {layout.ticks.map((tick) => {
          const proximity = computeScaleProximity(tick.deg, layout.tipAngleDeg, 10);
          const p1 = polarToCartesian(240, 240, ATF_CHANNEL_OUTER_R + 2.2, tick.deg);
          const p2 = polarToCartesian(
            240,
            240,
            ATF_CHANNEL_OUTER_R + (tick.isMajor ? 6.8 : 4.2),
            tick.deg,
          );
          const stroke = tick.isRedZone
            ? thermal.rubyColor
            : proximity > 0.28
              ? thermal.color
              : isDark
                ? '#5f6f86'
                : '#64748b';
          const opacity = tick.isRedZone
            ? 0.65 + thermal.overheatIntensity * 0.35
            : Math.min(1, (tick.isMajor ? 0.72 : 0.38) + proximity * 0.55);

          return (
            <g key={tick.tempC}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={stroke}
                strokeWidth={tick.isMajor ? 1.55 : 0.95}
                strokeLinecap="round"
                opacity={opacity}
              />
              {tick.label && tick.tempC === layout.majorMarksC[1] && (() => {
                const lp = polarToCartesian(240, 240, ATF_CHANNEL_OUTER_R + 13.5, tick.deg);
                return (
                  <text
                    x={lp.x}
                    y={lp.y + 3.2}
                    className="font-telemetry tabular-nums"
                    fontSize="10"
                    textAnchor="start"
                    fill={
                      proximity > 0.35
                        ? isDark
                          ? '#e6edf5'
                          : thermal.color
                        : isDark
                          ? '#64748b'
                          : '#475569'
                    }
                    opacity={0.74 + proximity * 0.26}
                  >
                    {tick.label}
                  </text>
                );
              })()}
            </g>
          );
        })}

        {/* Subtle OEM Cold (C) & Hot (H) end-cap marks */}
        <text
          data-testid="dual-thermal-atf-mark-c"
          x={coldMarkPos.x}
          y={coldMarkPos.y + 3.5}
          className="font-ui"
          fontSize="10.5"
          fontWeight="700"
          textAnchor="middle"
          fill={isDark ? '#788da8' : '#64748b'}
          opacity={0.72}
        >
          C
        </text>
        <text
          data-testid="dual-thermal-atf-mark-h"
          x={hotMarkPos.x}
          y={hotMarkPos.y + 3.5}
          className="font-ui"
          fontSize="10.5"
          fontWeight="700"
          textAnchor="middle"
          fill={thermal.rubyColor}
          opacity={0.62 + thermal.overheatIntensity * 0.3}
        >
          H
        </text>

        <text
          x={minLabelPos.x}
          y={minLabelPos.y + 3.5}
          className="font-telemetry tabular-nums"
          fontSize="9.5"
          textAnchor="middle"
          fill={isDark ? '#64748b' : '#475569'}
          opacity={0.62}
        >
          {layout.majorMarksC[0]}
        </text>
        <text
          x={maxLabelPos.x}
          y={maxLabelPos.y + 3.5}
          className="font-telemetry tabular-nums"
          fontSize="9.5"
          textAnchor="middle"
          fill={thermal.rubyColor}
          opacity={0.62 + thermal.overheatIntensity * 0.28}
        >
          {layout.majorMarksC[2]}
        </text>
      </g>

      {/* Positioned symmetrically ~13-14px from right arc rim while keeping 3-digit values (e.g. 135 °C) unclipped */}
      <g transform="translate(346, 449)" data-testid="dual-thermal-atf-readout">
        {glowEnabled && isDark && (
          <circle
            cx="9"
            cy="10"
            r="11.5"
            fill={rgbToCss(thermal.rgb, thermal.isCritical ? 0.36 : 0.14)}
            className={thermal.isCritical ? 'dual-thermal-crit-pulse' : undefined}
            aria-hidden="true"
          />
        )}
        <g
          aria-hidden="true"
          stroke={thermal.color}
          fill="none"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={thermal.isCritical ? 'dual-thermal-icon-pulse' : undefined}
        >
          <circle cx="9" cy="10" r="6.2" />
          <path d="M 9 1.6 V 3.4 M 9 16.6 V 18.4 M 0.6 10 H 2.4 M 15.6 10 H 17.4" strokeWidth="1.65" />
          <path d="M 3.1 4.1 L 4.4 5.4 M 13.6 14.6 L 14.9 15.9 M 14.9 4.1 L 13.6 5.4 M 4.4 14.6 L 3.1 15.9" strokeWidth="1.5" />
          <path d="M 9 6.2 V 11.4" strokeWidth="1.45" />
          <circle cx="9" cy="12.2" r="1.6" fill={thermal.color} stroke="none" />
        </g>

        <text x="23" y="15.5" className="font-ui" textAnchor="start">
          <tspan
            fontSize="12"
            fontWeight="600"
            letterSpacing="0.08em"
            fill={thermal.color}
            opacity={0.9}
          >
            АКПП
          </tspan>
          <tspan
            dx="6"
            className="font-telemetry tabular-nums"
            fontSize="22.5"
            fill={readoutTextColor}
            style={readoutFontStyle}
          >
            {displayTempC}
          </tspan>
          <tspan
            dx="2.5"
            className="font-ui"
            fontSize="12.5"
            fontWeight="600"
            fill={thermal.isCritical ? thermal.rubyColor : 'var(--text-secondary)'}
            opacity={0.78}
          >
            °C
          </tspan>
        </text>
      </g>
    </g>
  );
}

interface ThermalSlotHandle {
  setTarget: (targetC: number, displayC: number) => void;
  setReveal: (reveal: number) => void;
}

interface ThermalArcSlotProps {
  uid: string;
  kind: 'coolant' | 'atf';
  enabled: boolean;
  initialTempC: number;
  initialDisplayTempC: number;
  initialReveal: number;
  warnC: number;
  isDark: boolean;
  glowEnabled: boolean;
  readoutFontStyle: CSSProperties | undefined;
  handleRef: { current: ThermalSlotHandle | null };
}

const ThermalArcSlot = memo(
  function ThermalArcSlot({
    uid,
    kind,
    enabled,
    initialTempC,
    initialDisplayTempC,
    initialReveal,
    warnC,
    isDark,
    glowEnabled,
    readoutFontStyle,
    handleRef,
  }: ThermalArcSlotProps) {
    const springRef = useRef<SpringState>(createSpringState(initialTempC));
    const targetRef = useRef(initialTempC);
    const revealRef = useRef(initialReveal);
    const rafRef = useRef<number | null>(null);
    const lastFrameRef = useRef<number | null>(null);
    const mountedRef = useRef(true);
    const pubRef = useRef({
      smoothedTempC: initialTempC,
      displayTempC: initialDisplayTempC,
      reveal: initialReveal,
      at: -1_000_000,
      revealAt: -1_000_000,
    });
    const [vis, setVis] = useState({
      smoothedTempC: initialTempC,
      displayTempC: initialDisplayTempC,
      reveal: initialReveal,
    });

    const publish = (next: {
      smoothedTempC?: number;
      displayTempC?: number;
      reveal?: number;
    }) => {
      const prev = pubRef.current;
      const smoothedTempC = next.smoothedTempC ?? prev.smoothedTempC;
      const displayTempC = next.displayTempC ?? prev.displayTempC;
      const reveal = next.reveal ?? prev.reveal;
      if (
        smoothedTempC === prev.smoothedTempC &&
        displayTempC === prev.displayTempC &&
        reveal === prev.reveal
      ) {
        return;
      }
      prev.smoothedTempC = smoothedTempC;
      prev.displayTempC = displayTempC;
      prev.reveal = reveal;
      setVis({ smoothedTempC, displayTempC, reveal });
    };

    const handle = useMemo<ThermalSlotHandle>(() => {
      const tick = (now: number) => {
        if (!mountedRef.current) return;
        const dtSec =
          lastFrameRef.current === null ? 1 / 60 : (now - lastFrameRef.current) / 1000;
        lastFrameRef.current = now;
        const res = stepSpring(springRef.current, targetRef.current, dtSec, THERMAL_SPRING_CONFIG);
        springRef.current = res.next;
        const smoothed = res.next.value;
        const pub = pubRef.current;
        if (
          (Math.abs(smoothed - pub.smoothedTempC) >= 0.2 && now - pub.at >= 220) ||
          (res.settled && Math.abs(smoothed - pub.smoothedTempC) > 0.001)
        ) {
          pub.at = now;
          publish({ smoothedTempC: smoothed });
        }
        if (!res.settled) {
          rafRef.current = window.requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
          lastFrameRef.current = null;
        }
      };

      const ensureLoop = () => {
        if (!mountedRef.current) return;
        if (rafRef.current === null) {
          lastFrameRef.current = null;
          rafRef.current = window.requestAnimationFrame(tick);
        }
      };

      return {
        setTarget(targetC: number, displayC: number) {
          if (!Number.isFinite(targetC)) return;
          targetRef.current = targetC;
          if (Number.isFinite(displayC) && displayC !== pubRef.current.displayTempC) {
            publish({ displayTempC: displayC });
          }
          ensureLoop();
        },
        setReveal(reveal: number) {
          if (!Number.isFinite(reveal) || reveal === revealRef.current) return;
          revealRef.current = reveal;
          const now = getHostNow();
          const pub = pubRef.current;
          if (reveal === 0 || reveal === 1 || now - pub.revealAt >= 64) {
            pub.revealAt = now;
            publish({ reveal });
          }
        },
      };
    }, []);

    useLayoutEffect(() => {
      handleRef.current = handle;
      return () => {
        if (handleRef.current === handle) {
          handleRef.current = null;
        }
      };
    }, [handle, handleRef]);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }, []);

    if (kind === 'coolant') {
      return enabled ? (
        <DualThermalArc
          uid={uid}
          kind="coolant"
          smoothedTempC={vis.smoothedTempC}
          displayTempC={vis.displayTempC}
          warnC={warnC}
          reveal={vis.reveal}
          isDark={isDark}
          glowEnabled={glowEnabled}
          readoutFontStyle={readoutFontStyle}
        />
      ) : (
        <StandbyDualThermalArc
          uid={uid}
          kind="coolant"
          reveal={vis.reveal}
          isDark={isDark}
          readoutFontStyle={readoutFontStyle}
        />
      );
    }

    return enabled ? (
      <AdaptiveAtfThermalArc
        uid={uid}
        smoothedTempC={vis.smoothedTempC}
        displayTempC={vis.displayTempC}
        warnC={warnC}
        reveal={vis.reveal}
        isDark={isDark}
        glowEnabled={glowEnabled}
        readoutFontStyle={readoutFontStyle}
      />
    ) : (
      <StandbyDualThermalArc
        uid={uid}
        kind="atf"
        reveal={vis.reveal}
        isDark={isDark}
        readoutFontStyle={readoutFontStyle}
      />
    );
  },
  (prev, next) =>
    prev.uid === next.uid &&
    prev.kind === next.kind &&
    prev.enabled === next.enabled &&
    prev.warnC === next.warnC &&
    prev.isDark === next.isDark &&
    prev.glowEnabled === next.glowEnabled &&
    prev.readoutFontStyle === next.readoutFontStyle &&
    prev.handleRef === next.handleRef,
);

interface GearSlotHandle {
  setGear: (hasSelectorData: boolean, selector: GearSelector, primary: string) => void;
}

interface GearReadoutSlotProps {
  initialHasSelectorData: boolean;
  initialSelector: GearSelector;
  initialPrimary: string;
  isDark: boolean;
  handleRef: { current: GearSlotHandle | null };
}

/**
 * Isolated gear readout + shift micro-animation slot so 1->2->3->4->5->6 gear shifts
 * never re-render the dual-dial instrument cluster.
 */
const GearReadoutSlot = memo(function GearReadoutSlot({
  initialHasSelectorData,
  initialSelector,
  initialPrimary,
  isDark,
  handleRef,
}: GearReadoutSlotProps) {
  const [state, setState] = useState({
    hasSelectorData: initialHasSelectorData,
    selector: initialSelector,
    primary: initialPrimary,
    shiftSeq: 0,
  });

  useLayoutEffect(() => {
    const handle: GearSlotHandle = {
      setGear(hasSelectorData, selector, primary) {
        setState((prev) => {
          if (
            prev.hasSelectorData === hasSelectorData &&
            prev.selector === selector &&
            prev.primary === primary
          ) {
            return prev;
          }
          const changed = hasSelectorData && `${selector}-${primary}` !== `${prev.selector}-${prev.primary}`;
          return {
            hasSelectorData,
            selector,
            primary,
            shiftSeq: changed ? prev.shiftSeq + 1 : prev.shiftSeq,
          };
        });
      },
    };
    handleRef.current = handle;
    return () => {
      if (handleRef.current === handle) {
        handleRef.current = null;
      }
    };
  }, [handleRef]);

  const tone = getGearModeTone(state.selector);

  return (
    <>
      {state.hasSelectorData && state.shiftSeq > 0 && (
        <div
          key={`flare-${state.shiftSeq}`}
          aria-hidden="true"
          className="dual-gear-flare pointer-events-none absolute top-1/2 left-1/2 h-16 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background:
              'radial-gradient(ellipse at center, var(--dial-flare-color) 0%, transparent 72%)',
          }}
        />
      )}

      <span
        key={`gear-${state.hasSelectorData ? state.shiftSeq : 'nodata'}`}
        data-testid="dual-dials-gear"
        className={`font-telemetry tabular-nums relative text-[clamp(3rem,4.8vw,4.35rem)] leading-none tracking-tight [@media(max-height:640px)]:text-[2.55rem] ${
          state.hasSelectorData && state.shiftSeq > 0 ? 'dual-gear-pop' : ''
        }`}
        style={{
          color: !state.hasSelectorData
            ? 'var(--text-muted)'
            : state.selector === 'R'
              ? tone.colorVar
              : 'var(--dial-gear-color)',
          textShadow: !state.hasSelectorData
            ? undefined
            : isDark
              ? '0 4px 12px rgba(0, 0, 0, 0.72), 0 0 24px var(--dial-gear-glow)'
              : '0 2px 6px rgba(15, 23, 42, 0.18), 0 1px 0 rgba(255, 255, 255, 0.9)',
        }}
      >
        {state.hasSelectorData ? state.primary : '—'}
      </span>
    </>
  );
});

interface DashDualDialsSync {
  sync: ((props: DashDualDialsProps) => void) | null;
}

interface DashDualDialsViewProps extends DashDualDialsProps {
  api: DashDualDialsSync;
}

function telemetryUiStructureKey(telemetry: TelemetryData): string {
  const availability = telemetry.availableFields;
  const coolant =
    Number.isFinite(telemetry.coolantTempC) &&
    (availability ? Boolean(availability.coolantTempC) : true);
  const atf =
    Number.isFinite(telemetry.atfTempC) &&
    (availability ? Boolean(availability.atfTempC) : true);
  const selector = availability ? Boolean(availability.selector) : true;
  const load =
    Number.isFinite(telemetry.engineLoadPct) &&
    (availability ? Boolean(availability.engineLoadPct) : true);
  const voltage = Number.isFinite(telemetry.ecuVoltage) && telemetry.ecuVoltage > 0;
  return [
    telemetry.selector,
    coolant ? 'c1' : 'c0',
    atf ? 'a1' : 'a0',
    selector ? 's1' : 's0',
    load ? 'l1' : 'l0',
    voltage ? 'v1' : 'v0',
  ].join('|');
}

function areViewPropsEqual(prev: DashDualDialsViewProps, next: DashDualDialsViewProps): boolean {
  if (prev.resolvedTheme !== next.resolvedTheme) return false;
  if (prev.ceremonyReady !== next.ceremonyReady) return false;
  if ((prev.cameraLevel ?? 'none') !== (next.cameraLevel ?? 'none')) return false;
  // cameraExcessKmh updates at up to 5 Hz; wrapper api.sync pushes it into renderStateRef without re-rendering the dial tree.
  if (prev.liveTelemetryStore !== next.liveTelemetryStore) return false;
  if (prev.engineHours.limitHours !== next.engineHours.limitHours) return false;
  const prevSettings = prev.settings;
  const nextSettings = next.settings;
  if (
    prevSettings.accentTheme !== nextSettings.accentTheme ||
    prevSettings.rpmGlow !== nextSettings.rpmGlow ||
    prevSettings.telemetryFont !== nextSettings.telemetryFont ||
    prevSettings.coolantWarnC !== nextSettings.coolantWarnC ||
    prevSettings.atfWarnC !== nextSettings.atfWarnC ||
    prevSettings.lowVoltageWarnV !== nextSettings.lowVoltageWarnV
  ) {
    return false;
  }
  return telemetryUiStructureKey(prev.telemetry) === telemetryUiStructureKey(next.telemetry);
}

export function DashDualDials(props: DashDualDialsProps) {
  const apiRef = useRef<DashDualDialsSync>({ sync: null });

  useLayoutEffect(() => {
    apiRef.current.sync?.(props);
  });

  return <DashDualDialsView {...props} api={apiRef.current} />;
}

const DashDualDialsView = memo(function DashDualDialsView({
  telemetry,
  liveTelemetryStore,
  engineHours,
  settings,
  resolvedTheme,
  ceremonyReady = true,
  cameraLevel = 'none',
  cameraExcessKmh = 0,
  api,
}: DashDualDialsViewProps) {
  const cameraOverspeed = cameraLevel === 'overspeed';
  const uid = useId().replace(/:/g, '');
  const isDark = resolvedTheme === 'dark';
  const isEcuLive = useContext(EcuLiveDataContext) ?? true;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;
  const ecuLiveRef = useRef(isEcuLive);
  ecuLiveRef.current = isEcuLive;
  const accStandbyRef = useRef(isAccStandby);
  accStandbyRef.current = isAccStandby;
  const availability = telemetry.availableFields;
  const hasCoolantData =
    isEcuLive &&
    Number.isFinite(telemetry.coolantTempC) &&
    (availability ? Boolean(availability.coolantTempC) : true);
  const hasAtfData =
    isEcuLive &&
    Number.isFinite(telemetry.atfTempC) &&
    (availability ? Boolean(availability.atfTempC) : true);
  const hasSelectorData =
    isEcuLive && (availability ? Boolean(availability.selector) : true);
  const hasLoadData =
    isEcuLive &&
    Number.isFinite(telemetry.engineLoadPct) &&
    (availability ? Boolean(availability.engineLoadPct) : true);
  const hasVoltageData =
    isEcuLive &&
    Number.isFinite(telemetry.ecuVoltage) &&
    telemetry.ecuVoltage > 0;

  const metrics = useMemo(
    () => computeFullscreenMetrics(telemetry, engineHours, settings),
    [telemetry, engineHours, settings],
  );
  const gearTone = getGearModeTone(telemetry.selector);

  const skipCeremonyRef = useRef<boolean>(shouldSkipWelcomeCeremony());
  const ceremonyReadyRef = useRef<boolean>(ceremonyReady);
  ceremonyReadyRef.current = ceremonyReady;

  // Spring states for silky 60 FPS mechanical-servo inertia (engineHoursPct excluded to avoid 1 Hz rAF wakeups)
  const springsRef = useRef<{
    speed: SpringState;
    rpm: SpringState;
    load: SpringState;
  }>({
    speed: createSpringState(metrics.speedRatio),
    rpm: createSpringState(metrics.rpmRatio),
    load: createSpringState(metrics.loadPct),
  });

  const targetsRef = useRef({
    speedRatio: metrics.speedRatio,
    rpmRatio: metrics.rpmRatio,
    loadPct: metrics.loadPct,
  });

  const settledRef = useRef({
    speed: true,
    rpm: true,
    load: true,
  });

  const latestPropsRef = useRef<DashDualDialsProps>({
    telemetry,
    liveTelemetryStore,
    engineHours,
    settings,
    resolvedTheme,
    ceremonyReady,
    cameraLevel,
    cameraExcessKmh,
  });
  latestPropsRef.current = {
    telemetry,
    liveTelemetryStore,
    engineHours,
    settings,
    resolvedTheme,
    ceremonyReady,
    cameraLevel,
    cameraExcessKmh,
  };

  const ceremonyStartRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const overspeedMotionRef = useRef(createOverspeedMotionState());
  const overspeedOutputRef = useRef<OverspeedMotionOutput>(
    createInitialOverspeedMotionOutput(),
  );
  const overspeedGradientsRef = useRef<OverspeedGradientCache | null>(null);

  const renderStateRef = useRef({
    isDark,
    glowEnabled: settings.rpmGlow,
    accentTheme: settings.accentTheme,
    rawRpm: metrics.rpm,
    isRedline: metrics.isRedline,
    loadTone: metrics.loadTone,
    selector: telemetry.selector,
    hasLoadData,
    cameraLevel,
    cameraExcessKmh,
  });
  renderStateRef.current = {
    isDark,
    glowEnabled: settings.rpmGlow,
    accentTheme: settings.accentTheme,
    rawRpm: metrics.rpm,
    isRedline: metrics.isRedline,
    loadTone: metrics.loadTone,
    selector: telemetry.selector,
    hasLoadData,
    cameraLevel,
    cameraExcessKmh,
  };

  const sectionRef = useRef<HTMLElement | null>(null);
  const speedWrapRef = useRef<HTMLDivElement | null>(null);
  const rpmWrapRef = useRef<HTMLDivElement | null>(null);
  const centerColRef = useRef<HTMLDivElement | null>(null);
  const loadBarFillRef = useRef<HTMLDivElement | null>(null);
  const loadBarCapCarrierRef = useRef<HTMLDivElement | null>(null);
  const loadBarCapRef = useRef<HTMLSpanElement | null>(null);
  const cssVarCacheRef = useRef<Record<string, string>>({});

  const speedDialBoxRef = useRef<HTMLDivElement | null>(null);
  const rpmDialBoxRef = useRef<HTMLDivElement | null>(null);
  const speedStageRef = useRef<HTMLDivElement | null>(null);
  const rpmStageRef = useRef<HTMLDivElement | null>(null);
  const speedStaticCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedDynamicCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rpmStaticCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rpmDynamicCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedCenterGroupRef = useRef<HTMLDivElement | null>(null);
  const rpmCenterGroupRef = useRef<HTMLDivElement | null>(null);
  const speedValueRef = useRef<HTMLSpanElement | null>(null);
  const speedUnitRef = useRef<HTMLSpanElement | null>(null);
  const rpmValueRef = useRef<HTMLSpanElement | null>(null);
  const rpmUnitRef = useRef<HTMLSpanElement | null>(null);
  const loadValueRef = useRef<HTMLSpanElement | null>(null);
  const voltageValueRef = useRef<HTMLSpanElement | null>(null);
  const voltageStatusRef = useRef<HTMLSpanElement | null>(null);
  const hoursValueRef = useRef<HTMLSpanElement | null>(null);
  const hoursBarFillRef = useRef<HTMLDivElement | null>(null);
  const hoursCapCarrierRef = useRef<HTMLDivElement | null>(null);
  const hoursBeadRef = useRef<HTMLSpanElement | null>(null);
  const hoursCapRef = useRef<HTMLSpanElement | null>(null);
  const coolantHandleRef = useRef<ThermalSlotHandle | null>(null);
  const atfHandleRef = useRef<ThermalSlotHandle | null>(null);
  const gearHandleRef = useRef<GearSlotHandle | null>(null);
  const centerRevealRef = useRef(skipCeremonyRef.current ? 1 : 0);
  const hoursPctRef = useRef(metrics.engineHoursPct);
  hoursPctRef.current = metrics.engineHoursPct;
  const lastAriaUpdateAtRef = useRef<number>(-ARIA_LABEL_THROTTLE_MS);
  const dialMetricsRef = useRef<{ speed: DialCanvasMetrics; rpm: DialCanvasMetrics }>({
    speed: computeDialCanvasMetrics(DIAL_VIEWBOX_WIDTH, DIAL_VIEWBOX_HEIGHT, 1),
    rpm: computeDialCanvasMetrics(DIAL_VIEWBOX_WIDTH, DIAL_VIEWBOX_HEIGHT, 1),
  });
  const speedAtlasRef = useRef<DialLabelAtlas | null>(null);
  const rpmAtlasRef = useRef<DialLabelAtlas | null>(null);
  const glareSpriteRef = useRef<SharedGlareSprite | null>(null);
  const forceAtlasRebakeRef = useRef(false);
  const dialTextPaletteRef = useRef({
    textPrimaryCss: '#e6edf5',
    textSecondaryCss: '#7e8b9f',
    textMutedCss: '#647287',
  });
  const speedHystRef = useRef<ScaleHysteresisState>(createScaleHysteresisState());
  const rpmHystRef = useRef<ScaleHysteresisState>(createScaleHysteresisState());
  const speedLightingRef = useRef<LiveScaleLighting>(createLiveScaleLighting());
  const rpmLightingRef = useRef<LiveScaleLighting>(createLiveScaleLighting());

  // Scope dynamic `--dial-*` custom properties to the compact center column (never cascade across root `<section>`)
  const setCssVar = (name: string, value: string) => {
    const target = centerColRef.current;
    const vars = cssVarCacheRef.current;
    if (!target || vars[name] === value) return;
    vars[name] = value;
    target.style.setProperty(name, value);
  };

  const applyHoursBar = (reveal: number) => {
    const ratio = Math.max(0, Math.min(1, (hoursPctRef.current * reveal) / 100));
    const visible = ratio > 0.0005;
    const effectiveRatio = visible ? Math.max(0.06, ratio) : 0;
    const isMicro = ratio <= 0.06;
    const fill = hoursBarFillRef.current;
    setLiveStyle(fill, 'transform', `scaleX(${effectiveRatio.toFixed(4)})`);
    setLiveStyle(fill, 'opacity', visible ? '1' : '0');
    setLiveStyle(
      hoursCapCarrierRef.current,
      'transform',
      `translateX(${((effectiveRatio - 1) * 100).toFixed(2)}%)`,
    );
    setLiveStyle(hoursCapCarrierRef.current, 'opacity', visible ? '1' : '0');
    setLiveStyle(hoursBeadRef.current, 'display', isMicro ? 'block' : 'none');
    setLiveStyle(hoursCapRef.current, 'display', isMicro ? 'none' : 'block');
  };

  const applyStageGeometry = (
    kind: 'speed' | 'rpm',
    boxEl: HTMLDivElement | null,
    stageEl: HTMLDivElement | null,
    staticCanvas: HTMLCanvasElement | null,
    dynamicCanvas: HTMLCanvasElement | null,
    valueEl: HTMLSpanElement | null,
    unitEl: HTMLSpanElement | null,
  ): DialCanvasMetrics => {
    const rect = boxEl?.getBoundingClientRect();
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
    const nextMetrics = computeDialCanvasMetrics(
      rect?.width || DIAL_VIEWBOX_WIDTH,
      rect?.height || DIAL_VIEWBOX_HEIGHT,
      dpr,
    );
    dialMetricsRef.current[kind] = nextMetrics;
    if (stageEl) {
      setLiveStyle(stageEl, 'width', `${nextMetrics.stageWidth}px`);
      setLiveStyle(stageEl, 'height', `${nextMetrics.stageHeight}px`);
    }
    if (staticCanvas) {
      syncCanvasBackingSize(staticCanvas, nextMetrics);
    }
    if (dynamicCanvas) {
      syncCanvasBackingSize(dynamicCanvas, nextMetrics);
    }
    const fontScale = nextMetrics.stageWidth / DIAL_VIEWBOX_WIDTH;
    const baseValuePx = kind === 'speed' ? 74 : 62;
    setLiveStyle(valueEl, 'font-size', `${(baseValuePx * fontScale).toFixed(1)}px`);
    setLiveStyle(unitEl, 'font-size', `${(18 * fontScale).toFixed(1)}px`);
    setLiveStyle(unitEl, 'margin-top', `${(6 * fontScale).toFixed(1)}px`);
    return nextMetrics;
  };

  const renderStaticDials = () => {
    const rs = renderStateRef.current;
    const sectionEl = sectionRef.current;
    const fontSpec = resolveScaleFontSpec(latestPropsRef.current.settings.telemetryFont, sectionEl);
    let textPrimaryColor = rs.isDark ? '#e6edf5' : '#0f172a';
    let textSecondaryColor = rs.isDark ? '#7e8b9f' : '#526075';
    let textMutedColor = rs.isDark ? '#647287' : '#64748b';
    let rpmTrackColor = rs.isDark ? '#1f2735' : '#d5dde8';
    if (typeof window !== 'undefined' && sectionEl) {
      const computed = window.getComputedStyle(sectionEl);
      const cssPrimary = computed.getPropertyValue('--text-primary').trim();
      const cssSecondary = computed.getPropertyValue('--text-secondary').trim();
      const cssMuted = computed.getPropertyValue('--text-muted').trim();
      const cssTrack = computed.getPropertyValue('--rpm-track').trim();
      if (cssPrimary) textPrimaryColor = cssPrimary;
      if (cssSecondary) textSecondaryColor = cssSecondary;
      if (cssMuted) textMutedColor = cssMuted;
      if (cssTrack) rpmTrackColor = cssTrack;
    }
    const accentPalette = getDualDialsAccentPalette(rs.accentTheme, rs.isDark);
    const atlasColors: DialLabelAtlasColors = {
      primary: textPrimaryColor,
      secondary: textSecondaryColor,
      accentBase: rgbToCss(accentPalette.accentBase),
      accentAmber: rgbToCss(accentPalette.sportAmber),
      accentCrimson: rgbToCss(accentPalette.sportCrimson),
      rubyBase: rgbToCss(accentPalette.rubyBase),
      rubyHot: rgbToCss(accentPalette.rubyHot),
    };
    dialTextPaletteRef.current = {
      textPrimaryCss: textPrimaryColor,
      textSecondaryCss: textSecondaryColor,
      textMutedCss: textMutedColor,
    };

    const speedMetrics = applyStageGeometry(
      'speed',
      speedDialBoxRef.current,
      speedStageRef.current,
      speedStaticCanvasRef.current,
      speedDynamicCanvasRef.current,
      speedValueRef.current,
      speedUnitRef.current,
    );
    const speedCtx = speedStaticCanvasRef.current?.getContext('2d');
    if (speedCtx) {
      renderStaticDialCanvas(speedCtx, {
        kind: 'speed',
        isDark: rs.isDark,
        rpmTrackColor,
        renderScale: speedMetrics.renderScale,
      });
    }

    const rpmMetrics = applyStageGeometry(
      'rpm',
      rpmDialBoxRef.current,
      rpmStageRef.current,
      rpmStaticCanvasRef.current,
      rpmDynamicCanvasRef.current,
      rpmValueRef.current,
      rpmUnitRef.current,
    );
    const rpmCtx = rpmStaticCanvasRef.current?.getContext('2d');
    if (rpmCtx) {
      renderStaticDialCanvas(rpmCtx, {
        kind: 'rpm',
        isDark: rs.isDark,
        rpmTrackColor,
        renderScale: rpmMetrics.renderScale,
      });
    }

    const ensureAtlas = (
      kind: 'speed' | 'rpm',
      renderScale: number,
      ref: { current: DialLabelAtlas | null },
    ) => {
      const bakeOptions = {
        kind,
        isDark: rs.isDark,
        renderScale,
        fontFamily: fontSpec.family,
        fontWeight: fontSpec.weight,
        colors: atlasColors,
      };
      const key = buildDialLabelAtlasKey(bakeOptions);
      if (!forceAtlasRebakeRef.current && ref.current?.key === key) return;
      ref.current?.dispose();
      ref.current = bakeDialLabelAtlas(bakeOptions);
    };
    ensureAtlas('speed', speedMetrics.renderScale, speedAtlasRef);
    ensureAtlas('rpm', rpmMetrics.renderScale, rpmAtlasRef);

    const glareKey = `${rs.isDark ? 'd' : 'l'}|${speedMetrics.renderScale.toFixed(4)}`;
    if (glareSpriteRef.current?.key !== glareKey) {
      glareSpriteRef.current?.dispose();
      glareSpriteRef.current = bakeSharedGlareSprite(rs.isDark, speedMetrics.renderScale);
    }
    forceAtlasRebakeRef.current = false;
  };

  const computeFrame = (elapsedMs: number) => {
    const rs = renderStateRef.current;
    const sp = springsRef.current;
    const speedRatio = clamp01(sp.speed.value);
    const rpmRatio = clamp01(sp.rpm.value);
    const loadPct = Math.max(0, Math.min(100, sp.load.value));
    const cer = evaluateWelcomeCeremony(elapsedMs, skipCeremonyRef.current);
    const displaySpeedRatio =
      cer.sweepOverrideRatio === null
        ? speedRatio
        : lerp(cer.sweepOverrideRatio, speedRatio, cer.liveBlend);
    const displayRpmRatio =
      cer.sweepOverrideRatio === null
        ? rpmRatio
        : lerp(cer.sweepOverrideRatio, rpmRatio, cer.liveBlend);
    const displayRpmRaw = displayRpmRatio * 8000;
    const mood = quantizeMood(
      computeDualDialsMood(
        cer.isComplete ? displayRpmRaw : rs.rawRpm,
        loadPct,
        rs.accentTheme,
        rs.isDark,
      ),
    );
    const accentCss = rgbToCss(mood.accentRgb);
    const coreCss = rgbToCss(mood.coreRgb);
    const ambientCss = rgbToCss(mood.ambientRgb);
    const rubyCss = rgbToCss(mood.rubyRgb);
    const rpmPointerIsRuby = displayRpmRaw >= 6550 || rs.isRedline;
    const rpmPointerCss = rpmPointerIsRuby ? rubyCss : accentCss;
    const speedAngle = DUAL_DIAL_START_DEG + displaySpeedRatio * DUAL_DIAL_SWEEP_DEG;
    const rpmAngle = DUAL_DIAL_START_DEG + displayRpmRatio * DUAL_DIAL_SWEEP_DEG;
    const quantizedSpeedRatio = clamp01(displaySpeedRatio);
    const quantizedRpmRatio = clamp01(displayRpmRatio);
    const overspeed = overspeedOutputRef.current;

    return {
      loadPct,
      cer,
      quantizedSpeedRatio,
      quantizedRpmRatio,
      mood,
      accentCss,
      coreCss,
      ambientCss,
      rubyCss,
      rpmPointerCss,
      rpmPointerIsRuby,
      speedAngle,
      rpmAngle,
      overspeed,
    };
  };

  const applyFrame = (frame: ReturnType<typeof computeFrame>) => {
    const rs = renderStateRef.current;
    const isDarkNow = rs.isDark;
    const glowNow = rs.glowEnabled;
    const { mood, cer } = frame;
    const section = sectionRef.current;
    const setVar = setCssVar;
    const wake = cer.bezelWake;

    setVar('--dial-accent', frame.accentCss);
    setVar(
      '--dial-divider',
      isDarkNow
        ? rgbToCss(mood.ambientRgb, 0.28 + mood.sportBlend * 0.22)
        : rgbToCss(mood.ambientRgb, 0.24 + mood.sportBlend * 0.14),
    );
    setVar(
      '--dial-selector-glow',
      rgbToCss(
        rs.selector === 'R' ? mood.rubyRgb : mood.ambientRgb,
        isDarkNow ? 0.38 : 0.36,
      ),
    );
    setVar(
      '--dial-gear-color',
      mood.isShiftPulseActive ? frame.rubyCss : 'var(--text-primary)',
    );
    setVar(
      '--dial-gear-glow',
      rgbToCss(
        rs.selector === 'R' || mood.isShiftPulseActive ? mood.rubyRgb : mood.ambientRgb,
        0.32,
      ),
    );
    setVar(
      '--dial-flare-color',
      rgbToCss(rs.selector === 'R' ? mood.rubyRgb : mood.ambientRgb, isDarkNow ? 0.55 : 0.26),
    );
    setVar(
      '--dial-load-color',
      rs.loadTone === 'normal' ? frame.accentCss : toneColorForLoad(rs.loadTone),
    );
    setVar(
      '--dial-load-text-color',
      !rs.hasLoadData
        ? 'var(--text-muted)'
        : rs.loadTone === 'normal'
          ? 'var(--text-primary)'
          : toneColorForLoad(rs.loadTone),
    );
    setLiveStyle(
      rpmValueRef.current,
      'color',
      rs.isRedline ? frame.rubyCss : 'var(--text-primary)',
    );

    setLiveAttr(section, 'data-ceremony', cer.isComplete ? 'ready' : 'running');
    setLiveAttr(section, 'data-mood', mood.sportBlend > 0.35 ? 'sport' : 'cruise');
    setLiveAttr(section, 'data-shift-light', mood.isShiftPulseActive ? 'active' : 'idle');
    setLiveAttr(
      section,
      'data-camera-overspeed',
      rs.cameraLevel === 'overspeed' ? 'active' : 'inactive',
    );

    const whiteBlend = isDarkNow ? 0 : clamp01(frame.overspeed.whiteBlend);
    const textPalette = dialTextPaletteRef.current;
    setLiveStyle(
      speedValueRef.current,
      'color',
      whiteBlend <= 0.001
        ? 'var(--text-primary)'
        : mixCssColors(textPalette.textPrimaryCss, '#FFFFFF', whiteBlend),
    );
    setLiveStyle(
      speedUnitRef.current,
      'color',
      whiteBlend <= 0.001
        ? 'var(--text-secondary)'
        : mixCssColors(textPalette.textSecondaryCss, '#FFF1F2', whiteBlend),
    );

    // Clear wrapper transforms to `none` after Welcome Ceremony so Mali-G52 does not pin extra GPU layers
    if (cer.isComplete) {
      setLiveStyle(speedWrapRef.current, 'opacity', '1');
      setLiveStyle(speedWrapRef.current, 'transform', 'none');
      setLiveStyle(rpmWrapRef.current, 'opacity', '1');
      setLiveStyle(rpmWrapRef.current, 'transform', 'none');
      setLiveStyle(centerColRef.current, 'opacity', '1');
      setLiveStyle(centerColRef.current, 'transform', 'none');
    } else {
      const dialOpacity = (0.25 + wake * 0.75).toFixed(3);
      const dialScale = wake >= 0.999 ? 'none' : `scale(${(0.985 + wake * 0.015).toFixed(4)})`;
      setLiveStyle(speedWrapRef.current, 'opacity', dialOpacity);
      setLiveStyle(speedWrapRef.current, 'transform', dialScale);
      setLiveStyle(rpmWrapRef.current, 'opacity', dialOpacity);
      setLiveStyle(rpmWrapRef.current, 'transform', dialScale);

      const crNow = cer.centerReveal;
      setLiveStyle(centerColRef.current, 'opacity', crNow.toFixed(3));
      setLiveStyle(
        centerColRef.current,
        'transform',
        crNow >= 0.999 ? 'none' : `translateY(${((1 - crNow) * 10).toFixed(2)}px)`,
      );
    }

    const cr = cer.centerReveal;
    centerRevealRef.current = cr;
    applyHoursBar(cr);
    coolantHandleRef.current?.setReveal(cer.thermalReveal);
    atfHandleRef.current?.setReveal(cer.thermalReveal);

    // GPU-composited scaleX load bar (zero Layout + zero per-frame box-shadow blur)
    const loadRatio = rs.hasLoadData ? Math.max(0, Math.min(1, (frame.loadPct * cr) / 100)) : 0;
    const loadVisible = loadRatio > 0.002;
    const effectiveLoadRatio = loadVisible ? Math.max(0.055, loadRatio) : 0;
    setLiveStyle(loadBarFillRef.current, 'transform', `scaleX(${effectiveLoadRatio.toFixed(4)})`);
    setLiveStyle(loadBarFillRef.current, 'opacity', loadVisible ? '1' : '0');
    setLiveStyle(
      loadBarCapCarrierRef.current,
      'transform',
      `translateX(${((effectiveLoadRatio - 1) * 100).toFixed(2)}%)`,
    );
    setLiveStyle(loadBarCapCarrierRef.current, 'opacity', loadVisible ? '1' : '0');
    setLiveStyle(
      loadBarCapRef.current,
      'opacity',
      loadRatio > 0.04 ? (isDarkNow ? '0.94' : '0.85') : '0.65',
    );

    const centerOpacity = (0.35 + cr * 0.65).toFixed(3);
    setLiveStyle(speedCenterGroupRef.current, 'opacity', centerOpacity);
    setLiveStyle(rpmCenterGroupRef.current, 'opacity', centerOpacity);

    const speedLighting = speedLightingRef.current;
    const rpmLighting = rpmLightingRef.current;
    evaluateScaleLighting('speed', frame.speedAngle, speedHystRef.current, speedLighting);
    evaluateScaleLighting('rpm', frame.rpmAngle, rpmHystRef.current, rpmLighting);
    const textMutedCss = dialTextPaletteRef.current.textMutedCss;
    const os = frame.overspeed;

    const speedDynCtx = speedDynamicCanvasRef.current?.getContext('2d');
    if (speedDynCtx) {
      const speedRenderScale = dialMetricsRef.current.speed.renderScale;
      const gradientKey = `${isDarkNow ? 'd' : 'l'}|${speedRenderScale.toFixed(4)}`;
      if (overspeedGradientsRef.current?.key !== gradientKey) {
        overspeedGradientsRef.current = createOverspeedGradients(
          speedDynCtx,
          isDarkNow,
          speedRenderScale,
        );
      }
      const gradients = overspeedGradientsRef.current;
      renderDynamicDialCanvas(speedDynCtx, {
        kind: 'speed',
        isDark: isDarkNow,
        glowEnabled: glowNow,
        renderScale: speedRenderScale,
        ratio: frame.quantizedSpeedRatio,
        angleDeg: frame.speedAngle,
        wake,
        sportBlend: mood.sportBlend,
        redlineProximity: mood.redlineProximity,
        shiftLightIntensity: 0,
        isShiftPulseActive: false,
        pointerCss: frame.accentCss,
        accentCss: frame.accentCss,
        coreCss: frame.coreCss,
        ambientCss: frame.ambientCss,
        rubyCss: frame.rubyCss,
        textMutedCss,
        rpmPointerIsRuby: false,
        lighting: speedLighting,
        atlas: speedAtlasRef.current,
        glare: glareSpriteRef.current,
        overspeed: {
          m: os.m,
          waveIntensity: os.waveIntensity,
          rRipple: os.rRipple,
          coreRimAlpha: os.coreRimAlpha,
          coreDeepAlpha: os.coreDeepAlpha,
          coreRingAlpha: os.coreRingAlpha,
          needleRedMix: os.needleRedMix,
          blueDim: os.blueDim,
          tachoBlueDim: os.tachoBlueDim,
          pourPocketGrad: gradients?.pourPocket ?? null,
          pourRimGrad: gradients?.pourRim ?? null,
        },
      });
    }

    const rpmDynCtx = rpmDynamicCanvasRef.current?.getContext('2d');
    if (rpmDynCtx) {
      renderDynamicDialCanvas(rpmDynCtx, {
        kind: 'rpm',
        isDark: isDarkNow,
        glowEnabled: glowNow,
        renderScale: dialMetricsRef.current.rpm.renderScale,
        ratio: frame.quantizedRpmRatio,
        angleDeg: frame.rpmAngle,
        wake,
        sportBlend: mood.sportBlend,
        redlineProximity: mood.redlineProximity,
        shiftLightIntensity: mood.shiftLightIntensity,
        isShiftPulseActive: mood.isShiftPulseActive,
        pointerCss: frame.rpmPointerCss,
        accentCss: frame.accentCss,
        coreCss: frame.coreCss,
        ambientCss: frame.ambientCss,
        rubyCss: frame.rubyCss,
        textMutedCss,
        rpmPointerIsRuby: frame.rpmPointerIsRuby,
        lighting: rpmLighting,
        atlas: rpmAtlasRef.current,
        glare: glareSpriteRef.current,
        overspeed: {
          m: os.m,
          waveIntensity: 0,
          rRipple: os.rRipple,
          coreRimAlpha: 0,
          coreDeepAlpha: 0,
          coreRingAlpha: 0,
          needleRedMix: 0,
          blueDim: 1,
          tachoBlueDim: os.tachoBlueDim,
          pourPocketGrad: null,
          pourRimGrad: null,
        },
      });
    }
  };

  const renderStaticDialsRef = useRef(renderStaticDials);
  renderStaticDialsRef.current = renderStaticDials;
  const redrawCurrentDynamicRef = useRef<() => void>(() => undefined);
  redrawCurrentDynamicRef.current = () => {
    const now = getHostNow();
    const elapsedMs = skipCeremonyRef.current
      ? WELCOME_CEREMONY_DURATION_MS
      : ceremonyStartRef.current === null
        ? 0
        : Math.max(0, now - ceremonyStartRef.current);
    applyFrame(computeFrame(elapsedMs));
  };

  // Re-render static dial canvases once fonts load, on container resize, and on theme/accent/font changes
  useLayoutEffect(() => {
    renderStaticDialsRef.current();
    redrawCurrentDynamicRef.current();
  }, [resolvedTheme, settings.accentTheme, settings.telemetryFont, settings.rpmGlow]);

  useEffect(() => {
    let disposed = false;
    const onGeometryOrFontChange = () => {
      if (disposed) return;
      renderStaticDialsRef.current();
      redrawCurrentDynamicRef.current();
    };

    if (!speedAtlasRef.current || !rpmAtlasRef.current || !glareSpriteRef.current) {
      onGeometryOrFontChange();
    }

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready
        .then(() => {
          if (disposed) return;
          forceAtlasRebakeRef.current = true;
          onGeometryOrFontChange();
        })
        .catch(() => undefined);
    }
    const onFontsLoadingDone = () => {
      if (disposed) return;
      forceAtlasRebakeRef.current = true;
      onGeometryOrFontChange();
    };
    if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
      document.fonts.addEventListener('loadingdone', onFontsLoadingDone);
    }

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onGeometryOrFontChange);
      if (speedDialBoxRef.current) observer.observe(speedDialBoxRef.current);
      if (rpmDialBoxRef.current) observer.observe(rpmDialBoxRef.current);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', onGeometryOrFontChange);
    }

    return () => {
      disposed = true;
      observer?.disconnect();
      if (typeof document !== 'undefined' && document.fonts?.removeEventListener) {
        document.fonts.removeEventListener('loadingdone', onFontsLoadingDone);
      }
      if (!observer && typeof window !== 'undefined') {
        window.removeEventListener('resize', onGeometryOrFontChange);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      speedAtlasRef.current?.dispose();
      speedAtlasRef.current = null;
      rpmAtlasRef.current?.dispose();
      rpmAtlasRef.current = null;
      glareSpriteRef.current?.dispose();
      glareSpriteRef.current = null;
    };
  }, []);

  // Persistent native 60 Hz VSync Spring-Damper + Welcome Ceremony runner
  const mountedRef = useRef(true);
  const startLoopRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    mountedRef.current = true;

    const tick = (now: number) => {
      if (!mountedRef.current) return;

      if (!skipCeremonyRef.current && !ceremonyReadyRef.current) {
        applyFrame(computeFrame(0));
        rafIdRef.current = null;
        lastFrameRef.current = null;
        return;
      }

      if (ceremonyStartRef.current === null) {
        ceremonyStartRef.current = now;
      }
      const elapsedMs = skipCeremonyRef.current
        ? WELCOME_CEREMONY_DURATION_MS
        : now - ceremonyStartRef.current;

      const dtSec =
        lastFrameRef.current === null ? 1 / 60 : (now - lastFrameRef.current) / 1000;
      lastFrameRef.current = now;

      const targets = targetsRef.current;
      const sp = springsRef.current;

      const sRes = stepSpring(sp.speed, targets.speedRatio, dtSec, NEEDLE_SPRING_CONFIG);
      const rRes = stepSpring(sp.rpm, targets.rpmRatio, dtSec, NEEDLE_SPRING_CONFIG);
      const lRes = stepSpring(sp.load, targets.loadPct, dtSec, BAR_SPRING_CONFIG);

      sp.speed = sRes.next;
      sp.rpm = rRes.next;
      sp.load = lRes.next;
      settledRef.current = {
        speed: sRes.settled,
        rpm: rRes.settled,
        load: lRes.settled,
      };

      const ceremonyDone = elapsedMs >= WELCOME_CEREMONY_DURATION_MS;
      const dialsSettled = ceremonyDone && sRes.settled && rRes.settled && lRes.settled;
      const cameraLevel = renderStateRef.current.cameraLevel;
      const cameraExcessKmh = renderStateRef.current.cameraExcessKmh;
      const overspeedActive = cameraLevel === 'overspeed';
      const reducedMotion = prefersReducedMotion();
      const overspeedMotion = stepOverspeedMotion(overspeedMotionRef.current, {
        dtSec,
        level: cameraLevel,
        excessKmh: cameraExcessKmh,
        reducedMotion,
      });
      overspeedOutputRef.current = overspeedMotion;
      const overspeedNeedsFrames = overspeedActive
        ? !reducedMotion ||
          !isReducedOverspeedSettled(
            overspeedMotionRef.current,
            cameraExcessKmh,
            cameraLevel,
          )
        : isOverspeedMotionActive(overspeedMotion);

      applyFrame(computeFrame(elapsedMs));

      if (!dialsSettled || overspeedNeedsFrames) {
        rafIdRef.current = window.requestAnimationFrame(tick);
      } else {
        rafIdRef.current = null;
        lastFrameRef.current = null;
      }
    };

    const ensureLoop = () => {
      if (!mountedRef.current) return;
      if (rafIdRef.current === null) {
        lastFrameRef.current = null;
        rafIdRef.current = window.requestAnimationFrame(tick);
      }
    };

    startLoopRef.current = ensureLoop;
    ensureLoop();

    return () => {
      mountedRef.current = false;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  // Kick off the Welcome Ceremony immediately when the preload splash begins revealing the dashboard
  useEffect(() => {
    if (ceremonyReady) {
      startLoopRef.current();
    }
  }, [ceremonyReady]);

  // Wake the persistent spring loop only when live gauge targets update (not on 1s engine-hours tick)
  useEffect(() => {
    startLoopRef.current();
  }, [metrics.speedRatio, metrics.rpmRatio, metrics.loadPct, cameraLevel, cameraExcessKmh]);

  const syncLive = (next: DashDualDialsProps) => {
    const nextMetrics = computeFullscreenMetrics(
      next.telemetry,
      next.engineHours,
      next.settings,
    );
    const nextIsLive = ecuLiveRef.current;
    const nextIsStandby = accStandbyRef.current;
    const avail = next.telemetry.availableFields;
    const nextHasCoolant =
      nextIsLive &&
      Number.isFinite(next.telemetry.coolantTempC) &&
      (avail ? Boolean(avail.coolantTempC) : true);
    const nextHasAtf =
      nextIsLive &&
      Number.isFinite(next.telemetry.atfTempC) &&
      (avail ? Boolean(avail.atfTempC) : true);
    const nextHasLoad =
      nextIsLive &&
      Number.isFinite(next.telemetry.engineLoadPct) &&
      (avail ? Boolean(avail.engineLoadPct) : true);
    const nextHasVoltage =
      nextIsLive &&
      Number.isFinite(next.telemetry.ecuVoltage) &&
      next.telemetry.ecuVoltage > 0;
    const nextIsDark = next.resolvedTheme === 'dark';

    const prevTargets = targetsRef.current;
    const settled = settledRef.current;
    const nextSpeedTarget = applySettledDeadband(
      prevTargets.speedRatio,
      nextMetrics.speedRatio,
      settled.speed,
      SPEED_IDLE_DEADBAND_RATIO,
    );
    const nextRpmTarget = applySettledDeadband(
      prevTargets.rpmRatio,
      nextMetrics.rpmRatio,
      settled.rpm,
      RPM_IDLE_DEADBAND_RATIO,
    );
    const nextLoadTarget = applySettledDeadband(
      prevTargets.loadPct,
      nextMetrics.loadPct,
      settled.load,
      LOAD_IDLE_DEADBAND_PCT,
    );
    const targetsChanged =
      nextSpeedTarget !== prevTargets.speedRatio ||
      nextRpmTarget !== prevTargets.rpmRatio ||
      nextLoadTarget !== prevTargets.loadPct;

    const nextCameraLevel: CameraAlertLevel = next.cameraLevel ?? 'none';
    const nextExcessRaw = next.cameraExcessKmh ?? 0;
    const nextCameraExcessKmh = Number.isFinite(nextExcessRaw)
      ? Math.max(0, nextExcessRaw)
      : 0;
    const prevCameraLevel = renderStateRef.current.cameraLevel;
    const prevCameraExcessKmh = renderStateRef.current.cameraExcessKmh;
    latestPropsRef.current = next;
    targetsRef.current = {
      speedRatio: nextSpeedTarget,
      rpmRatio: nextRpmTarget,
      loadPct: nextLoadTarget,
    };
    renderStateRef.current = {
      isDark: nextIsDark,
      glowEnabled: next.settings.rpmGlow,
      accentTheme: next.settings.accentTheme,
      rawRpm: nextMetrics.rpm,
      isRedline: nextMetrics.isRedline,
      loadTone: nextMetrics.loadTone,
      selector: next.telemetry.selector,
      hasLoadData: nextHasLoad,
      cameraLevel: nextCameraLevel,
      cameraExcessKmh: nextCameraExcessKmh,
    };

    setLiveText(speedValueRef.current, String(nextMetrics.speedKmh));
    setLiveText(rpmValueRef.current, nextMetrics.rpmFormatted);
    setLiveText(loadValueRef.current, nextHasLoad ? `${nextMetrics.loadPct}%` : '—');
    setLiveText(voltageValueRef.current, nextHasVoltage ? nextMetrics.voltageFormatted : '—');
    setLiveText(
      voltageStatusRef.current,
      nextHasVoltage
        ? nextMetrics.voltageStatus.label
        : nextIsStandby
          ? '—'
          : 'Нет данных',
    );
    setLiveText(hoursValueRef.current, nextMetrics.engineHoursFormatted);

    const nextVoltageColor = !nextHasVoltage
      ? 'var(--text-muted)'
      : nextMetrics.voltageStatus.level === 'normal'
        ? 'var(--text-primary)'
        : toneColorForLevel(nextMetrics.voltageStatus.level);
    const nextVoltageDot = nextHasVoltage
      ? toneColorForLevel(nextMetrics.voltageStatus.level)
      : 'var(--text-muted)';
    const nextVoltageStatusColor = !nextHasVoltage
      ? 'var(--text-muted)'
      : nextMetrics.voltageStatus.level === 'normal'
        ? nextIsDark
          ? 'rgba(182, 198, 220, 0.86)'
          : 'rgba(51, 65, 85, 0.88)'
        : nextVoltageColor;
    setCssVar('--dial-voltage-color', nextVoltageColor);
    setCssVar('--dial-voltage-dot', nextVoltageDot);
    setCssVar('--dial-voltage-status-color', nextVoltageStatusColor);

    const nextHoursColor =
      nextMetrics.engineHoursStatus.level === 'normal'
        ? 'var(--accent)'
        : toneColorForLevel(nextMetrics.engineHoursStatus.level);
    setCssVar('--dial-hours-color', nextHoursColor);
    hoursPctRef.current = nextMetrics.engineHoursPct;
    applyHoursBar(centerRevealRef.current);

    const nextHasSelector =
      nextIsLive && (avail ? Boolean(avail.selector) : true);
    gearHandleRef.current?.setGear(
      nextHasSelector,
      next.telemetry.selector,
      nextMetrics.gear.primary,
    );

    const nowAriaMs = getHostNow();
    if (nowAriaMs - lastAriaUpdateAtRef.current >= ARIA_LABEL_THROTTLE_MS) {
      lastAriaUpdateAtRef.current = nowAriaMs;
      setLiveAttr(
        speedDialBoxRef.current,
        'aria-label',
        `Спидометр ${nextMetrics.speedKmh} км/ч, температура ОЖ ${nextHasCoolant ? `${nextMetrics.coolantTempC} °C` : nextIsStandby ? '—' : 'нет данных'}`,
      );
      setLiveAttr(
        rpmDialBoxRef.current,
        'aria-label',
        `Тахометр ${nextMetrics.rpm} об/мин, температура АКПП ${nextHasAtf ? `${nextMetrics.atfTempC} °C` : nextIsStandby ? '—' : 'нет данных'}`,
      );
    }
    if (nextHasCoolant && Number.isFinite(next.telemetry.coolantTempC)) {
      coolantHandleRef.current?.setTarget(
        next.telemetry.coolantTempC,
        nextMetrics.coolantTempC,
      );
    }
    if (nextHasAtf && Number.isFinite(next.telemetry.atfTempC)) {
      atfHandleRef.current?.setTarget(next.telemetry.atfTempC, nextMetrics.atfTempC);
    }
    if (
      targetsChanged ||
      !settled.speed ||
      !settled.rpm ||
      !settled.load ||
      nextCameraLevel !== prevCameraLevel ||
      nextCameraExcessKmh !== prevCameraExcessKmh
    ) {
      startLoopRef.current();
    }
  };

  const syncLiveRef = useRef(syncLive);
  syncLiveRef.current = syncLive;

  // Subscribe directly to high-frequency live telemetry without triggering React root re-renders
  useEffect(() => {
    if (!liveTelemetryStore) return;
    return liveTelemetryStore.subscribe((nextTelemetry) => {
      syncLiveRef.current({
        ...latestPropsRef.current,
        telemetry: nextTelemetry,
      });
    });
  }, [liveTelemetryStore]);

  // Re-sync imperative DOM after React renders (props/theme/gear key/thermal state changes)
  useLayoutEffect(() => {
    api.sync = syncLive;
    const now = getHostNow();
    const elapsedMs = skipCeremonyRef.current
      ? WELCOME_CEREMONY_DURATION_MS
      : ceremonyStartRef.current === null
        ? 0
        : Math.max(0, now - ceremonyStartRef.current);
    applyFrame(computeFrame(elapsedMs));
  });

  const glowEnabled = settings.rpmGlow;

  const voltageStatusLabel = hasVoltageData
    ? metrics.voltageStatus.label
    : isAccStandby
      ? '—'
      : 'Нет данных';

  const activeSelectorIndex = hasSelectorData
    ? SELECTORS.indexOf(telemetry.selector)
    : -1;
  const activeTileAccent =
    telemetry.selector === 'D' ? 'var(--dial-accent)' : gearTone.colorVar;
  const customFontFallbackStyle = useMemo<CSSProperties | undefined>(() => {
    if (!settings.telemetryFont.startsWith('custom-')) return undefined;
    return {
      fontFamily: TT_FORS_CSS_FAMILY,
      '--font-telemetry': TT_FORS_CSS_FAMILY,
      '--telemetry-weight': '700',
    } as CSSProperties;
  }, [settings.telemetryFont]);

  return (
    <section
      ref={sectionRef}
      data-testid="dash-variant-dual-dials"
      data-ceremony={skipCeremonyRef.current ? 'ready' : 'running'}
      data-mood="cruise"
      data-shift-light="idle"
      data-camera-overspeed={cameraOverspeed ? 'active' : 'inactive'}
      aria-label="Дашборд Вариант 3: Два Колодца Hyundai / Genesis"
      className="relative grid h-full w-full grid-cols-1 items-center gap-2 overflow-hidden px-4 py-2 select-none md:grid-cols-[minmax(0,1fr)_196px_minmax(0,1fr)] md:gap-0 md:px-0 md:py-3 [@media(max-height:640px)]:py-1.5"
      style={{
        background: isDark
          ? 'radial-gradient(ellipse 85% 92% at 50% 48%, #0c111a 0%, #070a10 64%, #04060a 100%)'
          : 'radial-gradient(ellipse 90% 90% at 50% 48%, #eef3f8 0%, #e4ebf2 68%, #dae2ec 100%)',
      }}
    >
      <span
        className="sr-only"
        role="status"
        aria-live="assertive"
        data-testid="camera-overspeed-announcer"
      >
        {cameraOverspeed ? 'Превышение скорости в зоне камеры' : ''}
      </span>

      {/* LEFT CIRCULAR DIAL: SPEED + COOLANT OUTER ARC */}
      <div
        ref={speedWrapRef}
        className="relative z-10 flex h-full min-h-0 min-w-0 items-center justify-center"
        style={
          skipCeremonyRef.current
            ? { opacity: 1, transform: 'none' }
            : { opacity: 0, transform: 'scale(0.985)' }
        }
      >
        <div
          ref={speedDialBoxRef}
          role="img"
          aria-label={`Спидометр ${metrics.speedKmh} км/ч, температура ОЖ ${hasCoolantData ? `${metrics.coolantTempC} °C` : isAccStandby ? '—' : 'нет данных'}`}
          className="relative flex h-full max-h-[680px] w-full max-w-[680px] min-w-0 items-center justify-center"
        >
          <div
            ref={speedStageRef}
            className="relative aspect-[454/480] max-h-full max-w-full"
            style={{
              width: `${dialMetricsRef.current.speed.stageWidth}px`,
              height: `${dialMetricsRef.current.speed.stageHeight}px`,
            }}
          >
            {/* STATIC CACHED CANVAS: Bezel, OLED face, base ruby redline & inner track (0 ms/frame) */}
            <canvas
              ref={speedStaticCanvasRef}
              data-layer="static"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {/* DYNAMIC 60 FPS CANVAS: Live scale (ticks + atlas labels), corona, LED trail, active arc, needle & sapphire glass */}
            <canvas
              ref={speedDynamicCanvasRef}
              data-layer="dynamic"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {/* LOW-FREQUENCY THERMAL OVERLAY: Recessed OEM Coolant Sub-Gauge (updates only on ΔT >= 0.2°C) */}
            <svg
              viewBox="0 0 454 480"
              data-layer="thermal"
              className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
            >
              <ThermalArcSlot
                uid={uid}
                kind="coolant"
                enabled={hasCoolantData}
                initialTempC={Number.isFinite(telemetry.coolantTempC) ? telemetry.coolantTempC : 0}
                initialDisplayTempC={
                  Number.isFinite(telemetry.coolantTempC) ? metrics.coolantTempC : 0
                }
                initialReveal={skipCeremonyRef.current ? 1 : 0}
                warnC={settings.coolantWarnC}
                isDark={isDark}
                glowEnabled={glowEnabled}
                readoutFontStyle={customFontFallbackStyle}
                handleRef={coolantHandleRef}
              />
            </svg>

            {/* CRISP HTML DIGITAL SPEED READOUT OVERLAY */}
            <div
              ref={speedCenterGroupRef}
              aria-hidden="true"
              className="pointer-events-none absolute flex flex-col items-center justify-center text-center"
              style={{
                left: '52.8634%',
                top: '50%',
                width: '41.85%',
                transform: 'translate(-50%, -44%)',
                opacity: 0,
              }}
            >
              <span
                ref={speedValueRef}
                className="font-telemetry tabular-nums leading-[0.94] tracking-[-0.02em] text-[var(--text-primary)]"
                style={{
                  fontSize: '74px',
                }}
              >
                {metrics.speedKmh}
              </span>
              <span
                ref={speedUnitRef}
                className="font-ui font-semibold leading-none text-[var(--text-secondary)]"
                style={{
                  fontSize: '18px',
                  marginTop: '6px',
                }}
              >
                км/ч
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* CENTER VERTICAL TELEMETRY COLUMN */}
      <div
        ref={centerColRef}
        className="relative z-10 flex h-full max-h-[620px] flex-col justify-between overflow-hidden rounded-[22px] px-4 py-3.5 text-center md:px-5 md:py-4 [@media(max-height:640px)]:px-3.5 [@media(max-height:640px)]:py-2"
        style={{
          opacity: skipCeremonyRef.current ? 1 : 0,
          transform: skipCeremonyRef.current ? 'none' : 'translateY(10px)',
          background: isDark
            ? 'radial-gradient(ellipse 96% 64% at 50% 42%, rgba(20, 29, 44, 0.76) 0%, rgba(11, 16, 26, 0.86) 56%, rgba(6, 9, 15, 0.94) 100%)'
            : 'radial-gradient(ellipse 96% 64% at 50% 42%, rgba(248, 251, 255, 0.92) 0%, rgba(232, 239, 248, 0.94) 58%, rgba(215, 225, 238, 0.96) 100%)',
          border: isDark
            ? '1px solid rgba(148, 163, 184, 0.14)'
            : '1px solid rgba(100, 116, 139, 0.28)',
          boxShadow: isDark
            ? 'inset 0 2px 20px rgba(0, 0, 0, 0.82), inset 0 -2px 16px rgba(0, 0, 0, 0.68), inset 0 1px 0 rgba(219, 234, 254, 0.1), 0 1px 0 rgba(255, 255, 255, 0.04)'
            : 'inset 0 2.5px 14px rgba(15, 23, 42, 0.13), inset 0 -2px 10px rgba(15, 23, 42, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.78), 0 1px 0 rgba(255, 255, 255, 0.9)',
        }}
      >
        {/* Subtle Anti-Reflective Cockpit Glass Sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[36%]"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, rgba(219, 234, 254, 0.045) 0%, rgba(186, 214, 248, 0.014) 52%, transparent 100%)'
              : 'linear-gradient(180deg, rgba(255, 255, 255, 0.52) 0%, rgba(255, 255, 255, 0.14) 52%, transparent 100%)',
          }}
        />

        {/* Top & Bottom Machined Hairline Bevel Rims */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-7 top-0 h-px"
          style={{
            background: isDark
              ? `linear-gradient(90deg, transparent 0%, var(--dial-divider) 28%, rgba(226, 238, 255, 0.36) 50%, var(--dial-divider) 72%, transparent 100%)`
              : 'linear-gradient(90deg, transparent 0%, rgba(100, 116, 139, 0.28) 26%, rgba(255, 255, 255, 0.95) 50%, rgba(100, 116, 139, 0.28) 74%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-7 bottom-0 h-px"
          style={{
            background: isDark
              ? `linear-gradient(90deg, transparent 0%, var(--dial-divider) 28%, rgba(226, 238, 255, 0.22) 50%, var(--dial-divider) 72%, transparent 100%)`
              : 'linear-gradient(90deg, transparent 0%, rgba(100, 116, 139, 0.24) 26%, rgba(71, 85, 105, 0.32) 50%, rgba(100, 116, 139, 0.24) 74%, transparent 100%)',
          }}
        />

        {/* Left Volumetric Chamfered Groove Divider (Desktop) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-6 left-0 hidden w-[1.5px] md:block"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, transparent 0%, rgba(2, 4, 8, 0.92) 14%, rgba(2, 4, 8, 0.98) 50%, rgba(2, 4, 8, 0.92) 86%, transparent 100%)'
              : 'linear-gradient(180deg, transparent 0%, rgba(15, 23, 42, 0.18) 14%, rgba(15, 23, 42, 0.28) 50%, rgba(15, 23, 42, 0.18) 86%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-6 left-[1.5px] hidden w-px md:block"
          style={{
            background: isDark
              ? `linear-gradient(180deg, transparent 0%, var(--dial-divider) 16%, rgba(226, 238, 255, 0.44) 50%, var(--dial-divider) 84%, transparent 100%)`
              : 'linear-gradient(180deg, transparent 0%, rgba(255, 255, 255, 0.72) 16%, rgba(255, 255, 255, 0.98) 50%, rgba(255, 255, 255, 0.72) 84%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-6 left-[2.5px] hidden w-[8px] md:block"
          style={{
            background: isDark
              ? 'linear-gradient(90deg, rgba(0, 0, 0, 0.34) 0%, transparent 100%)'
              : 'linear-gradient(90deg, rgba(15, 23, 42, 0.065) 0%, transparent 100%)',
          }}
        />

        {/* Right Volumetric Chamfered Groove Divider (Desktop) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-6 right-0 hidden w-[1.5px] md:block"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, transparent 0%, rgba(2, 4, 8, 0.92) 14%, rgba(2, 4, 8, 0.98) 50%, rgba(2, 4, 8, 0.92) 86%, transparent 100%)'
              : 'linear-gradient(180deg, transparent 0%, rgba(15, 23, 42, 0.18) 14%, rgba(15, 23, 42, 0.28) 50%, rgba(15, 23, 42, 0.18) 86%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-6 right-[1.5px] hidden w-px md:block"
          style={{
            background: isDark
              ? `linear-gradient(180deg, transparent 0%, var(--dial-divider) 16%, rgba(226, 238, 255, 0.44) 50%, var(--dial-divider) 84%, transparent 100%)`
              : 'linear-gradient(180deg, transparent 0%, rgba(255, 255, 255, 0.72) 16%, rgba(255, 255, 255, 0.98) 50%, rgba(255, 255, 255, 0.72) 84%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-6 right-[2.5px] hidden w-[8px] md:block"
          style={{
            background: isDark
              ? 'linear-gradient(270deg, rgba(0, 0, 0, 0.34) 0%, transparent 100%)'
              : 'linear-gradient(270deg, rgba(15, 23, 42, 0.065) 0%, transparent 100%)',
          }}
        />

        {/* SECTION 1: Gear + P R N D with Crisp Shift Micro-Animation */}
        <div className="relative flex flex-1 flex-col items-center justify-center gap-2.5 py-1 [@media(max-height:640px)]:gap-1 [@media(max-height:640px)]:py-0.5">
          <GearReadoutSlot
            initialHasSelectorData={hasSelectorData}
            initialSelector={telemetry.selector}
            initialPrimary={metrics.gear.primary}
            isDark={isDark}
            handleRef={gearHandleRef}
          />

          {/* P R N D Selector Strip inside Recessed Optical Rail with Active Tile */}
          <div
            className="inline-flex items-center rounded-xl p-1"
            style={{
              backgroundColor: isDark ? 'rgba(5, 8, 14, 0.72)' : 'rgba(203, 214, 229, 0.72)',
              boxShadow: isDark
                ? 'inset 0 2px 5px rgba(0, 0, 0, 0.85), inset 0 -1px 0 rgba(226, 238, 255, 0.08)'
                : 'inset 0 1.5px 4px rgba(15, 23, 42, 0.16), inset 0 -1px 0 rgba(255, 255, 255, 0.9)',
              ...(customFontFallbackStyle ?? {}),
            }}
          >
            <div className="relative flex items-center gap-1.5">
              {/* Smooth GPU-sliding recessed active tile with bottom luminous accent */}
              {activeSelectorIndex >= 0 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 h-7 w-8 rounded-lg transition-transform duration-200 ease-out"
                  style={{
                    transform: `translateX(${activeSelectorIndex * 38}px)`,
                    background: isDark
                      ? 'linear-gradient(180deg, rgba(16, 24, 38, 0.96) 0%, rgba(11, 17, 28, 0.98) 100%)'
                      : 'linear-gradient(180deg, rgba(229, 238, 248, 0.96) 0%, rgba(246, 250, 255, 0.98) 100%)',
                    boxShadow: isDark
                      ? 'inset 0 2px 5px rgba(0, 0, 0, 0.78), inset 0 0 0 1px var(--dial-selector-glow), 0 1px 0 rgba(226, 238, 255, 0.08)'
                      : 'inset 0 1.5px 3.5px rgba(15, 23, 42, 0.16), inset 0 0 0 1px var(--dial-selector-glow), 0 1px 0 rgba(255, 255, 255, 0.92)',
                  }}
                >
                  {/* Crisp luminous bottom bar inside active tile */}
                  <span
                    className="absolute bottom-[2px] left-1/2 h-[2.5px] w-5 -translate-x-1/2 rounded-full"
                    style={{
                      backgroundColor: activeTileAccent,
                      boxShadow: isDark
                        ? `0 0 8px ${activeTileAccent}, 0 -1px 4px ${activeTileAccent}`
                        : `0 0 5px color-mix(in srgb, ${activeTileAccent} 50%, transparent)`,
                    }}
                  />
                </div>
              )}

              {SELECTORS.map((sel) => {
                const active = hasSelectorData && telemetry.selector === sel;
                return (
                  <span
                    key={sel}
                    className="font-telemetry relative z-10 flex h-7 w-8 items-center justify-center pb-0.5 text-[15px] font-bold"
                    style={{
                      color: active
                        ? 'var(--text-primary)'
                        : isDark
                          ? 'rgba(174, 190, 212, 0.76)'
                          : 'rgba(51, 65, 85, 0.82)',
                    }}
                  >
                    {sel}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Recessed Machined Horizontal Divider 1 */}
        <div aria-hidden="true" className="relative w-full shrink-0 py-[1px]">
          <div
            className="h-px w-full"
            style={{
              background: isDark
                ? 'linear-gradient(90deg, transparent 0%, rgba(2, 4, 8, 0.92) 22%, rgba(2, 4, 8, 0.98) 50%, rgba(2, 4, 8, 0.92) 78%, transparent 100%)'
                : 'linear-gradient(90deg, transparent 0%, rgba(15, 23, 42, 0.16) 22%, rgba(15, 23, 42, 0.24) 50%, rgba(15, 23, 42, 0.16) 78%, transparent 100%)',
            }}
          />
          <div
            className="h-px w-full"
            style={{
              background: isDark
                ? `linear-gradient(90deg, transparent 0%, var(--dial-divider) 24%, rgba(226, 238, 255, 0.34) 50%, var(--dial-divider) 76%, transparent 100%)`
                : 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.76) 24%, rgba(255, 255, 255, 0.98) 50%, rgba(255, 255, 255, 0.76) 76%, transparent 100%)',
            }}
          />
        </div>

        {/* SECTION 2: Engine Load with Recessed Optical Channel Bar */}
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-1 [@media(max-height:640px)]:gap-0.5 [@media(max-height:640px)]:py-0.5">
          <span className="font-ui text-[11px] font-semibold tracking-[0.16em] text-[var(--text-secondary)] md:text-xs">
            НАГРУЗКА
          </span>
          <span
            ref={loadValueRef}
            data-testid="dual-dials-load-value"
            className="font-telemetry tabular-nums text-[2rem] leading-none md:text-[2.2rem] [@media(max-height:640px)]:text-[1.75rem]"
            style={{
              color: 'var(--dial-load-text-color, var(--text-primary))',
              textShadow: !hasLoadData
                ? undefined
                : isDark
                  ? '0 2px 8px rgba(0, 0, 0, 0.65)'
                  : '0 1px 0 rgba(255, 255, 255, 0.85)',
              ...(customFontFallbackStyle ?? {}),
            }}
          >
            {hasLoadData ? `${metrics.loadPct}%` : '—'}
          </span>

          {/* Optical recessed load trough with 25/50/75% instrument micro-ticks */}
          <div className="mt-0.5 flex w-full flex-col gap-1">
            <div
              className="relative h-[11px] w-full overflow-hidden rounded-full"
              style={{
                backgroundColor: isDark ? '#05080e' : '#c6d2e2',
                border: isDark
                  ? '1px solid rgba(186, 214, 248, 0.13)'
                  : '1px solid rgba(15, 23, 42, 0.15)',
                boxShadow: isDark
                  ? 'inset 0 2.5px 5px rgba(0, 0, 0, 0.92), inset 0 -1px 0 rgba(226, 238, 255, 0.08)'
                  : 'inset 0 2px 4px rgba(15, 23, 42, 0.22), inset 0 -1px 0 rgba(255, 255, 255, 0.88)',
              }}
            >
              {/* Crisp 25/50/75% optical channel micro-notches */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/4 z-20 w-px"
                style={{
                  backgroundColor: isDark ? 'rgba(3, 5, 9, 0.68)' : 'rgba(255, 255, 255, 0.68)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-px"
                style={{
                  backgroundColor: isDark ? 'rgba(3, 5, 9, 0.76)' : 'rgba(255, 255, 255, 0.78)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3/4 z-20 w-px"
                style={{
                  backgroundColor: isDark ? 'rgba(3, 5, 9, 0.68)' : 'rgba(255, 255, 255, 0.68)',
                }}
              />

              {/* Volumetric illuminated gradient fill (GPU scaleX, zero Layout, zero per-frame blur) */}
              <div
                ref={loadBarFillRef}
                className="absolute inset-0 rounded-full"
                style={{
                  transformOrigin: 'left center',
                  transform: 'scaleX(0)',
                  opacity: 0,
                  backgroundImage: isDark
                    ? 'linear-gradient(180deg, rgba(255, 255, 255, 0.36) 0%, rgba(255, 255, 255, 0.05) 46%, rgba(0, 0, 0, 0.3) 100%), linear-gradient(90deg, color-mix(in srgb, var(--dial-load-color) 66%, #07111f) 0%, var(--dial-load-color) 74%, color-mix(in srgb, var(--dial-load-color) 76%, #ffffff) 100%)'
                    : 'linear-gradient(180deg, rgba(255, 255, 255, 0.44) 0%, rgba(255, 255, 255, 0.05) 50%, rgba(15, 23, 42, 0.16) 100%), linear-gradient(90deg, color-mix(in srgb, var(--dial-load-color) 78%, #0f172a) 0%, var(--dial-load-color) 78%, color-mix(in srgb, var(--dial-load-color) 82%, #ffffff) 100%)',
                }}
              />
              {/* Un-squashed luminous leading cap translated via GPU transform */}
              <div
                ref={loadBarCapCarrierRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-[1px] bottom-[1px]"
                style={{
                  transform: 'translateX(-100%)',
                  opacity: 0,
                }}
              >
                <span
                  ref={loadBarCapRef}
                  className="pointer-events-none absolute top-0 right-[1px] bottom-0 w-[3px] rounded-full"
                  style={{
                    backgroundColor: isDark ? '#ffffff' : 'rgba(255, 255, 255, 0.92)',
                    opacity: 0.65,
                  }}
                />
              </div>
            </div>

            {/* Delicate engraved graduation micro-ticks echoing main dials */}
            <div aria-hidden="true" className="relative h-1 w-full">
              <span
                className="absolute top-0 left-1/4 h-[3px] w-px -translate-x-1/2 rounded-full"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(148, 163, 184, 0.34)'
                    : 'rgba(71, 85, 105, 0.38)',
                }}
              />
              <span
                className="absolute top-0 left-1/2 h-1 w-px -translate-x-1/2 rounded-full"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(186, 206, 232, 0.5)'
                    : 'rgba(51, 65, 85, 0.52)',
                }}
              />
              <span
                className="absolute top-0 left-3/4 h-[3px] w-px -translate-x-1/2 rounded-full"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(148, 163, 184, 0.34)'
                    : 'rgba(71, 85, 105, 0.38)',
                }}
              />
            </div>
          </div>
        </div>

        {/* Recessed Machined Horizontal Divider 2 */}
        <div aria-hidden="true" className="relative w-full shrink-0 py-[1px]">
          <div
            className="h-px w-full"
            style={{
              background: isDark
                ? 'linear-gradient(90deg, transparent 0%, rgba(2, 4, 8, 0.92) 22%, rgba(2, 4, 8, 0.98) 50%, rgba(2, 4, 8, 0.92) 78%, transparent 100%)'
                : 'linear-gradient(90deg, transparent 0%, rgba(15, 23, 42, 0.16) 22%, rgba(15, 23, 42, 0.24) 50%, rgba(15, 23, 42, 0.16) 78%, transparent 100%)',
            }}
          />
          <div
            className="h-px w-full"
            style={{
              background: isDark
                ? `linear-gradient(90deg, transparent 0%, var(--dial-divider) 24%, rgba(226, 238, 255, 0.34) 50%, var(--dial-divider) 76%, transparent 100%)`
                : 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.76) 24%, rgba(255, 255, 255, 0.98) 50%, rgba(255, 255, 255, 0.76) 76%, transparent 100%)',
            }}
          />
        </div>

        {/* SECTION 3: Voltage */}
        <div className="flex flex-1 flex-col items-center justify-center gap-1 py-1 [@media(max-height:640px)]:gap-0.5 [@media(max-height:640px)]:py-0.5">
          <div className="inline-flex items-center justify-center gap-1.5 text-[var(--text-secondary)]">
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              className="h-3.5 w-3.5 shrink-0 opacity-85"
            >
              <rect
                x="1.75"
                y="4.25"
                width="12.5"
                height="8.5"
                rx="1.6"
                stroke="currentColor"
                strokeWidth="1.35"
              />
              <path
                d="M4.5 4.25V2.75M11.5 4.25V2.75"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
              <path
                d="M4.2 8.5H6.6M9.4 8.5H11.8M10.6 7.3V9.7"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
            <span className="font-ui text-[11px] font-semibold tracking-[0.16em] md:text-xs">
              НАПРЯЖЕНИЕ
            </span>
          </div>

          <div className="flex items-baseline justify-center gap-1.5">
            <span
              ref={voltageValueRef}
              data-testid="dual-dials-voltage-value"
              className="font-telemetry tabular-nums text-[1.95rem] leading-none md:text-[2.15rem] [@media(max-height:640px)]:text-[1.75rem]"
              style={{
                color: 'var(--dial-voltage-color, var(--text-muted))',
                textShadow: !hasVoltageData
                  ? undefined
                  : isDark
                    ? '0 2px 8px rgba(0, 0, 0, 0.65)'
                    : '0 1px 0 rgba(255, 255, 255, 0.85)',
                ...(customFontFallbackStyle ?? {}),
              }}
            >
              {hasVoltageData ? metrics.voltageFormatted : '—'}
            </span>
            {hasVoltageData && (
              <span
                className="font-ui text-[15px] font-semibold"
                style={{
                  color: isDark ? 'rgba(186, 202, 224, 0.84)' : 'rgba(51, 65, 85, 0.86)',
                }}
              >
                В
              </span>
            )}
          </div>

          <div className="mt-0.5 inline-flex items-center justify-center gap-1.5">
            <span
              data-testid="dual-dials-voltage-dot"
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{
                backgroundColor: 'var(--dial-voltage-dot, var(--text-muted))',
                boxShadow: !hasVoltageData
                  ? undefined
                  : isDark
                    ? '0 0 7px var(--dial-voltage-dot)'
                    : '0 0 0 1.5px color-mix(in srgb, var(--dial-voltage-dot) 22%, transparent)',
              }}
            />
            <span
              ref={voltageStatusRef}
              className="font-ui text-xs font-medium tracking-[0.01em]"
              style={{
                color: 'var(--dial-voltage-status-color, var(--text-muted))',
              }}
            >
              {voltageStatusLabel}
            </span>
          </div>
        </div>

        {/* Recessed Machined Horizontal Divider 3 */}
        <div aria-hidden="true" className="relative w-full shrink-0 py-[1px]">
          <div
            className="h-px w-full"
            style={{
              background: isDark
                ? 'linear-gradient(90deg, transparent 0%, rgba(2, 4, 8, 0.92) 22%, rgba(2, 4, 8, 0.98) 50%, rgba(2, 4, 8, 0.92) 78%, transparent 100%)'
                : 'linear-gradient(90deg, transparent 0%, rgba(15, 23, 42, 0.16) 22%, rgba(15, 23, 42, 0.24) 50%, rgba(15, 23, 42, 0.16) 78%, transparent 100%)',
            }}
          />
          <div
            className="h-px w-full"
            style={{
              background: isDark
                ? `linear-gradient(90deg, transparent 0%, var(--dial-divider) 24%, rgba(226, 238, 255, 0.34) 50%, var(--dial-divider) 76%, transparent 100%)`
                : 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.76) 24%, rgba(255, 255, 255, 0.98) 50%, rgba(255, 255, 255, 0.76) 76%, transparent 100%)',
            }}
          />
        </div>

        {/* SECTION 4: Engine Hours */}
        <div className="flex flex-1 flex-col items-center justify-center gap-1 py-1 [@media(max-height:640px)]:gap-0.5 [@media(max-height:640px)]:py-0.5">
          <div className="inline-flex items-center justify-center gap-1.5 text-[var(--text-secondary)]">
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              className="h-3.5 w-3.5 shrink-0 opacity-85"
            >
              <circle
                cx="8"
                cy="8.75"
                r="5.5"
                stroke="currentColor"
                strokeWidth="1.35"
              />
              <path
                d="M6.25 1.75H9.75M8 1.75V3.25"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
              <path
                d="M8 5.75V8.75L10.2 10.1"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="font-ui text-[11px] font-semibold tracking-[0.16em] md:text-xs">
              МОТОЧАСЫ
            </span>
          </div>

          <div className="flex items-baseline justify-center gap-1.5">
            <span
              ref={hoursValueRef}
              className="font-telemetry tabular-nums text-[1.95rem] leading-none text-[var(--text-primary)] md:text-[2.15rem] [@media(max-height:640px)]:text-[1.75rem]"
              style={{
                textShadow: isDark
                  ? '0 2px 8px rgba(0, 0, 0, 0.65)'
                  : '0 1px 0 rgba(255, 255, 255, 0.85)',
                ...(customFontFallbackStyle ?? {}),
              }}
            >
              {metrics.engineHoursFormatted}
            </span>
            <span
              className="font-ui text-[15px] font-semibold"
              style={{
                color: isDark ? 'rgba(186, 202, 224, 0.84)' : 'rgba(51, 65, 85, 0.86)',
              }}
            >
              ч
            </span>
          </div>

          {/* Optical recessed engine-hours trough with clean small-value marker */}
          <div className="mt-0.5 flex w-full flex-col gap-1">
            <div
              className="relative h-[11px] w-full overflow-hidden rounded-full"
              style={{
                backgroundColor: isDark ? '#05080e' : '#c6d2e2',
                border: isDark
                  ? '1px solid rgba(186, 214, 248, 0.13)'
                  : '1px solid rgba(15, 23, 42, 0.15)',
                boxShadow: isDark
                  ? 'inset 0 2.5px 5px rgba(0, 0, 0, 0.92), inset 0 -1px 0 rgba(226, 238, 255, 0.08)'
                  : 'inset 0 2px 4px rgba(15, 23, 42, 0.22), inset 0 -1px 0 rgba(255, 255, 255, 0.88)',
              }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/4 z-20 w-px"
                style={{
                  backgroundColor: isDark ? 'rgba(3, 5, 9, 0.68)' : 'rgba(255, 255, 255, 0.68)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-px"
                style={{
                  backgroundColor: isDark ? 'rgba(3, 5, 9, 0.76)' : 'rgba(255, 255, 255, 0.78)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3/4 z-20 w-px"
                style={{
                  backgroundColor: isDark ? 'rgba(3, 5, 9, 0.68)' : 'rgba(255, 255, 255, 0.68)',
                }}
              />

              <div
                ref={hoursBarFillRef}
                className="absolute inset-0 rounded-full"
                style={{
                  transformOrigin: 'left center',
                  transform: 'scaleX(0)',
                  opacity: 0,
                  backgroundImage: isDark
                    ? 'linear-gradient(180deg, rgba(255, 255, 255, 0.36) 0%, rgba(255, 255, 255, 0.05) 48%, rgba(0, 0, 0, 0.28) 100%), linear-gradient(90deg, color-mix(in srgb, var(--dial-hours-color, var(--accent)) 68%, #07111f) 0%, var(--dial-hours-color, var(--accent)) 76%, color-mix(in srgb, var(--dial-hours-color, var(--accent)) 78%, #ffffff) 100%)'
                    : 'linear-gradient(180deg, rgba(255, 255, 255, 0.44) 0%, rgba(255, 255, 255, 0.05) 52%, rgba(15, 23, 42, 0.16) 100%), linear-gradient(90deg, color-mix(in srgb, var(--dial-hours-color, var(--accent)) 78%, #0f172a) 0%, var(--dial-hours-color, var(--accent)) 78%, color-mix(in srgb, var(--dial-hours-color, var(--accent)) 82%, #ffffff) 100%)',
                }}
              />
              <div
                ref={hoursCapCarrierRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-[1px] bottom-[1px]"
                style={{
                  transform: 'translateX(-100%)',
                  opacity: 0,
                }}
              >
                <span
                  ref={hoursBeadRef}
                  className="pointer-events-none absolute top-1/2 right-[2px] h-[3px] w-[3px] -translate-y-1/2 rounded-full"
                  style={{
                    display: 'none',
                    backgroundColor: isDark ? '#ffffff' : 'rgba(255, 255, 255, 0.94)',
                  }}
                />
                <span
                  ref={hoursCapRef}
                  className="pointer-events-none absolute top-0 right-[1px] bottom-0 w-[3px] rounded-full"
                  style={{
                    display: 'none',
                    backgroundColor: isDark ? '#ffffff' : 'rgba(255, 255, 255, 0.92)',
                    opacity: isDark ? 0.92 : 0.82,
                  }}
                />
              </div>
            </div>

            {/* Delicate engraved graduation micro-ticks echoing main dials */}
            <div aria-hidden="true" className="relative h-1 w-full">
              <span
                className="absolute top-0 left-1/4 h-[3px] w-px -translate-x-1/2 rounded-full"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(148, 163, 184, 0.34)'
                    : 'rgba(71, 85, 105, 0.38)',
                }}
              />
              <span
                className="absolute top-0 left-1/2 h-1 w-px -translate-x-1/2 rounded-full"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(186, 206, 232, 0.5)'
                    : 'rgba(51, 65, 85, 0.52)',
                }}
              />
              <span
                className="absolute top-0 left-3/4 h-[3px] w-px -translate-x-1/2 rounded-full"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(148, 163, 184, 0.34)'
                    : 'rgba(71, 85, 105, 0.38)',
                }}
              />
            </div>

            <span
              className="font-telemetry tabular-nums text-xs font-medium leading-tight"
              style={{
                color: isDark ? 'rgba(176, 192, 214, 0.82)' : 'rgba(51, 65, 85, 0.84)',
                ...(customFontFallbackStyle ?? {}),
              }}
            >
              из {metrics.engineHoursLimit} ч
            </span>
          </div>
        </div>
      </div>

      {/* RIGHT CIRCULAR DIAL: RPM + ATF OUTER ARC */}
      <div
        ref={rpmWrapRef}
        className="relative z-10 flex h-full min-h-0 min-w-0 items-center justify-center"
        style={
          skipCeremonyRef.current
            ? { opacity: 1, transform: 'none' }
            : { opacity: 0, transform: 'scale(0.985)' }
        }
      >
        <div
          ref={rpmDialBoxRef}
          role="img"
          aria-label={`Тахометр ${metrics.rpm} об/мин, температура АКПП ${hasAtfData ? `${metrics.atfTempC} °C` : isAccStandby ? '—' : 'нет данных'}`}
          className="relative flex h-full max-h-[680px] w-full max-w-[680px] min-w-0 items-center justify-center"
        >
          <div
            ref={rpmStageRef}
            className="relative aspect-[454/480] max-h-full max-w-full"
            style={{
              width: `${dialMetricsRef.current.rpm.stageWidth}px`,
              height: `${dialMetricsRef.current.rpm.stageHeight}px`,
            }}
          >
            {/* STATIC CACHED CANVAS: Bezel, ruby redline & inner track (0 ms/frame) */}
            <canvas
              ref={rpmStaticCanvasRef}
              data-layer="static"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {/* DYNAMIC 60 FPS CANVAS: Live scale (ticks + atlas labels), corona, LED trail, shift crown, active arc, needle & sapphire glass */}
            <canvas
              ref={rpmDynamicCanvasRef}
              data-layer="dynamic"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {/* LOW-FREQUENCY THERMAL OVERLAY: Recessed OEM ATF Sub-Gauge (updates only on ΔT >= 0.2°C) */}
            <svg
              viewBox="26 0 454 480"
              data-layer="thermal"
              className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
            >
              <ThermalArcSlot
                uid={uid}
                kind="atf"
                enabled={hasAtfData}
                initialTempC={Number.isFinite(telemetry.atfTempC) ? telemetry.atfTempC : 0}
                initialDisplayTempC={
                  Number.isFinite(telemetry.atfTempC) ? metrics.atfTempC : 0
                }
                initialReveal={skipCeremonyRef.current ? 1 : 0}
                warnC={settings.atfWarnC}
                isDark={isDark}
                glowEnabled={glowEnabled}
                readoutFontStyle={customFontFallbackStyle}
                handleRef={atfHandleRef}
              />
            </svg>

            {/* CRISP HTML DIGITAL RPM READOUT OVERLAY */}
            <div
              ref={rpmCenterGroupRef}
              aria-hidden="true"
              className="pointer-events-none absolute flex flex-col items-center justify-center text-center"
              style={{
                left: '47.1366%',
                top: '50%',
                width: '41.85%',
                transform: 'translate(-50%, -44%)',
                opacity: 0,
              }}
            >
              <span
                ref={rpmValueRef}
                className="font-telemetry tabular-nums leading-[0.98] tracking-[-0.02em] text-[var(--text-primary)]"
                style={{
                  fontSize: '62px',
                }}
              >
                {metrics.rpmFormatted}
              </span>
              <span
                ref={rpmUnitRef}
                className="font-ui font-semibold leading-none text-[var(--text-secondary)]"
                style={{
                  fontSize: '18px',
                  marginTop: '6px',
                }}
              >
                об/мин
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}, areViewPropsEqual);
