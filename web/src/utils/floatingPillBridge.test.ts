import { afterEach, describe, expect, it } from 'vitest';
import { playAlertChime } from './floatingPillBridge';

describe('floatingPillBridge alert chime', () => {
  const globals = globalThis as unknown as Record<string, unknown>;

  afterEach(() => {
    delete globals.window;
  });

  it('plays the fallback chime louder with a sustained tone before release', () => {
    const events: Array<[string, number, number]> = [];
    const gains: Array<{ gain: FakeParam }> = [];

    class FakeParam {
      value = 0;
      setValueAtTime(v: number, t = 0) {
        events.push(['set', v, t]);
      }
      linearRampToValueAtTime(v: number, t: number) {
        events.push(['linear', v, t]);
      }
      exponentialRampToValueAtTime(v: number, t: number) {
        events.push(['exp', v, t]);
      }
    }

    class FakeGain {
      gain = new FakeParam();
      constructor() {
        gains.push(this);
      }
      connect() {}
    }

    class FakeOscillator {
      type = '';
      frequency = new FakeParam();
      connect() {}
      start(t: number) {
        events.push(['start', t, 0]);
      }
      stop(t: number) {
        events.push(['stop', t, 0]);
      }
    }

    globals.window = {
      AudioContext: class {
        currentTime = 1;
        destination = {};
        createGain() {
          return new FakeGain();
        }
        createOscillator() {
          return new FakeOscillator();
        }
      },
    };

    playAlertChime('warn');

    expect(gains[0]?.gain.value).toBeCloseTo(0.9);
    expect(gains[2]?.gain.value).toBeCloseTo(0.78);
    expect(gains[3]?.gain.value).toBeCloseTo(0.22);

    const sustainStart = events.find(([kind, value]) => kind === 'set' && value === 1);
    expect(sustainStart?.[2]).toBeCloseTo(1.01 + 0.26 * 0.5);

    const release = events.find(([kind]) => kind === 'exp');
    expect(release?.[1]).toBeCloseTo(Math.exp(-1.7));
    expect(release?.[2]).toBeCloseTo(1.01 + 0.26);
  });
});
