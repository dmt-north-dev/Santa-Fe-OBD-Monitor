import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GPS_UI_STATE,
  formatAccuracyLabel,
  formatCourseLabel,
  formatFixAgeLabel,
  formatGpsPillLabel,
  parseGpsStatusJson,
} from './gpsBridge';

describe('gpsBridge', () => {
  it('parses full fixed GPS and cameraDb snapshot cleanly', () => {
    const raw = JSON.stringify({
      status: 'fixed',
      permissionGranted: true,
      fineLocationGranted: true,
      providerEnabled: true,
      accuracyM: 6.4,
      courseDeg: null,
      provider: 'gps',
      satellitesUsed: 11,
      satellitesInView: 15,
      fixAgeMs: 420,
      isStale: false,
      isPoorAccuracy: false,
      cameraDb: {
        state: 'ready',
        cameraCount: 12450,
        build: 7,
        lastSuccessWallMs: 1735000000000,
        hasFeedUrl: true,
        errorMessage: null,
      },
    });

    const parsed = parseGpsStatusJson(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.status).toBe('fixed');
    expect(parsed?.accuracyM).toBeCloseTo(6.4);
    expect(parsed?.courseDeg).toBeNull();
    expect(parsed?.satellitesUsed).toBe(11);
    expect(parsed?.satellitesInView).toBe(15);
    expect(parsed?.cameraDb.state).toBe('ready');
    expect(parsed?.cameraDb.cameraCount).toBe(12450);
    expect(parsed?.cameraDb.hasFeedUrl).toBe(true);
  });

  it('rejects malformed JSON or unknown status', () => {
    expect(parseGpsStatusJson('')).toBeNull();
    expect(parseGpsStatusJson('{not-json')).toBeNull();
    expect(parseGpsStatusJson(JSON.stringify({ status: 'bogus' }))).toBeNull();
  });

  it('formats TopBar pill labels concisely for every state', () => {
    expect(
      formatGpsPillLabel({
        ...DEFAULT_GPS_UI_STATE,
        status: 'fixed',
        accuracyM: 6.4,
      }),
    ).toBe('GPS · 6 м');
    expect(
      formatGpsPillLabel({
        ...DEFAULT_GPS_UI_STATE,
        status: 'searching',
      }),
    ).toBe('Поиск GPS');
    expect(
      formatGpsPillLabel({
        ...DEFAULT_GPS_UI_STATE,
        status: 'disabled',
      }),
    ).toBe('GPS выкл.');
    expect(
      formatGpsPillLabel({
        ...DEFAULT_GPS_UI_STATE,
        status: 'no_permission',
      }),
    ).toBe('GPS · права');
    expect(formatGpsPillLabel(DEFAULT_GPS_UI_STATE)).toBe('GPS');
  });

  it('formats telemetry metrics with honest dashes when absent', () => {
    expect(formatAccuracyLabel(null)).toBe('—');
    expect(formatAccuracyLabel(8.6)).toBe('±9 м');
    expect(formatCourseLabel(null)).toBe('—');
    expect(formatCourseLabel(142.4)).toBe('142°');
    expect(formatFixAgeLabel(null, false)).toBe('—');
    expect(formatFixAgeLabel(450, false)).toBe('< 1 с');
    expect(formatFixAgeLabel(2400, false)).toBe('2 с');
    expect(formatFixAgeLabel(6500, true)).toBe('Устарел');
  });
});
