export type OverspeedAlertLevel = 'none' | 'in_zone' | 'overspeed';

export const OVERSPEED_R_OUTER_SCALE = 188;
export const OVERSPEED_R_CENTER_WELL = 95;

const TWO_PI = Math.PI * 2;
const TAU_S = 0.35;
const ENTER_SEC = 0.38;
const EXIT_SEC = 0.45;
const REDUCED_ENTER_SEC = 0.15;
const REDUCED_EXIT_SEC = 0.15;
const CLEAN_EXIT_SEC = 0.40;
const WAVE_END = 0.58;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv;
}

export interface OverspeedMotionState {
  s: number;
  masterM: number;
  phase: number;
  prevOverspeed: boolean;
  cleanExitActive: boolean;
  cleanExitRim: number;
  cleanExitDeep: number;
  lastCoreRim: number;
  lastCoreDeep: number;
  lastExcessKmh: number;
}

export interface OverspeedMotionInput {
  dtSec: number;
  level: OverspeedAlertLevel;
  excessKmh: number;
  reducedMotion?: boolean;
  outerRadius?: number;
  centerWellRadius?: number;
}

export interface OverspeedMotionOutput {
  s: number;
  masterM: number;
  m: number;
  phase: number;
  cyclePos: number;
  freqHz: number;
  rRipple: number;
  waveIntensity: number;
  coreRimAlpha: number;
  coreDeepAlpha: number;
  coreRingAlpha: number;
  cleanExitActive: boolean;
  gradeRimScale: number;
  gradeDeepScale: number;
  gradeWaveScale: number;
  needleRedMix: number;
  blueDim: number;
  tachoBlueDim: number;
  whiteBlend: number;
}

// @guardian-allow-mock reason: "Pure initial state factory for overspeed animation state machine"
export function createOverspeedMotionState(): OverspeedMotionState {
  return {
    s: 0,
    masterM: 0,
    phase: 0,
    prevOverspeed: false,
    cleanExitActive: false,
    cleanExitRim: 0,
    cleanExitDeep: 0,
    lastCoreRim: 0,
    lastCoreDeep: 0,
    lastExcessKmh: 0,
  };
}

export function createInitialOverspeedMotionOutput(): OverspeedMotionOutput {
  return {
    s: 0,
    masterM: 0,
    m: 0,
    phase: 0,
    cyclePos: 0,
    freqHz: 0.52,
    rRipple: OVERSPEED_R_OUTER_SCALE,
    waveIntensity: 0,
    coreRimAlpha: 0,
    coreDeepAlpha: 0,
    coreRingAlpha: 0,
    cleanExitActive: false,
    gradeRimScale: 0.55,
    gradeDeepScale: 0.18,
    gradeWaveScale: 0.46,
    needleRedMix: 0,
    blueDim: 1,
    tachoBlueDim: 1,
    whiteBlend: 0,
  };
}

export function isOverspeedMotionActive(output: OverspeedMotionOutput): boolean {
  return output.masterM > 0.001 || output.cleanExitActive || output.m > 0.001;
}

export function isReducedOverspeedSettled(
  state: OverspeedMotionState,
  excessKmh: number,
  level: OverspeedAlertLevel,
): boolean {
  const safeExcess = Number.isFinite(excessKmh) ? Math.max(0, excessKmh) : 0;
  const sTarget = level === 'overspeed' ? clamp01((safeExcess - 1) / 21) : 0;
  if (Math.abs(state.s - sTarget) > 0.005) return false;
  return level === 'overspeed' ? state.masterM >= 1 : state.masterM <= 0;
}

export function overspeedCardFillOpacity(output: OverspeedMotionOutput): number {
  return clamp01(Math.max(output.coreDeepAlpha, output.coreRimAlpha));
}

