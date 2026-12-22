import { describe, expect, it } from "vitest";
import {
  applyEngineHoursTick,
  createDefaultEngineHoursState,
  didTripClose,
  resetOilChangeInterval,
  resumeEngineHoursState,
  summarizeEngineHours,
} from "../EngineHoursTracker";

describe("EngineHoursTracker", () => {
  it("accumulates hours via 011F watermark including cold boot delay and USB drops without double counting", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    // Head unit boots 45s after engine started -> 011F is already 45
    state = applyEngineHoursTick(state, {
      rpm: 850,
      speedKmh: 0,
      coolantTempC: 35,
      runTimeSec: 45,
      nowMonoMs: 100_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(45);

    // USB drops for 120s then reconnects -> 011F is 165
    state = applyEngineHoursTick(state, {
      rpm: 1800,
      speedKmh: 60,
      coolantTempC: 75,
      runTimeSec: 165,
      nowMonoMs: 220_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(165);
  });

  it("does not accumulate during ACC or IGN ON (rpm=0) and commits previous trip on restart", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 40,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 1_000_000,
    });
    // Parked listening to music on ACC
    state = applyEngineHoursTick(state, {
      rpm: 0,
      speedKmh: 0,
      coolantTempC: null,
      runTimeSec: 0,
      nowMonoMs: 1_600_000,
    });
    expect(state.committedSeconds).toBe(600);
    expect(summarizeEngineHours(state).totalSeconds).toBe(600);

    // New drive starts
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: 30,
      nowMonoMs: 1_650_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(630);
  });

  it("resets oil interval cleanly while engine is running without crediting prior trip seconds", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 800,
      speedKmh: 0,
      coolantTempC: 85,
      runTimeSec: 3600,
      nowMonoMs: 5_000_000,
    });
    expect(summarizeEngineHours(state).totalHours).toBe(1);

    state = resetOilChangeInterval(state, {
      nowWallMs: 2_000_000,
      currentRunTimeSec: 3600,
      odoKm: 266500,
      oilNote: "5W-30 A5",
    });
    expect(state.history).toHaveLength(1);
    expect(state.history[0]?.totalHours).toBe(1);
    expect(summarizeEngineHours(state).totalSeconds).toBe(0);

    // 120 seconds later in the same engine run
    state = applyEngineHoursTick(state, {
      rpm: 800,
      speedKmh: 0,
      coolantTempC: 87,
      runTimeSec: 3720,
      nowMonoMs: 5_120_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(120);
  });

  it("does not double-count the active trip after reload (monotonic clock resets)", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 60,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 700_000,
      nowWallMs: 1_000_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(600);

    // Persist -> new WebView session: JSON roundtrip and fresh performance.now() origin
    const restored = resumeEngineHoursState(
      JSON.parse(JSON.stringify(state)) as typeof state,
    );
    expect(restored.currentTripStartMonoMs).toBeNull();
    expect(restored.lastTickMonoMs).toBeNull();

    let resumed = applyEngineHoursTick(restored, {
      rpm: 1500,
      speedKmh: 60,
      coolantTempC: 85,
      runTimeSec: 610,
      nowMonoMs: 5_000,
      nowWallMs: 1_010_000,
    });
    expect(summarizeEngineHours(resumed).totalSeconds).toBe(610);
    expect(summarizeEngineHours(resumed).currentTripSeconds).toBe(610);
    expect(resumed.committedSeconds).toBe(0);

    resumed = applyEngineHoursTick(resumed, {
      rpm: 1500,
      speedKmh: 60,
      coolantTempC: 85,
      runTimeSec: 620,
      nowMonoMs: 15_000,
      nowWallMs: 1_020_000,
    });
    expect(summarizeEngineHours(resumed).totalSeconds).toBe(620);
  });

  it("commits persisted active trip when engine ran again while head unit was off", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 50,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 700_000,
      nowWallMs: 1_000_000,
    });
    const restored = resumeEngineHoursState(state);
    const next = applyEngineHoursTick(restored, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 40,
      runTimeSec: 30,
      nowMonoMs: 2_000,
      nowWallMs: 2_000_000,
    });
    expect(summarizeEngineHours(next).totalSeconds).toBe(630);
    expect(summarizeEngineHours(next).currentTripSeconds).toBe(30);
    expect(next.committedSeconds).toBe(600);
  });

  it("commits previous active trip when a longer new engine run starts while app was closed", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 50,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 700_000,
      nowWallMs: 1_000_000,
    });
    const restored = resumeEngineHoursState(state);
    // Engine stopped, then a 900s trip started: new runS (900) > saved watermark (600)
    const next = applyEngineHoursTick(restored, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 40,
      runTimeSec: 900,
      nowMonoMs: 2_000,
      nowWallMs: 2_300_000,
    });
    expect(next.committedSeconds).toBe(600);
    expect(summarizeEngineHours(next).currentTripSeconds).toBe(900);
    expect(summarizeEngineHours(next).totalSeconds).toBe(1500);
  });

  it("keeps the same trip across a long app-closed gap when engine never stopped", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 80,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 700_000,
      nowWallMs: 1_000_000,
    });
    const restored = resumeEngineHoursState(state);
    const next = applyEngineHoursTick(restored, {
      rpm: 1500,
      speedKmh: 80,
      coolantTempC: 85,
      runTimeSec: 3600,
      nowMonoMs: 5_000,
      nowWallMs: 4_000_000,
    });
    expect(next.committedSeconds).toBe(0);
    expect(summarizeEngineHours(next).currentTripSeconds).toBe(3600);
    expect(summarizeEngineHours(next).totalSeconds).toBe(3600);
  });

  it("does not lose the rebased trip when engine restarts while app is off and new run is longer", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 800,
      speedKmh: 0,
      coolantTempC: 85,
      runTimeSec: 3600,
      nowMonoMs: 5_000_000,
      nowWallMs: 1_000_000,
    });
    state = resetOilChangeInterval(state, {
      nowWallMs: 1_000_000,
      currentRunTimeSec: 3600,
      odoKm: null,
      oilNote: "",
    });
    const restored = resumeEngineHoursState(state);
    const next = applyEngineHoursTick(restored, {
      rpm: 800,
      speedKmh: 0,
      coolantTempC: 85,
      runTimeSec: 4000,
      nowMonoMs: 10_000,
      nowWallMs: 2_000_000,
    });
    expect(next.committedSeconds).toBe(0);
    expect(summarizeEngineHours(next).currentTripSeconds).toBe(4000);
    expect(summarizeEngineHours(next).totalSeconds).toBe(4000);
  });

  it("continues a rebased trip after oil reset + reload without crediting pre-reset seconds", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 800,
      speedKmh: 0,
      coolantTempC: 85,
      runTimeSec: 3600,
      nowMonoMs: 5_000_000,
      nowWallMs: 1_000_000,
    });
    state = resetOilChangeInterval(state, {
      nowWallMs: 1_000_000,
      currentRunTimeSec: 3600,
      odoKm: null,
      oilNote: "",
    });
    const restored = resumeEngineHoursState(state);
    const next = applyEngineHoursTick(restored, {
      rpm: 800,
      speedKmh: 0,
      coolantTempC: 85,
      runTimeSec: 3720,
      nowMonoMs: 10_000,
      nowWallMs: 1_120_000,
    });
    expect(summarizeEngineHours(next).totalSeconds).toBe(120);
  });

  it("does not count the ACC pause as engine time when the first post-restart ticks lack 011F yet", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 60,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 700_000,
      nowWallMs: 1_000_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 0,
      speedKmh: 0,
      coolantTempC: null,
      runTimeSec: 0,
      nowMonoMs: 1_200_000,
      nowWallMs: 1_200_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(600);

    // Engine restarts; running ticks arrive before the slow 011F sweep
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: null,
      nowMonoMs: 1_204_600,
      nowWallMs: 1_204_600,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(600);
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: null,
      nowMonoMs: 1_205_100,
      nowWallMs: 1_205_100,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBeCloseTo(600.5, 6);

    // Fresh 011F: 3 s since engine start, replacing the fallback estimate
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: 3,
      nowMonoMs: 1_205_600,
      nowWallMs: 1_205_600,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(603);
  });

  it("does not anchor or credit an ACC pause when a lone fallback running tick is followed by engine stop", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: null,
      nowMonoMs: 10_000,
      nowWallMs: 10_000_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 0,
      speedKmh: 0,
      coolantTempC: null,
      runTimeSec: null,
      nowMonoMs: 14_000,
      nowWallMs: 10_004_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: null,
      nowMonoMs: 20_000,
      nowWallMs: 10_010_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(0);
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: null,
      nowMonoMs: 22_000,
      nowWallMs: 10_012_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(2);
  });

  it("flags the tick that closes an active trip so the UI mirror can flush immediately", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: 60,
      coolantTempC: 85,
      runTimeSec: 600,
      nowMonoMs: 700_000,
      nowWallMs: 1_000_000,
    });
    const closed = applyEngineHoursTick(state, {
      rpm: 0,
      speedKmh: 0,
      coolantTempC: null,
      runTimeSec: 0,
      nowMonoMs: 1_000_000,
      nowWallMs: 1_200_000,
    });
    expect(didTripClose(state, closed)).toBe(true);
    const stillAcc = applyEngineHoursTick(closed, {
      rpm: 0,
      speedKmh: 0,
      coolantTempC: null,
      runTimeSec: 0,
      nowMonoMs: 1_004_000,
      nowWallMs: 1_204_000,
    });
    expect(didTripClose(closed, stillAcc)).toBe(false);
    const nextRun = applyEngineHoursTick(stillAcc, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 50,
      runTimeSec: 30,
      nowMonoMs: 1_100_000,
      nowWallMs: 1_300_000,
    });
    expect(didTripClose(stillAcc, nextRun)).toBe(false);
  });

  it("accumulates bridge fallback (runTimeSec: null) into the active trip, not committed twice", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 30,
      runTimeSec: null,
      nowMonoMs: 10_000,
    });
    expect(summarizeEngineHours(state).totalSeconds).toBe(0);

    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 30,
      runTimeSec: null,
      nowMonoMs: 12_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 2000,
      speedKmh: 90,
      coolantTempC: 75,
      runTimeSec: null,
      nowMonoMs: 14_000,
    });
    const summary = summarizeEngineHours(state);
    expect(summary.totalSeconds).toBe(4);
    expect(summary.currentTripSeconds).toBe(4);
    expect(state.committedSeconds).toBe(0);
    expect(state.idleSeconds).toBe(2);
    expect(state.coldSeconds).toBe(2);
    expect(state.estimatedKm).toBeCloseTo((90 * 2) / 3600, 6);
  });

  it("ignores unknown bridge fields (null speed/coolant) instead of counting idle/cold", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: null,
      coolantTempC: null,
      runTimeSec: null,
      nowMonoMs: 1_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 1500,
      speedKmh: null,
      coolantTempC: null,
      runTimeSec: null,
      nowMonoMs: 3_000,
    });
    const summary = summarizeEngineHours(state);
    expect(summary.totalSeconds).toBe(2);
    expect(summary.currentTripSeconds).toBe(2);
    expect(state.idleSeconds).toBe(0);
    expect(state.coldSeconds).toBe(0);
    expect(state.estimatedKm).toBe(0);
  });

  it("resumes fallback trip after reload without losing accumulated trip time", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 1200,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 1_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 1200,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 3_000,
    });
    const restored = resumeEngineHoursState(state);
    let resumed = applyEngineHoursTick(restored, {
      rpm: 1200,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 500,
    });
    expect(summarizeEngineHours(resumed).currentTripSeconds).toBe(2);
    resumed = applyEngineHoursTick(resumed, {
      rpm: 1200,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 2_500,
    });
    expect(summarizeEngineHours(resumed).currentTripSeconds).toBe(4);
  });

  it("rebases bridge fallback trip on oil reset and applies manual adjustments in summary", () => {
    let state = createDefaultEngineHoursState(1_000_000);
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 1_000,
    });
    state = applyEngineHoursTick(state, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 3_000,
    });
    const reset = resetOilChangeInterval(state, {
      nowWallMs: 5_000,
      currentRunTimeSec: null,
      odoKm: null,
      oilNote: "",
    });
    expect(summarizeEngineHours(reset).totalSeconds).toBe(0);
    const next = applyEngineHoursTick(reset, {
      rpm: 900,
      speedKmh: 0,
      coolantTempC: 80,
      runTimeSec: null,
      nowMonoMs: 5_000,
    });
    expect(summarizeEngineHours(next).totalSeconds).toBe(2);

    const adjusted = { ...next, manualAdjustmentSeconds: 3600 };
    expect(summarizeEngineHours(adjusted).totalHours).toBeCloseTo(1 + 2 / 3600, 5);
  });
});
