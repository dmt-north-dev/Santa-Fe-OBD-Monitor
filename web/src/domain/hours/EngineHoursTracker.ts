export interface OilChangeHistoryEntry {
  readonly id: string;
  readonly startedAtMs: number;
  readonly completedAtMs: number;
  readonly totalHours: number;
  readonly estimatedKm: number;
  readonly avgSpeedKmh: number;
  readonly idlePct: number;
  readonly odoKm: number | null;
  readonly oilNote: string;
}

export interface EngineHoursState {
  readonly startedAtMs: number;
  readonly startOdoKm: number | null;
  readonly targetHours: number;
  readonly committedSeconds: number;
  readonly manualAdjustmentSeconds: number;
  readonly currentTripBaseRunS: number;
  readonly currentTripMaxRunS: number;
  readonly currentTripStartMonoMs: number | null;
  readonly currentTripStartWallMs: number | null;
  readonly lastTickMonoMs: number | null;
  readonly idleSeconds: number;
  readonly coldSeconds: number;
  readonly estimatedKm: number;
  readonly history: ReadonlyArray<OilChangeHistoryEntry>;
}

export interface EngineHoursTick {
  readonly rpm: number | null;
  readonly speedKmh: number | null;
  readonly coolantTempC: number | null;
  readonly runTimeSec: number | null;
  readonly nowMonoMs: number;
  readonly nowWallMs?: number;
}

export interface EngineHoursSummary {
  readonly totalSeconds: number;
  readonly totalHours: number;
  readonly remainingHours: number;
  readonly progressPct: number;
  readonly currentTripSeconds: number;
  readonly avgSpeedKmh: number;
  readonly idlePct: number;
  readonly coldHours: number;
  readonly status: "normal" | "soon" | "due";
}

const MIN_RUNNING_RPM = 300;
const SAME_TRIP_TOLERANCE_MS = 30_000;
const SAME_TRIP_START_WALL_TOLERANCE_MS = 90_000;
const FALLBACK_MAX_STEP_SEC = 5;
const RUN_TIME_ROLLOVER_HIGH = 60_000;
const RUN_TIME_ROLLOVER_LOW = 3_600;

export function createDefaultEngineHoursState(nowWallMs = Date.now()): EngineHoursState {
  return {
    startedAtMs: nowWallMs,
    startOdoKm: null,
    targetHours: 250,
    committedSeconds: 0,
    manualAdjustmentSeconds: 0,
    currentTripBaseRunS: 0,
    currentTripMaxRunS: 0,
    currentTripStartMonoMs: null,
    currentTripStartWallMs: null,
    lastTickMonoMs: null,
    idleSeconds: 0,
    coldSeconds: 0,
    estimatedKm: 0,
    history: [],
  };
}

export function getActiveTripSeconds(state: EngineHoursState): number {
  return Math.max(0, state.currentTripMaxRunS - state.currentTripBaseRunS);
}

/** True for the one tick where an open trip was committed and its counters reset to zero. */
export function didTripClose(prev: EngineHoursState, next: EngineHoursState): boolean {
  return getActiveTripSeconds(prev) > 0 && getActiveTripSeconds(next) === 0;
}

/**
 * Persisted state stores monotonic anchors from the previous WebView session.
 * Clearing them on load prevents the new performance.now() origin from being
 * mistaken for an engine restart (which would commit the active trip twice).
 */
export function resumeEngineHoursState(state: EngineHoursState): EngineHoursState {
  return {
    ...state,
    currentTripStartMonoMs: null,
    lastTickMonoMs: null,
  };
}

export function summarizeEngineHours(state: EngineHoursState): EngineHoursSummary {
  const activeTrip = getActiveTripSeconds(state);
  const totalSeconds = Math.max(
    0,
    state.committedSeconds + activeTrip + state.manualAdjustmentSeconds,
  );
  const totalHours = totalSeconds / 3600;
  const target = Math.max(10, state.targetHours);
  const remainingHours = target - totalHours;
  const progressPct = Math.min(100, Math.max(0, (totalHours / target) * 100));
  const avgSpeedKmh = totalHours > 0.01 ? state.estimatedKm / totalHours : 0;
  const idlePct = totalSeconds > 0 ? Math.min(100, (state.idleSeconds / totalSeconds) * 100) : 0;
  const coldHours = state.coldSeconds / 3600;

  const status: EngineHoursSummary["status"] =
    totalHours >= target * 0.95 ? "due" : totalHours >= target * 0.8 ? "soon" : "normal";

  return {
    totalSeconds,
    totalHours,
    remainingHours,
    progressPct,
    currentTripSeconds: activeTrip,
    avgSpeedKmh,
    idlePct,
    coldHours,
    status,
  };
}

