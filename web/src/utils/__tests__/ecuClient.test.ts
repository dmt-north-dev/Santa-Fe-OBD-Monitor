import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TELEMETRY_STATE } from "../../domain/model/defaults";
import type { TelemetryState } from "../../domain/model/types";
import type { TelemetryData } from "../../types/dashboard";
import type { EngineHoursTick } from "../../domain/hours/EngineHoursTracker";
import {
  EcuObdClient,
  mapSnapshotToPatch,
  shouldTriggerStreamStaleWatchdog,
} from "../ecuClient";

function createClient() {
  const patches: Partial<TelemetryData>[] = [];
  const ticks: EngineHoursTick[] = [];
  const client = new EcuObdClient({
    onTelemetry: (patch) => patches.push(patch),
    onConnectionChange: () => {},
    onHoursTick: (tick) => ticks.push(tick),
  });
  return { client, patches, ticks };
}

function connectedSnapshot(patch: Partial<TelemetryState>): TelemetryState {
  return {
    ...DEFAULT_TELEMETRY_STATE,
    connectionState: { kind: "Connected" },
    ...patch,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("mapSnapshotToPatch", () => {
  it("maps TCU gear number when selector is unknown and maps manual M selector to D", () => {
    const gearOnly = mapSnapshotToPatch(
      connectedSnapshot({ selector: "—", gear: "4", rpm: 1500, speedKmh: 60 }),
    );
    expect(gearOnly?.gear).toBe(4);
    expect(gearOnly?.selector).toBe("D");

    const manual = mapSnapshotToPatch(
      connectedSnapshot({ selector: "M", gear: "3" }),
    );
    expect(manual?.selector).toBe("D");
    expect(manual?.gear).toBe(3);

    const drive = mapSnapshotToPatch(
      connectedSnapshot({ selector: "D", gear: "5" }),
    );
    expect(drive?.selector).toBe("D");
    expect(drive?.gear).toBe(5);
  });

  it("resets drive gear to zero when PollingController drops stale TCU gear to dash", () => {
    const patch = mapSnapshotToPatch(
      connectedSnapshot({ selector: "D", gear: "—" }),
    );
    expect(patch?.selector).toBe("D");
    expect(patch?.gear).toBe(0);
  });

  it("zeros rpm/speed and clears stale temps in ACC standby when ECU fields are null", () => {
    const patch = mapSnapshotToPatch(
      connectedSnapshot({
        isAccStandby: true,
        rpm: null,
        speedKmh: null,
        coolantTempC: null,
        cvvtOilTempC: null,
        atfTempC: null,
        obdVoltageV: 12.5,
      }),
    );
    expect(patch?.rpm).toBe(0);
    expect(patch?.speedKmh).toBe(0);
    expect(patch?.coolantTempC).toBe(0);
    expect(patch?.oilTempC).toBe(0);
    expect(patch?.atfTempC).toBe(0);
    expect(patch?.availableFields?.coolantTempC).toBe(false);
    expect(patch?.availableFields?.oilTempC).toBe(false);
    expect(patch?.availableFields?.atfTempC).toBe(false);
    expect(patch?.obdVoltage).toBe(12.5);
  });

  it("emits explicit null for fuel PIDs when ECU stops reporting them (ACC standby / NO DATA)", () => {
    const patch = mapSnapshotToPatch(
      connectedSnapshot({
        isAccStandby: true,
        rpm: null,
        speedKmh: null,
        stftPct: null,
        ltftPct: null,
        fuelSystemStatus: null,
        intakeAirTempC: null,
        obdVoltageV: 12.4,
      }),
    );
    expect(patch).not.toBeNull();
    expect(Object.prototype.hasOwnProperty.call(patch, "stftPct")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(patch, "ltftPct")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(patch, "fuelSystemStatus")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(patch, "intakeAirTempC")).toBe(true);
    expect(patch?.stftPct).toBeNull();
    expect(patch?.ltftPct).toBeNull();
    expect(patch?.fuelSystemStatus).toBeNull();
    expect(patch?.intakeAirTempC).toBeNull();

    const live = mapSnapshotToPatch(
      connectedSnapshot({
        stftPct: -1.2,
        ltftPct: 7.5,
        fuelSystemStatus: "closed",
        intakeAirTempC: 24,
      }),
    );
    expect(live).toMatchObject({
      stftPct: -1.2,
      ltftPct: 7.5,
      fuelSystemStatus: "closed",
      intakeAirTempC: 24,
    });
  });
});

describe("EcuObdClient ACC standby and watchdog state", () => {
  it("tracks ACC standby from ELM snapshots and clears it on normal connected frame", () => {
    const { client, patches } = createClient();
    const fakeLink = {
      kind: "elm" as const,
      source: "serial" as const,
      adapterName: "USB ELM327",
      transport: {},
      elm: { resetHeaderCache: () => {} },
      controller: { stop: () => {} },
      unsubscribe: () => {},
    };
    const internal = client as unknown as {
      link: unknown;
      handleElmSnapshot: (link: unknown, snapshot: TelemetryState) => void;
    };
    internal.link = fakeLink;

    internal.handleElmSnapshot(
      fakeLink,
      connectedSnapshot({
        isAccStandby: true,
        rpm: null,
        speedKmh: null,
        obdVoltageV: 12.4,
      }),
    );
    expect(client.isAccStandby()).toBe(true);
    expect(client.getLastFrameAt()).not.toBeNull();
    expect(patches.at(-1)).toMatchObject({ rpm: 0, speedKmh: 0, obdVoltage: 12.4 });

    internal.handleElmSnapshot(
      fakeLink,
      connectedSnapshot({ isAccStandby: false, rpm: 900, coolantTempC: 82 }),
    );
    expect(client.isAccStandby()).toBe(false);
    expect(patches.at(-1)).toMatchObject({ rpm: 900, coolantTempC: 82 });
  });

  it("emits connection state on standby flag changes and clears it when the stream goes stale", () => {
    const standbyEvents: Array<{ status: string; isAccStandby: boolean }> = [];
    const client = new EcuObdClient({
      onTelemetry: () => {},
      onConnectionChange: (state) =>
        standbyEvents.push({ status: state.status, isAccStandby: state.isAccStandby }),
      onHoursTick: () => {},
    });
    const fakeLink = {
      kind: "elm" as const,
      source: "serial" as const,
      adapterName: "USB ELM327",
      transport: { disconnect: () => Promise.resolve() },
      elm: { resetHeaderCache: () => {} },
      controller: { stop: () => {} },
      unsubscribe: () => {},
    };
    const internal = client as unknown as {
      link: unknown;
      handleElmSnapshot: (link: unknown, snapshot: TelemetryState) => void;
    };
    internal.link = fakeLink;

    internal.handleElmSnapshot(
      fakeLink,
      connectedSnapshot({ isAccStandby: true, obdVoltageV: 12.4 }),
    );
    expect(client.getConnectionState().isAccStandby).toBe(true);
    expect(standbyEvents.at(-1)).toEqual({ status: "connected", isAccStandby: true });

    const beforeRepeat = standbyEvents.length;
    internal.handleElmSnapshot(
      fakeLink,
      connectedSnapshot({ isAccStandby: true, obdVoltageV: 12.3 }),
    );
    expect(standbyEvents.length).toBe(beforeRepeat);

    internal.handleElmSnapshot(
      fakeLink,
      connectedSnapshot({ isAccStandby: false, rpm: 900 }),
    );
    expect(client.getConnectionState().isAccStandby).toBe(false);
    expect(standbyEvents.at(-1)).toEqual({ status: "connected", isAccStandby: false });

    internal.handleElmSnapshot(
      fakeLink,
      connectedSnapshot({ isAccStandby: true, obdVoltageV: 12.2 }),
    );
    expect(client.getConnectionState().isAccStandby).toBe(true);

    client.markStreamStale("stale");
    expect(client.getConnectionState().isAccStandby).toBe(false);
    expect(standbyEvents.at(-1)).toEqual({ status: "error", isAccStandby: false });
  });

  it("markBridgeActive updates lastFrameAt and markStreamStale clears it and flags error", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const { client } = createClient();

    client.markBridgeActive();
    expect(client.getConnectionState().status).toBe("connected");
    const firstAt = client.getLastFrameAt();
    expect(firstAt).not.toBeNull();

    vi.setSystemTime(new Date("2026-12-14T10:00:04Z"));
    client.markBridgeActive();
    expect(client.getLastFrameAt()).toBeGreaterThan(firstAt ?? 0);

    client.markStreamStale("Потерян поток данных от ЭБУ (> 5 с). Показания сброшены.");
    expect(client.getLastFrameAt()).toBeNull();
    expect(client.getConnectionState().status).toBe("error");
  });

  it("suppresses stale watchdog while hidden and during post-wake grace window", () => {
    const now = 100_000;
    // Hidden screen-off: even a 60s timer throttle must not kill PollingController
    expect(
      shouldTriggerStreamStaleWatchdog({
        nowMs: now,
        lastFrameAtMs: now - 60_000,
        isAccStandby: false,
        visibilityState: "hidden",
        visibleSinceMs: 0,
        staleTimeoutMs: 5_000,
      }),
    ).toBe(false);

    // Just woke up (visible for 1s) after 60s hidden: wait grace period for next poll
    expect(
      shouldTriggerStreamStaleWatchdog({
        nowMs: now,
        lastFrameAtMs: now - 60_000,
        isAccStandby: false,
        visibilityState: "visible",
        visibleSinceMs: now - 1_000,
        staleTimeoutMs: 5_000,
      }),
    ).toBe(false);

    // Visible for >5s and still no frame: trigger watchdog
    expect(
      shouldTriggerStreamStaleWatchdog({
        nowMs: now,
        lastFrameAtMs: now - 6_000,
        isAccStandby: false,
        visibilityState: "visible",
        visibleSinceMs: now - 6_000,
        staleTimeoutMs: 5_000,
      }),
    ).toBe(true);

    // ACC standby never triggers stale watchdog
    expect(
      shouldTriggerStreamStaleWatchdog({
        nowMs: now,
        lastFrameAtMs: now - 12_000,
        isAccStandby: true,
        visibilityState: "visible",
        visibleSinceMs: now - 12_000,
        staleTimeoutMs: 5_000,
      }),
    ).toBe(false);
  });
});
