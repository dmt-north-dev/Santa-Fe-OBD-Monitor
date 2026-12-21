import { test } from 'vitest';
import assert from 'node:assert/strict';
import { loadSettings } from './storage';
import { DEFAULT_SETTINGS } from './telemetry';

test('floating pill hazards toggle defaults to enabled', () => {
  assert.equal(DEFAULT_SETTINGS.floatingPillHazards, true);
});

test('loadSettings migrates floating pill hazards toggle to a safe boolean', () => {
  const store = new Map<string, string>();
  const previousWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
  };
  try {
    store.set(
      'santafe_obd_settings_v1',
      JSON.stringify({ floatingPillHazards: 'yes' }),
    );
    assert.equal(loadSettings([]).floatingPillHazards, true);

    store.set(
      'santafe_obd_settings_v1',
      JSON.stringify({ floatingPillHazards: false }),
    );
    assert.equal(loadSettings([]).floatingPillHazards, false);
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = previousWindow;
    }
  }
});
