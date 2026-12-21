import { test } from 'vitest';
import assert from 'node:assert/strict';
import { loadSettings } from './storage';
import { isValidFloatingPillSizeMode } from './pillSizeModes';
import { DEFAULT_SETTINGS } from './telemetry';

test('floating pill size mode defaults to compact', () => {
  assert.equal(DEFAULT_SETTINGS.floatingPillSizeMode, 'compact');
});

test('isValidFloatingPillSizeMode accepts only compact and enlarged', () => {
  assert.equal(isValidFloatingPillSizeMode('compact'), true);
  assert.equal(isValidFloatingPillSizeMode('enlarged'), true);
  assert.equal(isValidFloatingPillSizeMode('large'), false);
  assert.equal(isValidFloatingPillSizeMode(''), false);
  assert.equal(isValidFloatingPillSizeMode(null), false);
  assert.equal(isValidFloatingPillSizeMode(1), false);
});

test('loadSettings keeps a valid size mode and sanitizes unknown values', () => {
  const readSettings = (saved: Record<string, unknown>) => {
    const previousWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) =>
          key === 'santafe_obd_settings_v1' ? JSON.stringify(saved) : null,
        setItem: () => undefined,
      },
    };
    try {
      return loadSettings([]);
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = previousWindow;
      }
    }
  };

  assert.equal(readSettings({}).floatingPillSizeMode, 'compact');
  assert.equal(
    readSettings({ floatingPillSizeMode: 'enlarged' }).floatingPillSizeMode,
    'enlarged',
  );
  assert.equal(
    readSettings({ floatingPillSizeMode: 'giant' }).floatingPillSizeMode,
    'compact',
  );
  assert.equal(
    readSettings({ floatingPillSizeMode: 42 }).floatingPillSizeMode,
    'compact',
  );
});
