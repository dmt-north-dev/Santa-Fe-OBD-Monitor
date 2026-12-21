import { describe, expect, it } from 'vitest';
import {
  OVERSPEED_R_CENTER_WELL,
  OVERSPEED_R_OUTER_SCALE,
  createInitialOverspeedMotionOutput,
  createOverspeedMotionState,
  isOverspeedMotionActive,
  isReducedOverspeedSettled,
  overspeedCardFillOpacity,
  stepOverspeedMotion,
} from './overspeedMotion';

const DT = 1 / 60;
const TWO_PI = Math.PI * 2;

function step(
  state: ReturnType<typeof createOverspeedMotionState>,
  patch: Partial<Parameters<typeof stepOverspeedMotion>[1]>,
) {
  return stepOverspeedMotion(state, {
    dtSec: DT,
    level: 'overspeed',
    excessKmh: 20,
    reducedMotion: false,
    ...patch,
  });
}

function runUntil(
  state: ReturnType<typeof createOverspeedMotionState>,
  predicate: (out: ReturnType<typeof stepOverspeedMotion>) => boolean,
  patch: Partial<Parameters<typeof stepOverspeedMotion>[1]>,
  maxSteps = 600,
) {
  let out = step(state, patch);
  for (let i = 0; i < maxSteps && !predicate(out); i += 1) {
    out = step(state, patch);
  }
  return out;
}