export function applyEngineHoursTick(
  state: EngineHoursState,
  tick: EngineHoursTick,
): EngineHoursState {
  const engineRunning = tick.rpm !== null && tick.rpm >= MIN_RUNNING_RPM;
  const nowWallMs = tick.nowWallMs ?? Date.now();

  // Engine off (ACC or IGN ON): close open trip if runTimeSec reset to 0 or absent
  if (!engineRunning) {
    const active = getActiveTripSeconds(state);
    if (active > 0 && (tick.runTimeSec === null || tick.runTimeSec === 0)) {
      return {
        ...state,
        committedSeconds: state.committedSeconds + active,
        currentTripBaseRunS: 0,
        currentTripMaxRunS: 0,
        currentTripStartMonoMs: null,
        currentTripStartWallMs: null,
        lastTickMonoMs: tick.nowMonoMs,
      };
    }
    const freshTrip =
      state.currentTripMaxRunS === 0 &&
      state.currentTripBaseRunS === 0 &&
      state.currentTripStartMonoMs === null;
    return {
      ...state,
      // Drop an anchor taken for a trip that never produced engine time.
      currentTripStartWallMs: freshTrip ? null : state.currentTripStartWallMs,
      lastTickMonoMs: tick.nowMonoMs,
    };
  }

  let committedSeconds = state.committedSeconds;
  let currentTripBaseRunS = state.currentTripBaseRunS;
  let currentTripMaxRunS = state.currentTripMaxRunS;
  let currentTripStartMonoMs = state.currentTripStartMonoMs;
  let currentTripStartWallMs = state.currentTripStartWallMs;
  let deltaSec = 0;

  if (tick.runTimeSec !== null) {
    const runS = Math.max(0, Math.trunc(tick.runTimeSec));
    const inferredStartMonoMs = tick.nowMonoMs - runS * 1000;
    const inferredStartWallMs = nowWallMs - runS * 1000;

    if (currentTripStartMonoMs === null) {
      const hasPendingTrip = currentTripMaxRunS > 0 || currentTripBaseRunS > 0;
      if (!hasPendingTrip) {
        // First tick of a new trip (captures cold head-unit boot time automatically via runS)
        currentTripBaseRunS = 0;
        currentTripMaxRunS = runS;
        currentTripStartMonoMs = inferredStartMonoMs;
        currentTripStartWallMs = inferredStartWallMs;
        deltaSec = runS;
      } else {
        // Resumed after app reload: 011F alone cannot distinguish "same engine run"
        // from "engine restarted while app was off" when the new run is longer than
        // the saved watermark. Compare inferred engine-start wall times instead.
        const sameTripByWall =
          currentTripStartWallMs === null ||
          Math.abs(inferredStartWallMs - currentTripStartWallMs) <=
            SAME_TRIP_START_WALL_TOLERANCE_MS;
        if (sameTripByWall && runS >= currentTripMaxRunS) {
          deltaSec = runS - currentTripMaxRunS;
          currentTripMaxRunS = runS;
          currentTripStartMonoMs = inferredStartMonoMs;
          currentTripStartWallMs = currentTripStartWallMs ?? inferredStartWallMs;
        } else {
          // Engine was stopped and restarted while app was off: commit finished trip
          committedSeconds += getActiveTripSeconds(state);
          currentTripBaseRunS = 0;
          currentTripMaxRunS = runS;
          currentTripStartMonoMs = inferredStartMonoMs;
          currentTripStartWallMs = inferredStartWallMs;
          deltaSec = runS;
        }
      }
    } else {
      const startDriftMs = Math.abs(inferredStartMonoMs - currentTripStartMonoMs);
      const isRollover =
        currentTripMaxRunS >= RUN_TIME_ROLLOVER_HIGH &&
        runS <= RUN_TIME_ROLLOVER_LOW &&
        state.lastTickMonoMs !== null &&
        tick.nowMonoMs - state.lastTickMonoMs <= 30_000;

      if (isRollover) {
        committedSeconds += getActiveTripSeconds(state);
        currentTripBaseRunS = 0;
        currentTripMaxRunS = runS;
        currentTripStartMonoMs = inferredStartMonoMs;
        currentTripStartWallMs = inferredStartWallMs;
        deltaSec = runS;
      } else if (startDriftMs <= SAME_TRIP_TOLERANCE_MS) {
        // Same engine run: advance watermark (allow fallback overshoot without double counting)
        if (runS >= currentTripMaxRunS) {
          deltaSec = runS - currentTripMaxRunS;
          currentTripMaxRunS = runS;
        }
        if (currentTripStartWallMs === null) {
          currentTripStartWallMs = inferredStartWallMs;
        }
      } else {
        // Engine was restarted between samples
        committedSeconds += getActiveTripSeconds(state);
        currentTripBaseRunS = 0;
        currentTripMaxRunS = runS;
        currentTripStartMonoMs = inferredStartMonoMs;
        currentTripStartWallMs = inferredStartWallMs;
        deltaSec = runS;
      }
    }
  } else if (
    currentTripMaxRunS === 0 &&
    currentTripBaseRunS === 0 &&
    currentTripStartMonoMs === null &&
    currentTripStartWallMs === null
  ) {
    // Fresh trip before the first 011F sample (slow sweep): anchor it on the first
    // running tick instead of integrating the preceding ACC pause into the trip.
    currentTripStartWallMs = nowWallMs;
  } else if (state.lastTickMonoMs !== null) {
    // Fallback when 011F is unavailable (e.g. CC3 bridge): integrate monotonic elapsed into the active trip
    const rawDt = Math.max(0, (tick.nowMonoMs - state.lastTickMonoMs) / 1000);
    const clamped = Math.min(FALLBACK_MAX_STEP_SEC, rawDt);
    if (clamped > 0) {
      currentTripMaxRunS += clamped;
      deltaSec = clamped;
    }
  }

  let idleSeconds = state.idleSeconds;
  let coldSeconds = state.coldSeconds;
  let estimatedKm = state.estimatedKm;

  if (deltaSec > 0) {
    // Cap secondary counters delta to avoid attributing long offline USB gaps as pure idle/speed
    const boundedDelta = Math.min(deltaSec, 30);
    if (tick.speedKmh !== null && tick.speedKmh <= 1) {
      idleSeconds += boundedDelta;
    }
    if (tick.coolantTempC !== null && tick.coolantTempC < 60) {
      coldSeconds += boundedDelta;
    }
    if (tick.speedKmh !== null && tick.speedKmh > 0) {
      estimatedKm += (tick.speedKmh * boundedDelta) / 3600;
    }
  }

  return {
    ...state,
    committedSeconds,
    currentTripBaseRunS,
    currentTripMaxRunS,
    currentTripStartMonoMs,
    currentTripStartWallMs,
    lastTickMonoMs: tick.nowMonoMs,
    idleSeconds,
    coldSeconds,
    estimatedKm,
  };
}

