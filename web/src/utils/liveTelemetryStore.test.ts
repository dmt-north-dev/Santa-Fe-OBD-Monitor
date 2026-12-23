import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  DEFAULT_ENGINE_HOURS,
  DEFAULT_SETTINGS,
  EMPTY_ECU_TELEMETRY,
  computeSystemAlerts,
} from './telemetry';
import {
  buildAlertsSignature,
  createLiveTelemetryStore,
  mergeTelemetryPatch,
  shouldCommitRootTelemetry,
} from './liveTelemetryStore';

test('mergeTelemetryPatch clears fuel availability on explicit null but ignores undefined partial patches', () => {
  const live = mergeTelemetryPatch(EMPTY_ECU_TELEMETRY, {
    stftPct: 1.5,
    ltftPct: 7.2,
    fuelSystemStatus: 'closed',
    intakeAirTempC: 24,
  });
  assert.equal(live.availableFields?.stftPct, true);
  assert.equal(live.availableFields?.ltftPct, true);
  assert.equal(live.availableFields?.fuelSystemStatus, true);
  assert.equal(live.availableFields?.intakeAirTempC, true);

  // Partial bridge patch without fuel fields must keep previous trim intact
  const rpmOnly = mergeTelemetryPatch(live, { rpm: 900 });
  assert.equal(rpmOnly.rpm, 900);
  assert.equal(rpmOnly.ltftPct, 7.2);
  assert.equal(rpmOnly.fuelSystemStatus, 'closed');
  assert.equal(rpmOnly.availableFields?.ltftPct, true);
  assert.equal(rpmOnly.availableFields?.fuelSystemStatus, true);

  // Explicit null from an ELM snapshot resets both values and availability
  const standby = mergeTelemetryPatch(live, {
    stftPct: null,
    ltftPct: null,
    fuelSystemStatus: null,
    intakeAirTempC: null,
  });
  assert.equal(standby.stftPct, null);
  assert.equal(standby.ltftPct, null);
  assert.equal(standby.fuelSystemStatus, null);
  assert.equal(standby.intakeAirTempC, null);
  assert.equal(standby.availableFields?.stftPct, false);
  assert.equal(standby.availableFields?.ltftPct, false);
  assert.equal(standby.availableFields?.fuelSystemStatus, false);
  assert.equal(standby.availableFields?.intakeAirTempC, false);

  // Recovery: fresh values flip availability back on
  const recovered = mergeTelemetryPatch(standby, { ltftPct: 1.1, fuelSystemStatus: 'closed' });
  assert.equal(recovered.ltftPct, 1.1);
  assert.equal(recovered.availableFields?.ltftPct, true);
  assert.equal(recovered.availableFields?.fuelSystemStatus, true);
  assert.equal(recovered.availableFields?.stftPct, false);
});

test('mergeTelemetryPatch clears temperature availability on ACC standby reset and restores on live frames', () => {
  const live = mergeTelemetryPatch(EMPTY_ECU_TELEMETRY, {
    coolantTempC: 91,
    atfTempC: 84,
    oilTempC: 88,
  });
  assert.equal(live.availableFields?.coolantTempC, true);
  assert.equal(live.availableFields?.atfTempC, true);
  assert.equal(live.availableFields?.oilTempC, true);

  const standby = mergeTelemetryPatch(live, {
    rpm: 0,
    speedKmh: 0,
    coolantTempC: 0,
    atfTempC: 0,
    oilTempC: 0,
    availableFields: {
      coolantTempC: false,
      atfTempC: false,
      oilTempC: false,
    },
  });
  assert.equal(standby.coolantTempC, 0);
  assert.equal(standby.atfTempC, 0);
  assert.equal(standby.oilTempC, 0);
  assert.equal(standby.availableFields?.coolantTempC, false);
  assert.equal(standby.availableFields?.atfTempC, false);
  assert.equal(standby.availableFields?.oilTempC, false);

  const afterRestart = mergeTelemetryPatch(standby, { rpm: 850 });
  assert.equal(afterRestart.availableFields?.coolantTempC, false);
  assert.equal(afterRestart.availableFields?.atfTempC, false);

  const freshCoolant = mergeTelemetryPatch(afterRestart, { coolantTempC: 48 });
  assert.equal(freshCoolant.coolantTempC, 48);
  assert.equal(freshCoolant.availableFields?.coolantTempC, true);
  assert.equal(freshCoolant.availableFields?.atfTempC, false);
});

test('liveTelemetryStore delivers updates synchronously to subscribers and supports unsubscribe', () => {
  const store = createLiveTelemetryStore(EMPTY_ECU_TELEMETRY);
  const received: number[] = [];
  const unsubscribe = store.subscribe((next) => {
    received.push(next.rpm);
  });

  const next1 = mergeTelemetryPatch(store.getSnapshot(), { rpm: 1450 });
  store.publish(next1);
  assert.equal(store.getSnapshot().rpm, 1450);
  assert.deepEqual(received, [1450]);

  unsubscribe();
  store.publish(mergeTelemetryPatch(store.getSnapshot(), { rpm: 2200 }));
  assert.deepEqual(received, [1450]);
});

