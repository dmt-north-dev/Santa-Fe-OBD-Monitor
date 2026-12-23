import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFloatingPillPayload,
  createFloatingPillDispatcher,
  playAlertChime,
  resolvePillTemps,
  type FloatingPillPayload,
} from './floatingPillBridge';
import {
  DEFAULT_ENGINE_HOURS,
  DEFAULT_SETTINGS,
  EMPTY_ECU_TELEMETRY,
} from './telemetry';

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

describe('floatingPillBridge live payload & availability', () => {
  it('resolvePillTemps returns null for unavailable channels instead of fake 0°', () => {
    expect(resolvePillTemps(true, 0, 0, {})).toEqual({
      coolantTempC: null,
      atfTempC: null,
    });
    expect(resolvePillTemps(true, 88.6, 0, { coolantTempC: true, atfTempC: false })).toEqual({
      coolantTempC: 89,
      atfTempC: null,
    });
    expect(resolvePillTemps(true, 0, 74.2, { coolantTempC: false, atfTempC: true })).toEqual({
      coolantTempC: null,
      atfTempC: 74,
    });
    expect(resolvePillTemps(true, 0, 0, { coolantTempC: true, atfTempC: true })).toEqual({
      coolantTempC: 0,
      atfTempC: 0,
    });
  });

  it('buildFloatingPillPayload rounds hours, checks availability, and escalates alerts', () => {
    const payload = buildFloatingPillPayload({
      settings: {
        ...DEFAULT_SETTINGS,
        floatingPillEnabled: true,
        floatingPillContentMode: 'mix',
        floatingPillAlertEscalation: true,
      },
      resolvedTheme: 'dark',
      accentHex: '#38BDF8',
      accentOnSolidHex: '#071520',
      engineHours: {
        ...DEFAULT_ENGINE_HOURS,
        currentHours: 215.46,
        limitHours: 250,
      },
      telemetry: {
        ...EMPTY_ECU_TELEMETRY,
        rpm: 920,
        coolantTempC: 89.4,
        atfTempC: 0,
        availableFields: {
          rpm: true,
          coolantTempC: true,
          atfTempC: false,
        },
      },
      isEcuLive: true,
      pillAlert: {
        id: 'coolant',
        level: 'warn',
        label: 'ОЖ 104 °C',
        targetTab: 'engine',
        tabCaption: 'Двигатель',
      },
      warmupBannerText: 'ДВС прогрет · 75 °C',
    });

    expect(payload.hours).toBe(215.5);
    expect(payload.limit).toBe(250);
    expect(payload.resourceStatus).toBe('warn');
    expect(payload.recording).toBe(true);
    expect(payload.coolantTempC).toBe(89);
    expect(payload.atfTempC).toBeNull();
    expect(payload.alertLevel).toBe('warn');
    expect(payload.alertLabel).toBe('ОЖ 104 °C');
    expect(payload.infoBannerText).toBe('ДВС прогрет · 75 °C');
  });

  it('createFloatingPillDispatcher deduplicates unchanged payloads and supports forced refresh', () => {
    const sent: string[] = [];
    const sendJson = vi.fn((json: string) => {
      sent.push(json);
      return true;
    });
    const dispatcher = createFloatingPillDispatcher(sendJson);

    const base: FloatingPillPayload = buildFloatingPillPayload({
      settings: DEFAULT_SETTINGS,
      resolvedTheme: 'dark',
      accentHex: '#38BDF8',
      accentOnSolidHex: '#071520',
      engineHours: { ...DEFAULT_ENGINE_HOURS, currentHours: 10.1 },
      telemetry: {
        ...EMPTY_ECU_TELEMETRY,
        rpm: 800,
        coolantTempC: 80,
        availableFields: { rpm: true, coolantTempC: true },
      },
      isEcuLive: true,
      pillAlert: null,
      warmupBannerText: '',
    });

    expect(dispatcher.dispatch(base)).toBe(true);
    expect(dispatcher.dispatch({ ...base })).toBe(false);
    expect(sent).toHaveLength(1);

    expect(dispatcher.dispatch({ ...base, hours: 10.2 })).toBe(true);
    expect(sent).toHaveLength(2);

    expect(dispatcher.dispatch({ ...base, hours: 10.2, coolantTempC: 81 })).toBe(true);
    expect(sent).toHaveLength(3);

    expect(dispatcher.dispatch({ ...base, hours: 10.2, coolantTempC: 81 }, { force: true })).toBe(
      true,
    );
    expect(sent).toHaveLength(4);
  });
});