describe('overspeedMotion', () => {
  it('starts instantly from phase 0 on the first overspeed frame', () => {
    const state = createOverspeedMotionState();
    const out = step(state, { excessKmh: 20 });

    expect(out.phase).toBe(0);
    expect(out.cyclePos).toBe(0);
    expect(out.cleanExitActive).toBe(false);
    expect(out.rRipple).toBeCloseTo(OVERSPEED_R_OUTER_SCALE, 5);
    expect(out.m).toBeGreaterThan(0);
    expect(isOverspeedMotionActive(out)).toBe(true);

    const next = step(state, { excessKmh: 20 });
    expect(next.phase).toBeGreaterThan(0);
    expect(next.phase).toBeLessThan(TWO_PI);
  });

  it('keeps phase continuous when excessKmh changes mid-overspeed', () => {
    const state = createOverspeedMotionState();
    let out = step(state, { excessKmh: 10 });
    for (let i = 0; i < 10; i += 1) {
      out = step(state, { excessKmh: 10 });
    }
    const prev = out;

    const next = step(state, { excessKmh: 30 });
    const delta = (next.phase - prev.phase + TWO_PI) % TWO_PI;
    const expected = (TWO_PI * next.freqHz * DT) % TWO_PI;

    expect(delta).toBeCloseTo(expected, 9);
    expect(next.phase).toBeGreaterThan(prev.phase);
    expect(Math.abs(next.rRipple - prev.rRipple)).toBeLessThan(6);
    expect(next.cyclePos).toBeGreaterThan(prev.cyclePos);
  });

  it('clean exit decays captured fill without launching a new wave', () => {
    const state = createOverspeedMotionState();
    const active = runUntil(
      state,
      (o) => o.coreRimAlpha > 0.2 && o.coreDeepAlpha > 0.08,
      { excessKmh: 25 },
    );
    expect(active.coreRimAlpha).toBeGreaterThan(0.2);
    expect(active.coreDeepAlpha).toBeGreaterThan(0.08);

    const capturedRim = active.coreRimAlpha;
    const capturedDeep = active.coreDeepAlpha;
    const phaseAtExit = active.phase;

    const firstExit = step(state, { level: 'none', excessKmh: 0 });
    expect(firstExit.cleanExitActive).toBe(true);
    expect(firstExit.waveIntensity).toBe(0);
    expect(firstExit.phase).toBe(phaseAtExit);
    expect(firstExit.coreRimAlpha).toBeCloseTo(capturedRim - DT / 0.4, 6);
    expect(firstExit.coreDeepAlpha).toBeCloseTo(capturedDeep - DT / 0.4, 6);
    expect(firstExit.coreRingAlpha).toBeCloseTo(
      Math.min(1, Math.max(firstExit.coreRimAlpha, firstExit.coreDeepAlpha) * 1.15),
      6,
    );

    let out = firstExit;
    let sawCleanExit = false;
    for (let i = 0; i < 60; i += 1) {
      out = step(state, { level: 'none', excessKmh: 0 });
      if (out.cleanExitActive) {
        sawCleanExit = true;
        expect(out.waveIntensity).toBe(0);
        expect(out.phase).toBe(phaseAtExit);
      }
    }
    expect(sawCleanExit).toBe(true);
    expect(out.cleanExitActive).toBe(false);
    expect(out.coreRimAlpha).toBe(0);
    expect(out.coreDeepAlpha).toBe(0);
    expect(out.coreRingAlpha).toBe(0);
    expect(out.masterM).toBe(0);
    expect(isOverspeedMotionActive(out)).toBe(false);
  });

  it('re-entry during clean exit restarts instantly from phase 0', () => {
    const state = createOverspeedMotionState();
    runUntil(state, (o) => o.coreRimAlpha > 0.2, { excessKmh: 25 });
    step(state, { level: 'none', excessKmh: 0 });
    const stateMidExit = step(state, { level: 'in_zone', excessKmh: 0 });
    expect(stateMidExit.cleanExitActive).toBe(true);

    const reEnter = step(state, { level: 'overspeed', excessKmh: 25 });
    expect(reEnter.phase).toBe(0);
    expect(reEnter.cyclePos).toBe(0);
    expect(reEnter.cleanExitActive).toBe(false);
  });

  it('grades depth and wave intensity for +5 / +14 / +24 km/h', () => {
    const results = [5, 14, 24].map((excessKmh) => {
      const state = createOverspeedMotionState();
      let out = step(state, { excessKmh });
      for (let i = 0; i < 8 * 60; i += 1) {
        out = step(state, { excessKmh });
      }
      const expectedS = Math.min(1, Math.max(0, (excessKmh - 1) / 21));
      expect(out.s).toBeCloseTo(expectedS, 3);
      expect(out.gradeRimScale).toBeCloseTo(0.55 + (0.96 - 0.55) * out.s, 6);
      expect(out.gradeDeepScale).toBeCloseTo(
        0.18 + (0.84 - 0.18) * Math.pow(out.s, 0.85),
        6,
      );
      expect(out.gradeWaveScale).toBeCloseTo(0.46 + (0.96 - 0.46) * out.s, 6);
      expect(out.freqHz).toBeLessThan(1);
      return out;
    });

    expect(results[0].gradeRimScale).toBeLessThan(results[1].gradeRimScale);
    expect(results[1].gradeRimScale).toBeLessThan(results[2].gradeRimScale);
    expect(results[0].gradeDeepScale).toBeLessThan(results[1].gradeDeepScale);
    expect(results[1].gradeDeepScale).toBeLessThan(results[2].gradeDeepScale);
    expect(results[0].gradeWaveScale).toBeLessThan(results[1].gradeWaveScale);
    expect(results[1].gradeWaveScale).toBeLessThan(results[2].gradeWaveScale);
    expect(results[0].s).toBeCloseTo(4 / 21, 2);
    expect(results[1].s).toBeCloseTo(13 / 21, 2);
    expect(results[2].s).toBeCloseTo(1, 2);
  });

  it('reduced motion renders a static fill fading over 150 ms without waves', () => {
    const state = createOverspeedMotionState();
    const first = step(state, {
      excessKmh: 24,
      reducedMotion: true,
      dtSec: 0.05,
    });
    expect(first.waveIntensity).toBe(0);
    expect(first.phase).toBe(0);
    expect(first.cyclePos).toBe(0);

    let out = first;
    for (let i = 0; i < 120; i += 1) {
      out = step(state, { excessKmh: 24, reducedMotion: true, dtSec: 0.05 });
    }
    expect(out.m).toBe(1);
    expect(out.waveIntensity).toBe(0);
    expect(out.cyclePos).toBe(0);
    expect(out.coreRimAlpha).toBeCloseTo(1 * 0.52 * out.gradeRimScale, 6);
    expect(out.coreDeepAlpha).toBeCloseTo(1 * 0.38 * out.gradeDeepScale, 6);
    expect(out.coreRingAlpha).toBeCloseTo(0.85, 6);

    const exitFirst = step(state, {
      level: 'none',
      excessKmh: 0,
      reducedMotion: true,
      dtSec: 0.05,
    });
    expect(exitFirst.waveIntensity).toBe(0);
    expect(exitFirst.cleanExitActive).toBe(false);
    expect(exitFirst.coreRimAlpha).toBeGreaterThan(0);
    expect(exitFirst.coreRimAlpha).toBeLessThan(out.coreRimAlpha);

    let exitOut = exitFirst;
    for (let i = 0; i < 4; i += 1) {
      exitOut = step(state, {
        level: 'none',
        excessKmh: 0,
        reducedMotion: true,
        dtSec: 0.05,
      });
    }
    expect(exitOut.m).toBe(0);
    expect(exitOut.coreRimAlpha).toBe(0);
    expect(exitOut.coreDeepAlpha).toBe(0);
    expect(exitOut.coreRingAlpha).toBe(0);
    expect(isOverspeedMotionActive(exitOut)).toBe(false);
  });

  it('reports when reduced-motion overspeed fill has settled so RAF loops can stop', () => {
    const state = createOverspeedMotionState();
    expect(isReducedOverspeedSettled(state, 0, 'none')).toBe(true);
    expect(isReducedOverspeedSettled(state, 0, 'in_zone')).toBe(true);

    let out = step(state, { excessKmh: 24, reducedMotion: true });
    expect(isReducedOverspeedSettled(state, 24, 'overspeed')).toBe(false);
    for (let i = 0; i < 600 && !isReducedOverspeedSettled(state, 24, 'overspeed'); i += 1) {
      out = step(state, { excessKmh: 24, reducedMotion: true });
    }
    expect(isReducedOverspeedSettled(state, 24, 'overspeed')).toBe(true);
    expect(out.masterM).toBe(1);
    expect(out.waveIntensity).toBe(0);

    expect(isReducedOverspeedSettled(state, 5, 'overspeed')).toBe(false);
    for (let i = 0; i < 600 && !isReducedOverspeedSettled(state, 5, 'overspeed'); i += 1) {
      out = step(state, { excessKmh: 5, reducedMotion: true });
    }
    expect(isReducedOverspeedSettled(state, 5, 'overspeed')).toBe(true);
    expect(out.s).toBeCloseTo(4 / 21, 2);

    expect(isReducedOverspeedSettled(state, 0, 'none')).toBe(false);
    for (let i = 0; i < 600 && !isReducedOverspeedSettled(state, 0, 'none'); i += 1) {
      out = step(state, { level: 'none', excessKmh: 0, reducedMotion: true });
    }
    expect(isReducedOverspeedSettled(state, 0, 'none')).toBe(true);
    expect(isOverspeedMotionActive(out)).toBe(false);
  });

  it('derives needle mix, blue dim and white blend from the envelope', () => {
    const smooth = (t: number) => {
      const x = Math.min(1, Math.max(0, t));
      return x * x * (3 - 2 * x);
    };
    const expectedWhite = (o: ReturnType<typeof stepOverspeedMotion>) =>
      smooth((Math.max(o.coreDeepAlpha, o.coreRimAlpha * 0.55) - 0.14) / 0.32);

    const state = createOverspeedMotionState();
    let out = step(state, { excessKmh: 14 });
    for (let i = 0; i < 120; i += 1) {
      out = step(state, { excessKmh: 14 });
    }
    expect(out.m).toBe(1);
    expect(out.needleRedMix).toBe(0);
    expect(out.blueDim).toBeCloseTo(0.62, 6);
    expect(out.tachoBlueDim).toBeCloseTo(0.78, 6);
    expect(out.whiteBlend).toBeCloseTo(expectedWhite(out), 6);

    let hot = step(state, { excessKmh: 24 });
    for (let i = 0; i < 120; i += 1) {
      hot = step(state, { excessKmh: 24 });
    }
    expect(hot.needleRedMix).toBeGreaterThan(0.99);
    expect(hot.blueDim).toBeCloseTo(0.62, 3);
    expect(hot.whiteBlend).toBeCloseTo(expectedWhite(hot), 6);
  });

  it('drives the card fill opacity from the pocket/rim pulse and fades out on exit', () => {
    expect(overspeedCardFillOpacity(createInitialOverspeedMotionOutput())).toBe(0);

    const state = createOverspeedMotionState();
    const inZone = step(state, { level: 'in_zone', excessKmh: 0 });
    expect(overspeedCardFillOpacity(inZone)).toBe(0);

    const peak = runUntil(
      state,
      (o) => overspeedCardFillOpacity(o) > 0.9,
      { excessKmh: 24 },
    );
    expect(overspeedCardFillOpacity(peak)).toBeCloseTo(
      Math.max(peak.coreDeepAlpha, peak.coreRimAlpha),
      6,
    );
    expect(overspeedCardFillOpacity(peak)).toBeLessThanOrEqual(1);

    const settledExit = runUntil(
      state,
      (o) => !isOverspeedMotionActive(o),
      { level: 'none', excessKmh: 0 },
    );
    expect(overspeedCardFillOpacity(settledExit)).toBe(0);
  });

  it('clamps oversized dt to keep integration stable', () => {
    const state = createOverspeedMotionState();
    const out = step(state, { dtSec: 10, excessKmh: 24 });
    expect(out.masterM).toBeLessThanOrEqual(0.05 / 0.38 + 1e-9);
    expect(out.phase).toBe(0);
    expect(createInitialOverspeedMotionOutput().rRipple).toBe(OVERSPEED_R_OUTER_SCALE);
    expect(OVERSPEED_R_CENTER_WELL).toBeLessThan(OVERSPEED_R_OUTER_SCALE);
  });
});