export function resetOilChangeInterval(
  state: EngineHoursState,
  options: {
    readonly nowWallMs: number;
    readonly currentRunTimeSec: number | null;
    readonly odoKm: number | null;
    readonly oilNote: string;
  },
): EngineHoursState {
  const summary = summarizeEngineHours(state);
  const entry: OilChangeHistoryEntry = {
    id: `oil_${options.nowWallMs}`,
    startedAtMs: state.startedAtMs,
    completedAtMs: options.nowWallMs,
    totalHours: Math.round(summary.totalHours * 10) / 10,
    estimatedKm: Math.round(state.estimatedKm),
    avgSpeedKmh: Math.round(summary.avgSpeedKmh * 10) / 10,
    idlePct: Math.round(summary.idlePct),
    odoKm: options.odoKm,
    oilNote: options.oilNote.trim(),
  };

  // If reset happens while engine is running, rebase current trip so 0.0h starts now.
  // In bridge fallback mode 011F is absent, so the tracked watermark is the best run-time anchor.
  const activeRunS =
    options.currentRunTimeSec !== null
      ? Math.max(0, Math.trunc(options.currentRunTimeSec))
      : Math.max(0, state.currentTripMaxRunS);

  return {
    ...state,
    startedAtMs: options.nowWallMs,
    startOdoKm: options.odoKm,
    committedSeconds: 0,
    manualAdjustmentSeconds: 0,
    currentTripBaseRunS: activeRunS,
    currentTripMaxRunS: activeRunS,
    idleSeconds: 0,
    coldSeconds: 0,
    estimatedKm: 0,
    history: [entry, ...state.history].slice(0, 50),
  };
}
