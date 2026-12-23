import type {
  DashboardSettings,
  EngineHoursState,
  NavTabId,
  TelemetryData,
} from '../types/dashboard';
import type { FuelAlertLevel } from './fuelDiagnostics';
import { computeSystemAlerts, type SystemAlert } from './telemetry';

export type TelemetryListener = (telemetry: TelemetryData) => void;

export interface LiveTelemetryStore {
  getSnapshot: () => TelemetryData;
  publish: (next: TelemetryData) => void;
  subscribe: (listener: TelemetryListener) => () => void;
}

export function createLiveTelemetryStore(initial: TelemetryData): LiveTelemetryStore {
  let current = initial;
  const listeners = new Set<TelemetryListener>();

  return {
    getSnapshot() {
      return current;
    },
    publish(next: TelemetryData) {
      current = next;
      for (const listener of listeners) {
        listener(next);
      }
    },
    subscribe(listener: TelemetryListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function mergeTelemetryPatch(
  prev: TelemetryData,
  patch: Partial<TelemetryData>,
): TelemetryData {
  const nextAvailable = {
    ...(prev.availableFields ?? {}),
    ...(patch.availableFields ?? {}),
  };
  if (typeof patch.speedKmh === 'number' && Number.isFinite(patch.speedKmh)) {
    nextAvailable.speed = true;
  }
  if (typeof patch.rpm === 'number' && Number.isFinite(patch.rpm)) {
    nextAvailable.rpm = true;
  }
  if (
    typeof patch.coolantTempC === 'number' &&
    Number.isFinite(patch.coolantTempC) &&
    patch.availableFields?.coolantTempC !== false
  ) {
    nextAvailable.coolantTempC = true;
  }
  if (
    typeof patch.atfTempC === 'number' &&
    Number.isFinite(patch.atfTempC) &&
    patch.availableFields?.atfTempC !== false
  ) {
    nextAvailable.atfTempC = true;
  }
  if (
    typeof patch.oilTempC === 'number' &&
    Number.isFinite(patch.oilTempC) &&
    patch.availableFields?.oilTempC !== false
  ) {
    nextAvailable.oilTempC = true;
  }
  if (typeof patch.mapKpa === 'number' && Number.isFinite(patch.mapKpa)) {
    nextAvailable.mapKpa = true;
  }
  if (typeof patch.engineLoadPct === 'number' && Number.isFinite(patch.engineLoadPct)) {
    nextAvailable.engineLoadPct = true;
  }
  if (typeof patch.ecoActive === 'boolean') {
    nextAvailable.ecoActive = true;
  }
  if (
    patch.selector === 'P' ||
    patch.selector === 'R' ||
    patch.selector === 'N' ||
    patch.selector === 'D'
  ) {
    nextAvailable.selector = true;
  }
  if (
    (typeof patch.tccSlipRpm === 'number' && Number.isFinite(patch.tccSlipRpm)) ||
    typeof patch.tccLocked === 'boolean'
  ) {
    nextAvailable.tcc = true;
  }
  if (typeof patch.stftPct === 'number' && Number.isFinite(patch.stftPct)) {
    nextAvailable.stftPct = true;
  } else if (patch.stftPct === null) {
    nextAvailable.stftPct = false;
  }
  if (typeof patch.ltftPct === 'number' && Number.isFinite(patch.ltftPct)) {
    nextAvailable.ltftPct = true;
  } else if (patch.ltftPct === null) {
    nextAvailable.ltftPct = false;
  }
  if (typeof patch.fuelSystemStatus === 'string' && patch.fuelSystemStatus.length > 0) {
    nextAvailable.fuelSystemStatus = true;
  } else if (patch.fuelSystemStatus === null) {
    nextAvailable.fuelSystemStatus = false;
  }
  if (typeof patch.intakeAirTempC === 'number' && Number.isFinite(patch.intakeAirTempC)) {
    nextAvailable.intakeAirTempC = true;
  } else if (patch.intakeAirTempC === null) {
    nextAvailable.intakeAirTempC = false;
  }

  const next: TelemetryData = {
    ...prev,
    ...patch,
    availableFields: nextAvailable,
  };

  // Track real minimum crank/trip voltage automatically from live ECU voltage frames
  if (
    typeof patch.ecuVoltage === 'number' &&
    Number.isFinite(patch.ecuVoltage) &&
    patch.ecuVoltage > 0 &&
    patch.minCrankVoltage === undefined
  ) {
    next.minCrankVoltage =
      prev.minCrankVoltage > 0
        ? Math.min(prev.minCrankVoltage, patch.ecuVoltage)
        : patch.ecuVoltage;
  }

  return next;
}

export function buildAlertsSignature(alerts: ReadonlyArray<SystemAlert>): string {
  return alerts.map((a) => `${a.id}:${a.severity}:${a.tab}:${a.shortLabel}`).join('|');
}

function buildAvailabilitySignature(telemetry: TelemetryData): string {
  const avail = telemetry.availableFields;
  if (!avail) return 'all';
  return [
    avail.rpm ? '1' : '0',
    avail.coolantTempC ? '1' : '0',
    avail.atfTempC ? '1' : '0',
    avail.oilTempC ? '1' : '0',
    avail.mapKpa ? '1' : '0',
    avail.engineLoadPct ? '1' : '0',
    avail.ecoActive ? '1' : '0',
    avail.selector ? '1' : '0',
    avail.tcc ? '1' : '0',
    avail.stftPct ? '1' : '0',
    avail.ltftPct ? '1' : '0',
    avail.fuelSystemStatus ? '1' : '0',
    avail.intakeAirTempC ? '1' : '0',
    Number.isFinite(telemetry.ecuVoltage) && telemetry.ecuVoltage > 0 ? '1' : '0',
  ].join('');
}

export interface RootTelemetryCommitCheck {
  activeTab: NavTabId;
  prevCommitted: TelemetryData;
  nextTelemetry: TelemetryData;
  isConnected: boolean;
  engineHours: EngineHoursState;
  settings: DashboardSettings;
  fuelAlertLevel?: FuelAlertLevel | null;
  prevAlertsSig: string;
  nowMs: number;
  lastRootCommitAtMs: number;
  customTabThrottleMs?: number;
}

/**
 * Decides whether a telemetry patch must trigger a React root `setTelemetry()` commit.
 * On the main dashboard (`custom`), high-frequency RPM/speed/load updates flow directly through
 * `LiveTelemetryStore` to `DashDualDials`, while React root commits happen immediately on:
 * - alert threshold crossings (zero delay for overheat / low-voltage warnings),
 * - selector / gear changes,
 * - field availability changes,
 * - or at a steady ~1 Hz background cadence.
 */
export function shouldCommitRootTelemetry({
  activeTab,
  prevCommitted,
  nextTelemetry,
  isConnected,
  engineHours,
  settings,
  fuelAlertLevel = null,
  prevAlertsSig,
  nowMs,
  lastRootCommitAtMs,
  customTabThrottleMs = 1000,
}: RootTelemetryCommitCheck): { commit: boolean; nextAlertsSig: string } {
  const nextAlerts = computeSystemAlerts({
    isConnected,
    telemetry: nextTelemetry,
    engineHours,
    settings,
    fuelAlertLevel,
  });
  const nextAlertsSig = buildAlertsSignature(nextAlerts);

  if (activeTab !== 'custom') {
    return { commit: true, nextAlertsSig };
  }
  if (nextAlertsSig !== prevAlertsSig) {
    return { commit: true, nextAlertsSig };
  }
  if (
    prevCommitted.selector !== nextTelemetry.selector ||
    prevCommitted.gear !== nextTelemetry.gear
  ) {
    return { commit: true, nextAlertsSig };
  }
  if (buildAvailabilitySignature(prevCommitted) !== buildAvailabilitySignature(nextTelemetry)) {
    return { commit: true, nextAlertsSig };
  }
  if (nowMs - lastRootCommitAtMs >= customTabThrottleMs) {
    return { commit: true, nextAlertsSig };
  }
  return { commit: false, nextAlertsSig };
}