test('shouldCommitRootTelemetry skips fast RPM/speed/load churn on custom tab until throttle window', () => {
  const base = mergeTelemetryPatch(EMPTY_ECU_TELEMETRY, {
    rpm: 750,
    speedKmh: 0,
    engineLoadPct: 22,
    coolantTempC: 88,
    atfTempC: 72,
    ecuVoltage: 14.1,
    selector: 'D',
    gear: 1,
  });
  const baseSig = buildAlertsSignature(
    computeSystemAlerts({
      isConnected: true,
      telemetry: base,
      engineHours: DEFAULT_ENGINE_HOURS,
      settings: DEFAULT_SETTINGS,
    }),
  );

  const fastNext = mergeTelemetryPatch(base, {
    rpm: 2400,
    speedKmh: 45,
    engineLoadPct: 48,
  });

  const skipped = shouldCommitRootTelemetry({
    activeTab: 'custom',
    prevCommitted: base,
    nextTelemetry: fastNext,
    isConnected: true,
    engineHours: DEFAULT_ENGINE_HOURS,
    settings: DEFAULT_SETTINGS,
    prevAlertsSig: baseSig,
    nowMs: 1200,
    lastRootCommitAtMs: 1000,
  });
  assert.equal(skipped.commit, false);

  const throttledTick = shouldCommitRootTelemetry({
    activeTab: 'custom',
    prevCommitted: base,
    nextTelemetry: fastNext,
    isConnected: true,
    engineHours: DEFAULT_ENGINE_HOURS,
    settings: DEFAULT_SETTINGS,
    prevAlertsSig: baseSig,
    nowMs: 2050,
    lastRootCommitAtMs: 1000,
  });
  assert.equal(throttledTick.commit, true);
});

test('shouldCommitRootTelemetry commits immediately on alert threshold crossing, gear change, or non-custom tab', () => {
  const base = mergeTelemetryPatch(EMPTY_ECU_TELEMETRY, {
    rpm: 2000,
    coolantTempC: 90,
    atfTempC: 78,
    ecuVoltage: 14.1,
    selector: 'D',
    gear: 3,
  });
  const baseSig = buildAlertsSignature(
    computeSystemAlerts({
      isConnected: true,
      telemetry: base,
      engineHours: DEFAULT_ENGINE_HOURS,
      settings: DEFAULT_SETTINGS,
    }),
  );

  // Overheat alert threshold crossed -> immediate commit even 50 ms after last commit
  const overheat = mergeTelemetryPatch(base, { coolantTempC: 108 });
  const alertRes = shouldCommitRootTelemetry({
    activeTab: 'custom',
    prevCommitted: base,
    nextTelemetry: overheat,
    isConnected: true,
    engineHours: DEFAULT_ENGINE_HOURS,
    settings: DEFAULT_SETTINGS,
    prevAlertsSig: baseSig,
    nowMs: 1050,
    lastRootCommitAtMs: 1000,
  });
  assert.equal(alertRes.commit, true);
  assert.notEqual(alertRes.nextAlertsSig, baseSig);

  // Gear change -> immediate commit
  const shifted = mergeTelemetryPatch(base, { gear: 4 });
  assert.equal(
    shouldCommitRootTelemetry({
      activeTab: 'custom',
      prevCommitted: base,
      nextTelemetry: shifted,
      isConnected: true,
      engineHours: DEFAULT_ENGINE_HOURS,
      settings: DEFAULT_SETTINGS,
      prevAlertsSig: baseSig,
      nowMs: 1050,
      lastRootCommitAtMs: 1000,
    }).commit,
    true,
  );

  // Non-custom tab -> immediate commit
  const otherTab = mergeTelemetryPatch(base, { rpm: 2100 });
  assert.equal(
    shouldCommitRootTelemetry({
      activeTab: 'engine',
      prevCommitted: base,
      nextTelemetry: otherTab,
      isConnected: true,
      engineHours: DEFAULT_ENGINE_HOURS,
      settings: DEFAULT_SETTINGS,
      prevAlertsSig: baseSig,
      nowMs: 1050,
      lastRootCommitAtMs: 1000,
    }).commit,
    true,
  );
});

test('shouldCommitRootTelemetry commits when the fuel alert level changes the alert signature', () => {
  const base = mergeTelemetryPatch(EMPTY_ECU_TELEMETRY, {
    rpm: 800,
    coolantTempC: 88,
    atfTempC: 72,
    ecuVoltage: 14.1,
  });
  const baseSig = buildAlertsSignature(
    computeSystemAlerts({
      isConnected: true,
      telemetry: base,
      engineHours: DEFAULT_ENGINE_HOURS,
      settings: DEFAULT_SETTINGS,
      fuelAlertLevel: null,
    }),
  );
  const withFuel = mergeTelemetryPatch(base, { ltftPct: 10.6 });
  const res = shouldCommitRootTelemetry({
    activeTab: 'custom',
    prevCommitted: base,
    nextTelemetry: withFuel,
    isConnected: true,
    engineHours: DEFAULT_ENGINE_HOURS,
    settings: DEFAULT_SETTINGS,
    fuelAlertLevel: 'crit',
    prevAlertsSig: baseSig,
    nowMs: 1050,
    lastRootCommitAtMs: 1000,
  });
  assert.equal(res.commit, true);
  assert.notEqual(res.nextAlertsSig, baseSig);

  const steadySig = buildAlertsSignature(
    computeSystemAlerts({
      isConnected: true,
      telemetry: withFuel,
      engineHours: DEFAULT_ENGINE_HOURS,
      settings: DEFAULT_SETTINGS,
      fuelAlertLevel: 'crit',
    }),
  );
  const skipped = shouldCommitRootTelemetry({
    activeTab: 'custom',
    prevCommitted: withFuel,
    nextTelemetry: mergeTelemetryPatch(withFuel, { rpm: 1600, speedKmh: 40 }),
    isConnected: true,
    engineHours: DEFAULT_ENGINE_HOURS,
    settings: DEFAULT_SETTINGS,
    fuelAlertLevel: 'crit',
    prevAlertsSig: steadySig,
    nowMs: 1100,
    lastRootCommitAtMs: 1050,
  });
  assert.equal(skipped.commit, false);
});
