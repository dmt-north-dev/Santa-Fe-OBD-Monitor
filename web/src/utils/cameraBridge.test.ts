import { afterEach, describe, expect, it } from 'vitest';
import {
  cameraDistanceBarFraction,
  DEFAULT_CAMERA_UI_STATE,
  formatCameraDirTypeLabel,
  formatCameraDistanceLabel,
  formatCameraSoundChannelLabel,
  formatCameraToleranceLabel,
  isAllowedCameraFeedUrl,
  isValidCameraSoundVolume,
  isValidCameraTolerance,
  parseCameraStateJson,
  readInitialCameraState,
  requestNativeCameraEnabled,
  requestNativeCameraHazardSoundEnabled,
  requestNativeCameraSoundChannel,
  requestNativeCameraSoundDuckMusic,
  requestNativeCameraSoundEnabled,
  requestNativeCameraSoundVolume,
  requestNativeCameraWarnWithoutOverspeed,
  requestNativeImportCameraDb,
  requestNativeCameraTolerance,
  requestNativePlayCameraSoundTest,
  sanitizeCameraSoundChannel,
  sanitizeCameraSoundVolume,
  sanitizeCameraTolerance,
} from './cameraBridge';

describe('cameraBridge', () => {
  it('parses full overspeed camera state JSON', () => {
    const raw = JSON.stringify({
      enabled: true,
      toleranceKmh: 15,
      floatingPillOverspeed: false,
      cameraSoundEnabled: false,
      hazardSoundEnabled: false,
      soundVolumePercent: 45,
      soundDuckMusic: true,
      soundChannel: 'bluetooth',
      warnWithoutOverspeed: false,
      feedUrl: 'https://feed.example/cameras.json',
      level: 'overspeed',
      cameraId: 1234,
      cameraType: 2,
      dirType: 2,
      speedLimitKmh: 60,
      currentSpeedKmh: 82,
      excessKmh: 22,
      distanceM: 180,
      isReverseRay: true,
      isPassed: true,
    });

    const parsed = parseCameraStateJson(raw);
    expect(parsed).toEqual({
      enabled: true,
      toleranceKmh: 15,
      floatingPillOverspeed: false,
      cameraSoundEnabled: false,
      hazardSoundEnabled: false,
      soundVolumePercent: 45,
      soundDuckMusic: true,
      soundChannel: 'bluetooth',
      warnWithoutOverspeed: false,
      feedUrl: 'https://feed.example/cameras.json',
      level: 'overspeed',
      cameraId: 1234,
      cameraType: 2,
      dirType: 2,
      speedLimitKmh: 60,
      currentSpeedKmh: 82,
      excessKmh: 22,
      distanceM: 180,
      isReverseRay: true,
      isPassed: true,
    });
  });

  it('parses inactive state with null fields and default settings', () => {
    const parsed = parseCameraStateJson(
      JSON.stringify({
        level: 'none',
        cameraId: null,
        cameraType: null,
        dirType: null,
        speedLimitKmh: null,
        currentSpeedKmh: null,
        excessKmh: 0,
        distanceM: null,
        isReverseRay: false,
      }),
    );
    expect(parsed).toEqual(DEFAULT_CAMERA_UI_STATE);
  });

  it('rejects malformed JSON and sanitizes unknown tolerance/level', () => {
    expect(parseCameraStateJson('')).toBeNull();
    expect(parseCameraStateJson('{broken')).toBeNull();
    expect(parseCameraStateJson('[]')).toBeNull();

    const parsed = parseCameraStateJson(
      JSON.stringify({
        level: 'bogus',
        toleranceKmh: 12,
        excessKmh: 30,
        enabled: 'yes',
      }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.level).toBe('none');
    expect(parsed?.toleranceKmh).toBe(10);
    expect(parsed?.excessKmh).toBe(0);
    expect(parsed?.enabled).toBe(true);
    expect(parsed?.floatingPillOverspeed).toBe(true);
    expect(parsed?.cameraSoundEnabled).toBe(true);
    expect(parsed?.hazardSoundEnabled).toBe(true);
    expect(parsed?.soundVolumePercent).toBe(70);
    expect(parsed?.soundDuckMusic).toBe(false);
    expect(parsed?.soundChannel).toBe('main');
    expect(parsed?.warnWithoutOverspeed).toBe(true);
  });

  it('sanitizes sound volume and channel', () => {
    for (const value of [0, 1, 70, 100]) {
      expect(isValidCameraSoundVolume(value)).toBe(true);
      expect(sanitizeCameraSoundVolume(value)).toBe(value);
    }
    for (const value of [-1, 101, 42.5, Number.NaN]) {
      expect(isValidCameraSoundVolume(value)).toBe(false);
      expect(sanitizeCameraSoundVolume(value)).toBe(70);
    }
    expect(isValidCameraSoundVolume('70' as unknown as number)).toBe(false);
    expect(sanitizeCameraSoundVolume('70')).toBe(70);
    expect(sanitizeCameraSoundChannel('main')).toBe('main');
    expect(sanitizeCameraSoundChannel('navigation')).toBe('navigation');
    expect(sanitizeCameraSoundChannel('alarm')).toBe('alarm');
    expect(sanitizeCameraSoundChannel('notification')).toBe('notification');
    expect(sanitizeCameraSoundChannel(' Bluetooth ')).toBe('bluetooth');
    expect(sanitizeCameraSoundChannel('speaker')).toBe('main');
    expect(sanitizeCameraSoundChannel('hdmi')).toBe('main');
    expect(sanitizeCameraSoundChannel(2)).toBe('main');
    expect(formatCameraSoundChannelLabel('main')).toBe('Основной');
    expect(formatCameraSoundChannelLabel('navigation')).toBe('Навигация');
    expect(formatCameraSoundChannelLabel('alarm')).toBe('Будильник');
    expect(formatCameraSoundChannelLabel('notification')).toBe('Уведомления');
    expect(formatCameraSoundChannelLabel('bluetooth')).toBe('Bluetooth');

    const parsed = parseCameraStateJson(
      JSON.stringify({
        soundVolumePercent: 250,
        soundChannel: 'hdmi',
        cameraSoundEnabled: false,
      }),
    );
    expect(parsed?.soundVolumePercent).toBe(70);
    expect(parsed?.soundChannel).toBe('main');
    expect(parsed?.cameraSoundEnabled).toBe(false);
  });

  it('keeps excess only for overspeed level and clamps negatives', () => {
    const inZone = parseCameraStateJson(
      JSON.stringify({ level: 'in_zone', excessKmh: 12 }),
    );
    expect(inZone?.excessKmh).toBe(0);
    const overspeed = parseCameraStateJson(
      JSON.stringify({ level: 'overspeed', excessKmh: -5 }),
    );
    expect(overspeed?.excessKmh).toBe(0);
    const overspeedOk = parseCameraStateJson(
      JSON.stringify({ level: 'overspeed', excessKmh: 14.6 }),
    );
    expect(overspeedOk?.excessKmh).toBe(15);
  });

  it('accepts only 0/10/15/20 tolerances', () => {
    for (const value of [0, 10, 15, 20]) {
      expect(isValidCameraTolerance(value)).toBe(true);
      expect(sanitizeCameraTolerance(value)).toBe(value);
    }
    for (const value of [-5, 5, 12, 25, Number.NaN]) {
      expect(isValidCameraTolerance(value)).toBe(false);
      expect(sanitizeCameraTolerance(value)).toBe(10);
    }
    expect(sanitizeCameraTolerance('15')).toBe(10);
  });

  it('allows https and loopback http feed urls only', () => {
    expect(isAllowedCameraFeedUrl('https://feed.example/cameras.json')).toBe(true);
    expect(isAllowedCameraFeedUrl('  https://feed.example/cameras.json  ')).toBe(true);
    expect(isAllowedCameraFeedUrl('http://127.0.0.1:8080/cameras.json')).toBe(true);
    expect(isAllowedCameraFeedUrl('http://localhost:8080/cameras.json')).toBe(true);
    expect(isAllowedCameraFeedUrl('http://feed.example/cameras.json')).toBe(false);
    expect(isAllowedCameraFeedUrl('ftp://feed.example/cameras.json')).toBe(false);
    expect(isAllowedCameraFeedUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedCameraFeedUrl('not a url')).toBe(false);
    expect(isAllowedCameraFeedUrl('')).toBe(false);
    expect(isAllowedCameraFeedUrl('   ')).toBe(false);
  });

  it('formats tolerance and direction labels', () => {
    expect(formatCameraToleranceLabel(0)).toBe('0');
    expect(formatCameraToleranceLabel(10)).toBe('+10');
    expect(formatCameraToleranceLabel(15)).toBe('+15');
    expect(formatCameraToleranceLabel(20)).toBe('+20');
    expect(formatCameraToleranceLabel(7)).toBe('+10');
    expect(formatCameraDirTypeLabel(0)).toBe('Круговая зона');
    expect(formatCameraDirTypeLabel(1)).toBe('В лоб');
    expect(formatCameraDirTypeLabel(2)).toBe('Двусторонняя');
    expect(formatCameraDirTypeLabel(3)).toBe('В спину');
    expect(formatCameraDirTypeLabel(4)).toBe('Спереди и сзади');
    expect(formatCameraDirTypeLabel(null)).toBe('—');
  });

  it('formats camera distance labels rounded to 10 m with direction prefix', () => {
    expect(formatCameraDistanceLabel(null, false)).toBe('');
    expect(formatCameraDistanceLabel(210, false)).toBe('до камеры 210 м');
    expect(formatCameraDistanceLabel(214, false)).toBe('до камеры 210 м');
    expect(formatCameraDistanceLabel(216, false)).toBe('до камеры 220 м');
    expect(formatCameraDistanceLabel(4, false)).toBe('до камеры 10 м');
    expect(formatCameraDistanceLabel(0, true)).toBe('от камеры 10 м');
    expect(formatCameraDistanceLabel(45, true)).toBe('от камеры 50 м');
    expect(formatCameraDistanceLabel(-30, false)).toBe('до камеры 10 м');
    expect(formatCameraDistanceLabel(Number.NaN, false)).toBe('');
  });

  it('falls back to defaults when native bridge is absent', () => {
    expect(readInitialCameraState()).toEqual(DEFAULT_CAMERA_UI_STATE);
    expect(requestNativeCameraEnabled(true)).toBe(false);
    expect(requestNativeCameraTolerance(15)).toBe(false);
    expect(requestNativeCameraTolerance(12)).toBe(false);
    expect(requestNativeCameraSoundEnabled(true)).toBe(false);
    expect(requestNativeCameraHazardSoundEnabled(true)).toBe(false);
    expect(requestNativeCameraSoundVolume(50)).toBe(false);
    expect(requestNativeCameraSoundDuckMusic(true)).toBe(false);
    expect(requestNativeCameraSoundChannel('alarm')).toBe(false);
    expect(requestNativeCameraWarnWithoutOverspeed(false)).toBe(false);
    expect(requestNativePlayCameraSoundTest('overspeed')).toBe(false);
    expect(requestNativeImportCameraDb()).toBe(false);
  });

  it('rejects invalid sound volume before touching native bridge', () => {
    expect(requestNativeCameraSoundVolume(-1)).toBe(false);
    expect(requestNativeCameraSoundVolume(101)).toBe(false);
    expect(requestNativeCameraSoundVolume(42.5)).toBe(false);
  });

  describe('with native bridge mocked', () => {
    const globals = globalThis as unknown as Record<string, unknown>;

    afterEach(() => {
      delete globals.__SANTA_FE_NATIVE__;
    });

    function installBridge(overrides: Record<string, unknown> = {}) {
      const calls: Array<[string, unknown]> = [];
      const record = (name: string, result: unknown) => (...args: unknown[]) => {
        calls.push([name, args]);
        return result;
      };
      globals.__SANTA_FE_NATIVE__ = {
        connect: record('connect', true),
        disconnect: record('disconnect', true),
        write: record('write', true),
        readUntilPrompt: record('readUntilPrompt', true),
        setCameraSoundEnabled: record('setCameraSoundEnabled', true),
        setCameraHazardSoundEnabled: record('setCameraHazardSoundEnabled', true),
        setCameraSoundVolume: record('setCameraSoundVolume', true),
        setCameraSoundDuckMusic: record('setCameraSoundDuckMusic', true),
        setCameraSoundChannel: record('setCameraSoundChannel', true),
        setCameraWarnWithoutOverspeed: record('setCameraWarnWithoutOverspeed', true),
        playCameraSoundTest: record('playCameraSoundTest', true),
        ...overrides,
      };
      return calls;
    }

    it('forwards sound settings to native hooks', () => {
      const calls = installBridge();
      expect(requestNativeCameraSoundEnabled(false)).toBe(true);
      expect(requestNativeCameraHazardSoundEnabled(false)).toBe(true);
      expect(requestNativeCameraSoundVolume(55)).toBe(true);
      expect(requestNativeCameraSoundDuckMusic(true)).toBe(true);
      expect(requestNativeCameraSoundChannel('bluetooth')).toBe(true);
      expect(requestNativeCameraWarnWithoutOverspeed(false)).toBe(true);
      expect(requestNativePlayCameraSoundTest('hazard')).toBe(true);
      expect(calls).toEqual([
        ['setCameraSoundEnabled', [false]],
        ['setCameraHazardSoundEnabled', [false]],
        ['setCameraSoundVolume', [55]],
        ['setCameraSoundDuckMusic', [true]],
        ['setCameraSoundChannel', ['bluetooth']],
        ['setCameraWarnWithoutOverspeed', [false]],
        ['playCameraSoundTest', ['hazard']],
      ]);
    });

    it('does not call volume hook for out-of-range values', () => {
      const calls = installBridge();
      expect(requestNativeCameraSoundVolume(101)).toBe(false);
      expect(requestNativeCameraSoundVolume(Number.NaN)).toBe(false);
      expect(calls).toEqual([]);
    });
  });
});

describe('cameraDistanceBarFraction', () => {
  it('matches native distance-bar fill for the preview pill', () => {
    expect(cameraDistanceBarFraction(210, 450)).toBeCloseTo(1 - 210 / 450, 5);
    expect(cameraDistanceBarFraction(0, 450)).toBe(1);
    expect(cameraDistanceBarFraction(450, 450)).toBe(0);
    expect(cameraDistanceBarFraction(600, 450)).toBe(0);
    expect(cameraDistanceBarFraction(-20, 450)).toBe(1);
  });

  it('returns zero for missing or invalid distances', () => {
    expect(cameraDistanceBarFraction(null, 450)).toBe(0);
    expect(cameraDistanceBarFraction(210, null)).toBe(0);
    expect(cameraDistanceBarFraction(210, 0)).toBe(0);
    expect(cameraDistanceBarFraction(210, -10)).toBe(0);
    expect(cameraDistanceBarFraction(Number.NaN, 450)).toBe(0);
  });
});
