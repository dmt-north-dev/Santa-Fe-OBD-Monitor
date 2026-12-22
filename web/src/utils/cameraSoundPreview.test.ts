import { afterEach, describe, expect, it } from 'vitest';
import {
  getCameraSoundPreviewPattern,
  playCameraSoundPreview,
  previewVolumePercent,
} from './cameraSoundPreview';

describe('cameraSoundPreview', () => {
  const globals = globalThis as unknown as Record<string, unknown>;

  afterEach(() => {
    delete globals.AudioContext;
  });

  it('maps test scenarios to synthesized cue patterns', () => {
    expect(getCameraSoundPreviewPattern('test')).toEqual([
      { freqHz: 698.46, durationMs: 180 },
    ]);
    expect(getCameraSoundPreviewPattern('camera_in_zone')).toEqual([
      { freqHz: 880, durationMs: 150 },
    ]);
    expect(getCameraSoundPreviewPattern('overspeed')).toEqual([
      { freqHz: 1046.5, durationMs: 120 },
      { freqHz: 0, durationMs: 60 },
      { freqHz: 1046.5, durationMs: 120 },
      { freqHz: 0, durationMs: 60 },
      { freqHz: 1046.5, durationMs: 140 },
    ]);
    expect(getCameraSoundPreviewPattern('hazard')).toEqual([
      { freqHz: 659.25, durationMs: 140 },
      { freqHz: 0, durationMs: 40 },
      { freqHz: 523.25, durationMs: 200 },
    ]);
  });

  it('returns false when audio is unavailable or volume is zero', () => {
    expect(playCameraSoundPreview('test', 70)).toBe(false);
    globals.AudioContext = class {
      createGain() {
        throw new Error('should not be used');
      }
    };
    expect(playCameraSoundPreview('test', 0)).toBe(false);
  });

  it('synthesizes two oscillators per audible segment with master volume', () => {
    const events: Array<[string, number]> = [];
    const gains: Array<{ gain: FakeParam }> = [];
    let closed = false;

    class FakeParam {
      value = 0;
      setValueAtTime(v: number) {
        events.push(['set', v]);
      }
      linearRampToValueAtTime() {}
      exponentialRampToValueAtTime() {}
    }

    class FakeGain {
      gain = new FakeParam();
      connect() {}
    }

    class FakeOscillator {
      type = '';
      frequency = new FakeParam();
      connect() {}
      start(t: number) {
        events.push(['start', t]);
      }
      stop(t: number) {
        events.push(['stop', t]);
      }
    }

    globals.AudioContext = class {
      currentTime = 1;
      destination = {};
      createGain() {
        const gain = new FakeGain();
        gains.push(gain);
        return gain;
      }
      createOscillator() {
        return new FakeOscillator();
      }
      close() {
        closed = true;
      }
    };

    expect(playCameraSoundPreview('hazard', 70)).toBe(true);
    expect(events.filter(([kind]) => kind === 'start')).toHaveLength(4);
    expect(events.filter(([kind]) => kind === 'stop')).toHaveLength(4);
    expect(closed).toBe(false);
    expect(gains[0]?.gain.value).toBeCloseTo(0.9 * 0.9);
  });

  it('boosts hazard preview volume above the shared level and clamps at 100', () => {
    expect(previewVolumePercent('hazard', 70)).toBe(90);
    expect(previewVolumePercent('hazard', 90)).toBe(100);
    expect(previewVolumePercent('hazard', 0)).toBe(0);
    expect(previewVolumePercent('test', 70)).toBe(70);
    expect(previewVolumePercent('camera_in_zone', 70)).toBe(70);
    expect(previewVolumePercent('overspeed', 70)).toBe(70);
  });
});