export function stepOverspeedMotion(
  state: OverspeedMotionState,
  input: OverspeedMotionInput,
): OverspeedMotionOutput {
  const dt = clamp(Number.isFinite(input.dtSec) ? input.dtSec : 0.001, 0.001, 0.05);
  const reducedMotion = Boolean(input.reducedMotion);
  const overspeed = input.level === 'overspeed';
  const excessKmh = Number.isFinite(input.excessKmh) ? input.excessKmh : 0;
  const outerRadius = input.outerRadius ?? OVERSPEED_R_OUTER_SCALE;
  const centerWellRadius = input.centerWellRadius ?? OVERSPEED_R_CENTER_WELL;

  const entering = overspeed && !state.prevOverspeed;
  const exiting = !overspeed && state.prevOverspeed;

  if (entering) {
    state.phase = 0;
    state.cleanExitActive = false;
  }
  if (exiting && !reducedMotion) {
    if (state.lastCoreRim > 0.001 || state.lastCoreDeep > 0.001) {
      state.cleanExitActive = true;
      state.cleanExitRim = state.lastCoreRim;
      state.cleanExitDeep = state.lastCoreDeep;
    } else {
      state.cleanExitActive = false;
      state.cleanExitRim = 0;
      state.cleanExitDeep = 0;
    }
  }
  if (reducedMotion) {
    state.cleanExitActive = false;
  }

  const sTarget = overspeed ? clamp01((excessKmh - 1) / 21) : 0;
  state.s += (sTarget - state.s) * (1 - Math.exp(-dt / TAU_S));

  const targetM = overspeed ? 1 : 0;
  if (targetM > state.masterM) {
    const duration = reducedMotion ? REDUCED_ENTER_SEC : ENTER_SEC;
    state.masterM = Math.min(1, state.masterM + dt / duration);
  } else if (targetM < state.masterM) {
    const duration = reducedMotion ? REDUCED_EXIT_SEC : EXIT_SEC;
    state.masterM = Math.max(0, state.masterM - dt / duration);
  }
  const m =
    targetM > state.masterM
      ? easeOutCubic(state.masterM)
      : smoothstep(state.masterM);

  const freqHz = 0.52 + 0.38 * state.s;
  if (overspeed && !entering && !reducedMotion) {
    state.phase = (state.phase + TWO_PI * freqHz * dt) % TWO_PI;
  }
  const cyclePos = state.phase / TWO_PI;

  const gradeRimScale = lerp(0.55, 0.96, state.s);
  const gradeDeepScale = lerp(0.18, 0.84, Math.pow(state.s, 0.85));
  const gradeWaveScale = lerp(0.46, 0.96, state.s);

  const waveU = clamp01(cyclePos / WAVE_END);
  const waveEased = 1 - Math.pow(1 - waveU, 2);
  const rRipple = lerp(outerRadius, centerWellRadius, waveEased);
  const fadeIn = smoothstep(cyclePos / 0.10);
  const fadeOut = cyclePos <= WAVE_END ? 1 : 1 - smoothstep((cyclePos - WAVE_END) / 0.06);

  let rimWave = 0;
  if (cyclePos >= 0.35 && cyclePos < 0.56) {
    rimWave = smoothstep((cyclePos - 0.35) / 0.21);
  } else if (cyclePos >= 0.56 && cyclePos < 0.94) {
    rimWave = 1 - smoothstep((cyclePos - 0.56) / 0.38);
  }

  let deepWave = 0;
  if (cyclePos >= 0.43 && cyclePos < 0.60) {
    deepWave = smoothstep((cyclePos - 0.43) / 0.17);
  } else if (cyclePos >= 0.60 && cyclePos < 0.87) {
    deepWave = 1 - smoothstep((cyclePos - 0.60) / 0.27);
  }

  let waveIntensity = 0;
  let coreRimAlpha = 0;
  let coreDeepAlpha = 0;
  let coreRingAlpha = 0;

  if (reducedMotion) {
    coreRimAlpha = m * 0.52 * gradeRimScale;
    coreDeepAlpha = m * 0.38 * gradeDeepScale;
    coreRingAlpha = m * 0.85;
    state.lastCoreRim = coreRimAlpha;
    state.lastCoreDeep = coreDeepAlpha;
  } else if (overspeed) {
    waveIntensity = m * fadeIn * fadeOut * gradeWaveScale;
    coreRimAlpha = m * rimWave * gradeRimScale;
    coreDeepAlpha = m * deepWave * gradeDeepScale;
    coreRingAlpha = m * (0.32 + 0.66 * rimWave);
    state.lastCoreRim = coreRimAlpha;
    state.lastCoreDeep = coreDeepAlpha;
  } else if (state.cleanExitActive) {
    state.cleanExitRim = Math.max(0, state.cleanExitRim - dt / CLEAN_EXIT_SEC);
    state.cleanExitDeep = Math.max(0, state.cleanExitDeep - dt / CLEAN_EXIT_SEC);
    if (state.cleanExitRim <= 0.001 && state.cleanExitDeep <= 0.001) {
      state.cleanExitActive = false;
      state.cleanExitRim = 0;
      state.cleanExitDeep = 0;
    } else {
      coreRimAlpha = state.cleanExitRim;
      coreDeepAlpha = state.cleanExitDeep;
      coreRingAlpha = clamp01(Math.max(coreRimAlpha, coreDeepAlpha) * 1.15);
    }
  }

  if (overspeed) {
    state.lastExcessKmh = excessKmh;
  }
  const excessForMix = overspeed
    ? excessKmh
    : state.cleanExitActive
      ? state.lastExcessKmh
      : excessKmh;

  const needleRedMix = m * clamp01((excessForMix - 14) / 8);
  const blueDim = 1 - 0.38 * m;
  const tachoBlueDim = 1 - 0.22 * m;
  const whiteBlend = smoothstep(
    (Math.max(coreDeepAlpha, coreRimAlpha * 0.55) - 0.14) / 0.32,
  );

  state.prevOverspeed = overspeed;

  return {
    s: state.s,
    masterM: state.masterM,
    m,
    phase: state.phase,
    cyclePos,
    freqHz,
    rRipple,
    waveIntensity,
    coreRimAlpha,
    coreDeepAlpha,
    coreRingAlpha,
    cleanExitActive: state.cleanExitActive,
    gradeRimScale,
    gradeDeepScale,
    gradeWaveScale,
    needleRedMix,
    blueDim,
    tachoBlueDim,
    whiteBlend,
  };
}
