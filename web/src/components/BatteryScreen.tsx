import { memo, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import type {
  DashboardSettings,
  StatusLevel,
  TelemetryData,
} from '../types/dashboard';
import {
  formatSignedDelta,
  getObdVoltageStatus,
  getVoltageDelta,
  getVoltageStatus,
} from '../utils/telemetry';
import './battery/batteryScreen.css';
import {
  LiveVoltageGraph,
  type LiveVoltageGraphHandle,
  type VoltageGraphThemePalette,
} from './battery/LiveVoltageGraph';
import {
  VOLTMETER_MAX_V,
  VOLTMETER_MIN_V,
  VoltmeterGauge3D,
  type GaugeZone,
  type VoltmeterGaugeHandle,
} from './battery/VoltmeterGauge3D';
import { EcuAccStandbyContext, EcuLiveDataContext } from './ui/ThermalGauge';

interface BatteryScreenProps {
  telemetry: TelemetryData;
  settings: DashboardSettings;
  resolvedTheme?: 'dark' | 'light';
}

const HISTORY_POINTS = 61; // 0..60 seconds
const SAMPLE_INTERVAL_MS = 1000;
const SPRING_POS_EPS = 0.002;
const SPRING_VEL_EPS = 0.005;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function parseCssColorToRgb(raw: string): { r: number; g: number; b: number; hex: string } | null {
  const val = raw.trim();
  if (!val) return null;
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(val);
  if (hexMatch) {
    const h = hexMatch[1];
    const full =
      h.length === 3
        ? `${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`
        : h;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return { r, g, b, hex: `#${full.toLowerCase()}` };
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(val);
  if (rgbMatch) {
    const r = clamp(Number(rgbMatch[1]), 0, 255);
    const g = clamp(Number(rgbMatch[2]), 0, 255);
    const b = clamp(Number(rgbMatch[3]), 0, 255);
    const toHex = (n: number) => n.toString(16).padStart(2, '0');
    return { r, g, b, hex: `#${toHex(r)}${toHex(g)}${toHex(b)}` };
  }
  return null;
}

function resolveLiveAccentRgb(
  el: HTMLElement | null,
  isLight: boolean,
): { r: number; g: number; b: number; hex: string } {
  if (typeof window !== 'undefined') {
    const target = el ?? document.documentElement;
    const raw = window.getComputedStyle(target).getPropertyValue('--accent');
    const parsed = parseCssColorToRgb(raw);
    if (parsed) return parsed;
  }
  return isLight
    ? { r: 3, g: 105, b: 161, hex: '#0369a1' }
    : { r: 56, g: 189, b: 248, hex: '#38bdf8' };
}

function resolveGaugeAccent(
  level: StatusLevel | 'nodata',
  normalKind: 'emerald' | 'cyan',
  isLight: boolean,
): {
  accentVar: string;
  bladeLightColor: string;
} {
  if (isLight) {
    if (level === 'critical') {
      return { accentVar: '#be123c', bladeLightColor: '#e11d48' };
    }
    if (level === 'warning') {
      return { accentVar: '#b45309', bladeLightColor: '#d97706' };
    }
    if (level === 'nodata') {
      return { accentVar: '#475569', bladeLightColor: '#64748b' };
    }
    if (normalKind === 'cyan') {
      return {
        accentVar: 'var(--bat-cyan)',
        bladeLightColor: 'color-mix(in srgb, var(--bat-cyan) 78%, #ffffff)',
      };
    }
    return { accentVar: '#047857', bladeLightColor: '#059669' };
  }

  if (level === 'critical') {
    return { accentVar: 'var(--bat-ruby)', bladeLightColor: '#ffe4e6' };
  }
  if (level === 'warning') {
    return { accentVar: 'var(--bat-amber)', bladeLightColor: '#fef3c7' };
  }
  if (level === 'nodata') {
    return {
      accentVar: 'var(--bat-text-muted)',
      bladeLightColor: '#cbd5e1',
    };
  }
  if (normalKind === 'cyan') {
    return {
      accentVar: 'var(--bat-cyan)',
      bladeLightColor: 'color-mix(in srgb, var(--bat-cyan) 32%, #ffffff)',
    };
  }
  return { accentVar: 'var(--bat-emerald)', bladeLightColor: '#d1fae5' };
}

function statusPillClass(level: StatusLevel | 'nodata'): string {
  if (level === 'critical') return 'bat-status-pill bat-status-pill--crit';
  if (level === 'warning') return 'bat-status-pill bat-status-pill--warn';
  if (level === 'nodata') return 'bat-status-pill bat-status-pill--nodata';
  return 'bat-status-pill';
}

function StatusPillIcon({ level }: { level: StatusLevel | 'nodata' }) {
  if (level === 'critical' || level === 'warning') {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="8" strokeWidth="1.6" />
        <path d="M10 6.2v4.4" />
        <circle cx="10" cy="13.6" r="0.8" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (level === 'nodata') {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="8" strokeWidth="1.6" />
        <path d="M7 10h6" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" strokeWidth="1.6" />
      <path d="M6.5 10.3l2.3 2.3 4.8-5.1" />
    </svg>
  );
}

export const BatteryScreen = memo(function BatteryScreen({
  telemetry,
  settings,
  resolvedTheme = 'dark',
}: BatteryScreenProps) {
  const screenRef = useRef<HTMLDivElement | null>(null);
  const ecuGaugeRef = useRef<VoltmeterGaugeHandle | null>(null);
  const obdGaugeRef = useRef<VoltmeterGaugeHandle | null>(null);
  const ecuGraphRef = useRef<LiveVoltageGraphHandle | null>(null);
  const obdGraphRef = useRef<LiveVoltageGraphHandle | null>(null);

  const isLight = resolvedTheme === 'light';
  const isEcuLive = useContext(EcuLiveDataContext) ?? true;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;
  const glowEnabled = settings?.rpmGlow ?? true;
  const accentTheme = settings?.accentTheme ?? 'cyan';

  const rawEcu = telemetry?.ecuVoltage;
  const rawObd = telemetry?.obdVoltage;
  const rawCrank = telemetry?.minCrankVoltage;

  const ecuValid = isEcuLive && isFiniteNumber(rawEcu) && rawEcu > 0;
  const obdValid = isFiniteNumber(rawObd) && rawObd > 0;
  const crankValid = isEcuLive && isFiniteNumber(rawCrank) && rawCrank > 0;

  const lowWarnV = isFiniteNumber(settings?.lowVoltageWarnV)
    ? settings.lowVoltageWarnV
    : 12.2;

  const ecuStatus = ecuValid
    ? getVoltageStatus(rawEcu, lowWarnV, telemetry?.rpm)
    : { level: 'nodata' as const, label: isAccStandby ? '—' : 'Нет данных' };

  const obdStatus = obdValid
    ? getObdVoltageStatus(rawObd, lowWarnV)
    : { level: 'nodata' as const, label: isAccStandby ? '—' : 'Нет данных' };

  const delta =
    ecuValid && obdValid ? getVoltageDelta(rawEcu, rawObd) : null;

  const obdMinusEcu =
    ecuValid && obdValid ? Number((rawObd - rawEcu).toFixed(2)) : null;

  const pid = (code: string) => (settings?.showPidCodes ? ` (${code})` : '');

  const ecuAccent = resolveGaugeAccent(ecuStatus.level, 'emerald', isLight);
  const obdAccent = resolveGaugeAccent(obdStatus.level, 'cyan', isLight);

  const ecuValueFillVar = ecuValid ? ecuAccent.accentVar : 'var(--bat-text-muted)';
  const obdValueFillVar = !obdValid
    ? 'var(--bat-text-muted)'
    : obdStatus.level === 'critical'
      ? 'var(--bat-ruby)'
      : obdStatus.level === 'warning'
        ? 'var(--bat-amber)'
        : 'var(--bat-text-primary)';

  // Scale zones derived from real app thresholds
  const ecuZones = useMemo<GaugeZone[]>(() => {
    const critLowEnd = clamp(lowWarnV, 10.5, 12.4);
    const warnLowEnd = Math.max(critLowEnd, 12.5);
    return [
      {
        from: 10.0,
        to: critLowEnd,
        color: 'var(--bat-ruby)',
        opacity: 0.78,
        glow: 0.16,
      },
      ...(warnLowEnd > critLowEnd
        ? [
            {
              from: critLowEnd,
              to: warnLowEnd,
              color: 'var(--bat-amber)',
              opacity: 0.56,
              glow: 0.09,
            },
          ]
        : []),
      {
        from: warnLowEnd,
        to: 14.8,
        color: 'var(--bat-emerald)',
        opacity: 0.88,
        glow: 0.22,
      },
      {
        from: 14.8,
        to: 16.0,
        color: 'var(--bat-ruby)',
        opacity: 0.78,
        glow: 0.16,
      },
    ];
  }, [lowWarnV]);

  const obdZones = useMemo<GaugeZone[]>(() => {
    const critLowEnd = clamp(lowWarnV - 0.4, 10.4, 12.1);
    const warnLowEnd = Math.max(critLowEnd, 12.6);
    return [
      {
        from: 10.0,
        to: critLowEnd,
        color: 'var(--bat-ruby)',
        opacity: 0.62,
        glow: 0.11,
      },
      ...(warnLowEnd > critLowEnd
        ? [
            {
              from: critLowEnd,
              to: warnLowEnd,
              color: 'var(--bat-amber)',
              opacity: 0.62,
              glow: 0.11,
            },
          ]
        : []),
      {
        from: warnLowEnd,
        to: 14.6,
        color: 'var(--bat-cyan)',
        opacity: 0.78,
        glow: 0.18,
      },
      {
        from: 14.6,
        to: 16.0,
        color: 'var(--bat-ruby)',
        opacity: 0.62,
        glow: 0.11,
      },
    ];
  }, [lowWarnV]);

  // Live telemetry ref consumed by the on-demand spring & event-driven canvas renderer
  const latestRef = useRef({
    ecuV: ecuValid ? rawEcu : null,
    obdV: obdValid ? rawObd : null,
    ecuAccentVar: ecuAccent.accentVar,
    ecuBladeLight: ecuAccent.bladeLightColor,
    ecuValueFillVar,
    ecuLevel: ecuStatus.level,
    obdAccentVar: obdAccent.accentVar,
    obdBladeLight: obdAccent.bladeLightColor,
    obdValueFillVar,
    obdLevel: obdStatus.level,
    isLight,
    glowEnabled,
  });

  latestRef.current = {
    ecuV: ecuValid ? rawEcu : null,
    obdV: obdValid ? rawObd : null,
    ecuAccentVar: ecuAccent.accentVar,
    ecuBladeLight: ecuAccent.bladeLightColor,
    ecuValueFillVar,
    ecuLevel: ecuStatus.level,
    obdAccentVar: obdAccent.accentVar,
    obdBladeLight: obdAccent.bladeLightColor,
    obdValueFillVar,
    obdLevel: obdStatus.level,
    isLight,
    glowEnabled,
  };

  // Real 60-second rolling telemetry history buffers (initialized flat with current real value)
  const historyRef = useRef<{
    initialized: boolean;
    ecu: Array<number | null>;
    obd: Array<number | null>;
  }>({
    initialized: false,
    ecu: Array<number | null>(HISTORY_POINTS).fill(ecuValid ? rawEcu : null),
    obd: Array<number | null>(HISTORY_POINTS).fill(obdValid ? rawObd : null),
  });

  // Spring state starts at MIN_V for smooth OEM entrance sweep on first live frame
  const springRef = useRef({
    ecuV: VOLTMETER_MIN_V,
    velEcu: 0,
    obdV: VOLTMETER_MIN_V,
    velObd: 0,
  });
  const rafIdRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  const drawGraphs = useCallback(() => {
    const { isLight: light, glowEnabled: glow } = latestRef.current;

    const ecuPalette: VoltageGraphThemePalette = {
      bandLow: 12.5,
      bandHigh: 14.8,
      bandFill: light
        ? 'rgba(4, 120, 87, 0.11)'
        : 'rgba(52, 211, 153, 0.10)',
      bandBorder: light
        ? 'rgba(4, 120, 87, 0.36)'
        : 'rgba(52, 211, 153, 0.32)',
      fillTop: light
        ? 'rgba(4, 120, 87, 0.22)'
        : 'rgba(52, 211, 153, 0.24)',
      fillBot: 'rgba(52, 211, 153, 0.0)',
      lineColor: light ? '#047857' : '#34d399',
      glowColor: light
        ? 'rgba(4, 120, 87, 0.28)'
        : 'rgba(52, 211, 153, 0.65)',
      beaconHalo: light
        ? 'rgba(4, 120, 87, 0.24)'
        : 'rgba(52, 211, 153, 0.32)',
    };

    const accentRgb = resolveLiveAccentRgb(screenRef.current, light);
    const rgbaAccent = (alpha: number) =>
      `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${alpha})`;

    const obdPalette: VoltageGraphThemePalette = {
      bandLow: 12.2,
      bandHigh: 14.5,
      bandFill: rgbaAccent(0.1),
      bandBorder: rgbaAccent(light ? 0.34 : 0.32),
      fillTop: rgbaAccent(light ? 0.22 : 0.24),
      fillBot: rgbaAccent(0.0),
      lineColor: accentRgb.hex,
      glowColor: rgbaAccent(light ? 0.28 : 0.68),
      beaconHalo: rgbaAccent(light ? 0.24 : 0.34),
    };

    ecuGraphRef.current?.draw(historyRef.current.ecu, ecuPalette, light, glow);
    obdGraphRef.current?.draw(
      historyRef.current.obd,
      obdPalette,
      light,
      glow,
      historyRef.current.ecu,
    );
  }, []);

  const renderGaugesNow = useCallback(() => {
    const cur = latestRef.current;
    const spring = springRef.current;

    ecuGaugeRef.current?.renderFrame({
      voltage: cur.ecuV !== null ? spring.ecuV : null,
      accentVar: cur.ecuAccentVar,
      bladeLightColor: cur.ecuBladeLight,
      displayText: cur.ecuV !== null ? cur.ecuV.toFixed(2) : '—',
      valueFillVar: cur.ecuValueFillVar,
      showValueGlow: cur.glowEnabled && cur.ecuV !== null,
    });

    obdGaugeRef.current?.renderFrame({
      voltage: cur.obdV !== null ? spring.obdV : null,
      accentVar: cur.obdAccentVar,
      bladeLightColor: cur.obdBladeLight,
      displayText: cur.obdV !== null ? cur.obdV.toFixed(1) : '—',
      valueFillVar: cur.obdValueFillVar,
      showValueGlow:
        cur.glowEnabled &&
        cur.obdV !== null &&
        (cur.obdLevel === 'warning' || cur.obdLevel === 'critical'),
    });
  }, []);

  const stopNeedleLoop = useCallback(() => {
    if (rafIdRef.current !== 0) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }
    lastTimeRef.current = 0;
  }, []);

  const startNeedleLoop = useCallback(() => {
    const cur = latestRef.current;
    const spring = springRef.current;

    // Immediately settle and stop rAF in nodata mode or reduced motion
    if (
      (cur.ecuV === null && cur.obdV === null) ||
      prefersReducedMotion()
    ) {
      stopNeedleLoop();
      spring.ecuV =
        cur.ecuV !== null
          ? clamp(cur.ecuV, VOLTMETER_MIN_V, VOLTMETER_MAX_V)
          : VOLTMETER_MIN_V;
      spring.velEcu = 0;
      spring.obdV =
        cur.obdV !== null
          ? clamp(cur.obdV, VOLTMETER_MIN_V, VOLTMETER_MAX_V)
          : VOLTMETER_MIN_V;
      spring.velObd = 0;
      renderGaugesNow();
      return;
    }

    const ecuTarget =
      cur.ecuV !== null
        ? clamp(cur.ecuV, VOLTMETER_MIN_V, VOLTMETER_MAX_V)
        : null;
    const obdTarget =
      cur.obdV !== null
        ? clamp(cur.obdV, VOLTMETER_MIN_V, VOLTMETER_MAX_V)
        : null;

    const ecuSettledNow =
      ecuTarget === null ||
      (Math.abs(ecuTarget - spring.ecuV) <= SPRING_POS_EPS &&
        Math.abs(spring.velEcu) <= SPRING_VEL_EPS);
    const obdSettledNow =
      obdTarget === null ||
      (Math.abs(obdTarget - spring.obdV) <= SPRING_POS_EPS &&
        Math.abs(spring.velObd) <= SPRING_VEL_EPS);

    if (ecuSettledNow && obdSettledNow) {
      stopNeedleLoop();
      if (ecuTarget !== null) {
        spring.ecuV = ecuTarget;
        spring.velEcu = 0;
      } else {
        spring.ecuV = VOLTMETER_MIN_V;
        spring.velEcu = 0;
      }
      if (obdTarget !== null) {
        spring.obdV = obdTarget;
        spring.velObd = 0;
      } else {
        spring.obdV = VOLTMETER_MIN_V;
        spring.velObd = 0;
      }
      renderGaugesNow();
      return;
    }

    if (rafIdRef.current !== 0) return;

    const tick = (now: number) => {
      if (!lastTimeRef.current) lastTimeRef.current = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTimeRef.current) / 1000));
      lastTimeRef.current = now;

      const state = latestRef.current;
      const sp = springRef.current;
      const stiffness = 68;
      const damping = 13.5;

      let ecuSettled = true;
      if (state.ecuV !== null) {
        const target = clamp(state.ecuV, VOLTMETER_MIN_V, VOLTMETER_MAX_V);
        const acc = (target - sp.ecuV) * stiffness - sp.velEcu * damping;
        sp.velEcu += acc * dt;
        sp.ecuV = clamp(sp.ecuV + sp.velEcu * dt, VOLTMETER_MIN_V, VOLTMETER_MAX_V);
        if (
          Math.abs(target - sp.ecuV) <= SPRING_POS_EPS &&
          Math.abs(sp.velEcu) <= SPRING_VEL_EPS
        ) {
          sp.ecuV = target;
          sp.velEcu = 0;
        } else {
          ecuSettled = false;
        }
      } else {
        sp.ecuV = VOLTMETER_MIN_V;
        sp.velEcu = 0;
      }

      let obdSettled = true;
      if (state.obdV !== null) {
        const target = clamp(state.obdV, VOLTMETER_MIN_V, VOLTMETER_MAX_V);
        const acc = (target - sp.obdV) * stiffness - sp.velObd * damping;
        sp.velObd += acc * dt;
        sp.obdV = clamp(sp.obdV + sp.velObd * dt, VOLTMETER_MIN_V, VOLTMETER_MAX_V);
        if (
          Math.abs(target - sp.obdV) <= SPRING_POS_EPS &&
          Math.abs(sp.velObd) <= SPRING_VEL_EPS
        ) {
          sp.obdV = target;
          sp.velObd = 0;
        } else {
          obdSettled = false;
        }
      } else {
        sp.obdV = VOLTMETER_MIN_V;
        sp.velObd = 0;
      }

      renderGaugesNow();

      if (ecuSettled && obdSettled) {
        rafIdRef.current = 0;
        lastTimeRef.current = 0;
      } else {
        rafIdRef.current = window.requestAnimationFrame(tick);
      }
    };

    lastTimeRef.current = 0;
    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [renderGaugesNow, stopNeedleLoop]);

  // Cancel any pending rAF on unmount
  useEffect(() => stopNeedleLoop, [stopNeedleLoop]);

  // Update history tip, trigger on-demand needle animation, and redraw Canvas on telemetry/theme/glow changes
  useEffect(() => {
    const h = historyRef.current;
    const nextEcu = ecuValid ? rawEcu : null;
    const nextObd = obdValid ? rawObd : null;

    if (nextEcu === null && nextObd === null) {
      h.initialized = false;
      h.ecu = Array<number | null>(HISTORY_POINTS).fill(null);
      h.obd = Array<number | null>(HISTORY_POINTS).fill(null);
    } else if (!h.initialized) {
      h.ecu = Array<number | null>(HISTORY_POINTS).fill(nextEcu);
      h.obd = Array<number | null>(HISTORY_POINTS).fill(nextObd);
      h.initialized = true;
    } else {
      h.ecu[h.ecu.length - 1] = nextEcu;
      h.obd[h.obd.length - 1] = nextObd;
    }

    startNeedleLoop();
    drawGraphs();
  }, [
    ecuValid,
    rawEcu,
    obdValid,
    rawObd,
    ecuStatus.level,
    obdStatus.level,
    resolvedTheme,
    accentTheme,
    glowEnabled,
    startNeedleLoop,
    drawGraphs,
  ]);

  // Advance 60-second rolling timeline 1x/sec ONLY while live voltage data is present
  const hasLiveVoltage = ecuValid || obdValid;
  useEffect(() => {
    if (!hasLiveVoltage) return;
    const id = window.setInterval(() => {
      const cur = latestRef.current;
      const h = historyRef.current;
      h.ecu.push(cur.ecuV);
      h.obd.push(cur.obdV);
      if (h.ecu.length > HISTORY_POINTS) h.ecu.shift();
      if (h.obd.length > HISTORY_POINTS) h.obd.shift();
      drawGraphs();
    }, SAMPLE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [hasLiveVoltage, drawGraphs]);

  // Delta optical track geometry (-0.5 V .. +0.5 V)
  const deltaText = delta !== null ? formatSignedDelta(delta, 2) : '—';
  const deltaPct =
    delta !== null ? clamp(((delta + 0.5) / 1.0) * 100, 2, 98) : 50;
  const deltaFillLeft =
    delta !== null && delta < 0 ? deltaPct : 50;
  const deltaFillWidth =
    delta !== null ? Math.abs(deltaPct - 50) : 0;

  const obdGraphCaption =
    obdMinusEcu !== null
      ? `ELM327 · дельта ${obdMinusEcu >= 0 ? '+' : '−'}${Math.abs(obdMinusEcu).toFixed(2)} В от ЭБУ`
      : isAccStandby && obdValid
        ? 'ELM327 · —'
        : 'ELM327 · нет данных';

  // Crank minimum optical track geometry (9.0 V .. 13.0 V)
  const crankText = crankValid ? rawCrank.toFixed(2) : '—';
  const crankPct = crankValid
    ? clamp(((rawCrank - 9.0) / 4.0) * 100, 2, 98)
    : 50;
  const crankTagPct = clamp(crankPct, 10, 90);
  const crankTone: 'ruby' | 'amber' | 'emerald' = !crankValid
    ? 'emerald'
    : rawCrank < 9.8
      ? 'ruby'
      : rawCrank < 10.2
        ? 'amber'
        : 'emerald';
  const crankHeroToneClass = !crankValid
    ? 'bat-hero-number--neutral'
    : rawCrank < 9.8
      ? 'bat-hero-number--ruby'
      : rawCrank < 10.1
        ? 'bat-hero-number--amber'
        : 'bat-hero-number--neutral';

  return (
    <div
      ref={screenRef}
      className="bat-screen"
      data-glow={glowEnabled ? 'true' : 'false'}
      aria-label="Экран АКБ и бортовой сети"
      data-testid="battery-screen"
    >
      {/* TOP ROW: ECU VOLTMETER + 60S GRAPH | OBD VOLTMETER + 60S GRAPH */}
      <section className="bat-top-grid">
        {/* CARD 1: БОРТСЕТЬ ПО ЭБУ */}
        <article className="bat-oem-card">
          <header className="bat-card-header">
            <div className="bat-card-title-wrap">
              <svg
                className="bat-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2" y="7" width="20" height="13" rx="2.5" />
                <path d="M6 7V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" />
                <path d="M14 7V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" />
                <path d="M6.5 13.5h3" />
                <path d="M14.5 13.5h3" />
                <path d="M16 12v3" />
              </svg>
              <h2 className="bat-card-title">
                Бортсеть по ЭБУ{pid('0142')}
              </h2>
            </div>
            <div className={statusPillClass(ecuStatus.level)}>
              <StatusPillIcon level={ecuStatus.level} />
              <span>{ecuStatus.label}</span>
            </div>
          </header>

          <div className="bat-voltmeter-split">
            <VoltmeterGauge3D
              ref={ecuGaugeRef}
              ariaLabel="Вольтметр бортсети по ЭБУ"
              centerLabel="ЭБУ · AMS"
              zones={ecuZones}
              initialDisplayText={ecuValid ? rawEcu.toFixed(2) : '—'}
              initialAccentVar={ecuAccent.accentVar}
              initialBladeLightColor={ecuAccent.bladeLightColor}
              initialValueFillVar={ecuValueFillVar}
              showValueGlow={ecuValid}
              glowEnabled={glowEnabled}
            />

            <LiveVoltageGraph
              ref={ecuGraphRef}
              ariaLabel="График стабильности напряжения ЭБУ за 60 секунд"
              caption="Коридор AMS: 12.5–14.8 В"
              testId="ecu-voltage-graph"
              onResize={drawGraphs}
            />
          </div>
        </article>

        {/* CARD 2: РАЗЪЁМ OBD */}
        <article className="bat-oem-card">
          <header className="bat-card-header">
            <div className="bat-card-title-wrap">
              <svg
                className="bat-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h11A2.5 2.5 0 0 1 20 8.5l-1 7A2.5 2.5 0 0 1 16.5 18h-9A2.5 2.5 0 0 1 5 15.5l-1-7z" />
                <path d="M8 10.5h.01M11 10.5h.01M14 10.5h.01M16.5 10.5h.01M8.5 14h.01M11.5 14h.01M14.5 14h.01" />
              </svg>
              <h2 className="bat-card-title">
                Разъём OBD{pid('ATRV')}
              </h2>
            </div>
            <div className={statusPillClass(obdStatus.level)}>
              <StatusPillIcon level={obdStatus.level} />
              <span>{obdStatus.label}</span>
            </div>
          </header>

          <div className="bat-voltmeter-split">
            <VoltmeterGauge3D
              ref={obdGaugeRef}
              ariaLabel="Вольтметр разъёма OBD"
              centerLabel="OBD-II"
              zones={obdZones}
              initialDisplayText={obdValid ? rawObd.toFixed(1) : '—'}
              initialAccentVar={obdAccent.accentVar}
              initialBladeLightColor={obdAccent.bladeLightColor}
              initialValueFillVar={obdValueFillVar}
              showValueGlow={
                obdValid &&
                (obdStatus.level === 'warning' || obdStatus.level === 'critical')
              }
              glowEnabled={glowEnabled}
            />

            <LiveVoltageGraph
              ref={obdGraphRef}
              ariaLabel="График стабильности напряжения на разъёме OBD за 60 секунд"
              caption={obdGraphCaption}
              testId="obd-voltage-graph"
              onResize={drawGraphs}
            />
          </div>
        </article>
      </section>

      {/* BOTTOM ROW: DELTA | CRANK MINIMUM */}
      <section className="bat-bottom-grid">
        {/* CARD 3: ДЕЛЬТА */}
        <article className="bat-oem-card">
          <header className="bat-card-header">
            <div className="bat-card-title-wrap">
              <svg
                className="bat-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7 5H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h2" />
                <path d="M17 5h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2" />
                <path d="M12.5 7.5L9.5 12h4.5l-2.5 4.5" />
              </svg>
              <h2 className="bat-card-title">
                Дельта{pid('0142 − ATRV')}
              </h2>
            </div>
          </header>

          <div className="bat-metric-body">
            <div className="bat-hero-readout">
              <span
                className={`bat-hero-number bat-tabular ${
                  delta !== null
                    ? 'bat-hero-number--cyan'
                    : 'bat-hero-number--neutral'
                }`}
              >
                {deltaText}
              </span>
              {delta !== null && <span className="bat-hero-unit">В</span>}
            </div>

            <div className="bat-scale-block">
              <div className="bat-scale-pin-row">
                {/* Reference +0.28 V Tag shown only when live delta is available */}
                {delta !== null && (
                  <span
                    className="bat-pin-tag bat-pin-tag--ref bat-tabular"
                    style={{ left: '78%' }}
                  >
                    +0.28 В
                  </span>
                )}
              </div>
              <div className="bat-optical-track">
                <div className="bat-track-ticks" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                  <span className="bat-mid" />
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                {delta !== null && (
                  <div
                    className="bat-track-fill"
                    style={{
                      left: `${deltaFillLeft.toFixed(2)}%`,
                      width: `${deltaFillWidth.toFixed(2)}%`,
                    }}
                  />
                )}
                {/* Reference +0.28V notch shown only with live delta */}
                {delta !== null && (
                  <div
                    className="bat-track-ref-notch"
                    style={{ left: '78%' }}
                    title="Эталон +0.28 В"
                  />
                )}
                {delta !== null && (
                  <div
                    className="bat-track-pin"
                    style={{
                      left: `${deltaPct.toFixed(2)}%`,
                      color: 'var(--bat-cyan)',
                    }}
                  />
                )}
              </div>
              <div className="bat-scale-labels bat-tabular">
                <span className="bat-left">-0.5 В</span>
                <span style={{ left: '50%' }}>0</span>
                <span className="bat-right">+0.5 В</span>
              </div>
            </div>

            <div className="bat-card-footer-note">Эталон: ~+0.28 В</div>
          </div>
        </article>

        {/* CARD 4: МИНИМУМ ЗА ПОЕЗДКУ / ПУСК */}
        <article className="bat-oem-card">
          <header className="bat-card-header">
            <div className="bat-card-title-wrap">
              <svg
                className="bat-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 14l3.5-3.5" />
                <path d="M4.6 18A9 9 0 1 1 19.4 18" />
                <circle cx="12" cy="14" r="1.4" fill="currentColor" />
              </svg>
              <h2 className="bat-card-title">Минимум за поездку / пуск</h2>
            </div>
          </header>

          <div className="bat-metric-body">
            <div className="bat-hero-readout">
              <span
                className={`bat-hero-number bat-tabular ${crankHeroToneClass}`}
              >
                {crankText}
              </span>
              {crankValid && <span className="bat-hero-unit">В</span>}
            </div>

            <div className="bat-scale-block">
              <div className="bat-scale-pin-row">
                {crankValid && (
                  <span
                    className={`bat-pin-tag bat-pin-tag--${crankTone} bat-tabular`}
                    style={{ left: `${crankTagPct.toFixed(2)}%` }}
                  >
                    {rawCrank.toFixed(2)} В
                  </span>
                )}
              </div>
              <div className="bat-optical-track">
                {/* Safe Starter Crank Zone: 10.2–11.2 V on 9–13 V scale => left: 30%, width: 25% */}
                <div
                  className="bat-track-zone"
                  style={{ left: '30%', width: '25%' }}
                />
                {crankValid && (
                  <div
                    className={`bat-track-pin bat-track-pin--${crankTone}`}
                    style={{
                      left: `${crankPct.toFixed(2)}%`,
                      color: `var(--bat-${crankTone})`,
                    }}
                  />
                )}
              </div>
              <div className="bat-scale-labels bat-tabular">
                <span className="bat-left">9</span>
                <span style={{ left: '30%' }}>10.2</span>
                <span style={{ left: '55%' }}>11.2</span>
                <span className="bat-right">13 В</span>
              </div>
            </div>

            <div className="bat-card-footer-note">Норма пуска: 10.2–11.2 В</div>
          </div>
        </article>
      </section>
    </div>
  );
});
