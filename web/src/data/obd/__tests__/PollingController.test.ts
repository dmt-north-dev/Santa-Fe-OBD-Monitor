import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TCU_CONFIG } from "../../../domain/model/defaults";
import { Elm327Client } from "../Elm327Client";
import { PollingController } from "../PollingController";
import type { ObdTransport } from "../../transport/ObdTransport";

class ScriptedTransport implements ObdTransport {
  private connected = false;
  private lastCommand = "";
  public state = {
    rpm: 900,
    ecuVoltageV: 14.0,
    atrvV: 13.8,
    stftByte: 0x80,
    ltftByte: 0x80,
    fuelStatusByte: 0x02,
    iatByte: 0x44,
    runTimeSec: 10,
  };
  public noDataPids = new Set<string>();
  public engineOff = false;
  public connectCount = 0;
  public disconnectCount = 0;
  public disconnectGate: Promise<void> | null = null;

  async connect(): Promise<void> {
    this.connectCount += 1;
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.disconnectCount += 1;
    if (this.disconnectGate) {
      await this.disconnectGate;
    }
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  subscribeConnection(listener: (connected: boolean) => void): () => void {
    listener(this.connected);
    return () => {};
  }

  async write(command: string): Promise<void> {
    this.lastCommand = command.trim().toUpperCase();
  }

  async readUntilPrompt(): Promise<string> {
    const cmd = this.lastCommand;
    if (cmd === "ATRV") {
      return `${this.state.atrvV}V>`;
    }
    if (cmd.startsWith("AT")) {
      return "OK>";
    }
    if (this.noDataPids.has(cmd)) {
      return "NO DATA>";
    }
    const oneByte = (value: number): string => value.toString(16).toUpperCase().padStart(2, "0");
    if (cmd === "0106") {
      return `7E8 03 41 06 ${oneByte(this.state.stftByte)} 00 00 00 00>`;
    }
    if (cmd === "0107") {
      return `7E8 03 41 07 ${oneByte(this.state.ltftByte)} 00 00 00 00>`;
    }
    if (cmd === "0103") {
      return `7E8 03 41 03 ${oneByte(this.state.fuelStatusByte)} 00 00 00 00>`;
    }
    if (cmd === "010F") {
      return `7E8 03 41 0F ${oneByte(this.state.iatByte)} 00 00 00 00>`;
    }
    if (cmd === "010C") {
      if (this.engineOff) {
        return "NO DATA>";
      }
      const raw = Math.round(this.state.rpm * 4);
      const hi = ((raw >> 8) & 0xff).toString(16).toUpperCase().padStart(2, "0");
      const lo = (raw & 0xff).toString(16).toUpperCase().padStart(2, "0");
      return `7E8 04 41 0C ${hi} ${lo} 00 00 00>`;
    }
    if (cmd === "010D") {
      if (this.engineOff) {
        return "NO DATA>";
      }
      return "7E8 03 41 0D 00 00 00 00 00>";
    }
    if (cmd === "0105") {
      return "7E8 03 41 05 82 00 00 00 00>";
    }
    if (cmd === "011F") {
      const hi = ((this.state.runTimeSec >> 8) & 0xff).toString(16).toUpperCase().padStart(2, "0");
      const lo = (this.state.runTimeSec & 0xff).toString(16).toUpperCase().padStart(2, "0");
      return `7E8 04 41 1F ${hi} ${lo} 00 00 00>`;
    }
    if (cmd === "0142") {
      const mv = Math.round(this.state.ecuVoltageV * 1000);
      const hi = ((mv >> 8) & 0xff).toString(16).toUpperCase().padStart(2, "0");
      const lo = (mv & 0xff).toString(16).toUpperCase().padStart(2, "0");
      return `7E8 04 41 42 ${hi} ${lo} 00 00 00>`;
    }
    return "NO DATA>";
  }
}

class ControlledTransport extends ScriptedTransport {
  public commands: string[] = [];
  public holdCommand: string | null = null;
  private releaseHold: (() => void) | null = null;
  private holdPromise: Promise<void> | null = null;

  hold(command: string): void {
    this.holdCommand = command;
    this.holdPromise = new Promise<void>((resolve) => {
      this.releaseHold = resolve;
    });
  }

  release(): void {
    this.releaseHold?.();
    this.holdPromise = null;
    this.holdCommand = null;
  }

  override async write(command: string): Promise<void> {
    this.commands.push(command.trim().toUpperCase());
    await super.write(command);
  }

  override async readUntilPrompt(): Promise<string> {
    const cmd = this.commands[this.commands.length - 1];
    if (cmd === this.holdCommand && this.holdPromise) {
      await this.holdPromise;
    }
    if (cmd === "21A0") {
      return [
        "7E9101A61A000000000",
        "7E92100000000000000",
        "7E92200007600000898",
        "7E92300000805150000",
      ].join("\r") + ">";
    }
    return super.readUntilPrompt();
  }
}

class GearFaultTransport extends ControlledTransport {
  public tcuFails = false;
  public speedKmh = 60;

  override async readUntilPrompt(): Promise<string> {
    const cmd = this.commands[this.commands.length - 1];
    if (cmd === "21A0" && this.tcuFails) {
      return "NO DATA>";
    }
    if (cmd === "010C") {
      const raw = Math.round(this.state.rpm * 4);
      const hi = ((raw >> 8) & 0xff).toString(16).toUpperCase().padStart(2, "0");
      const lo = (raw & 0xff).toString(16).toUpperCase().padStart(2, "0");
      return `7E8 04 41 0C ${hi} ${lo} 00 00 00>`;
    }
    if (cmd === "010D") {
      const hex = Math.round(this.speedKmh).toString(16).toUpperCase().padStart(2, "0");
      return `7E8 03 41 0D ${hex} 00 00 00 00 00>`;
    }
    return super.readUntilPrompt();
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PollingController", () => {
  it("captures, preserves and resets minimum crank voltage across engine stop/start", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    const elm = new Elm327Client(() => transport);
    const ticks: Array<{ runTimeSec: number | null }> = [];
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate: 38400,
        enableEcoPids: false,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
      (tick) => ticks.push(tick),
    );

    controller.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(controller.getTelemetrySnapshot().connectionState.kind).toBe("Connected");
    expect(controller.getTelemetrySnapshot().crankMinVoltageV).toBeCloseTo(14.0, 1);
    expect(ticks.length).toBeGreaterThan(0);

    // Engine stops: crank minimum resets to null
    transport.state.rpm = 0;
    transport.state.ecuVoltageV = 10.5;
    await vi.advanceTimersByTimeAsync(2600);
    expect(controller.getTelemetrySnapshot().rpm).toBe(0);
    expect(controller.getTelemetrySnapshot().crankMinVoltageV).toBeNull();

    // Starter cranks below running threshold (rpm < 300) — dip is captured
    transport.state.rpm = 200;
    transport.state.ecuVoltageV = 10.8;
    await vi.advanceTimersByTimeAsync(2600);
    expect(controller.getTelemetrySnapshot().crankMinVoltageV).toBeCloseTo(10.8, 1);

    // Engine catches and alternator brings voltage up — crank dip is preserved
    transport.state.rpm = 900;
    transport.state.ecuVoltageV = 14.0;
    await vi.advanceTimersByTimeAsync(2600);
    expect(controller.getTelemetrySnapshot().rpm).toBe(900);
    expect(controller.getTelemetrySnapshot().crankMinVoltageV).toBeCloseTo(10.8, 1);

    controller.stop();
    await Promise.resolve();
  });

  it("enters ACC standby when engine PIDs fail but ATRV answers, ticking hours with rpm 0 and pausing 4.5s", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    const elm = new Elm327Client(() => transport);
    const ticks: Array<{ runTimeSec: number | null }> = [];
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate: 38400,
        enableEcoPids: false,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
      (tick) => ticks.push(tick),
    );

    controller.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(controller.getTelemetrySnapshot().connectionState.kind).toBe("Connected");
    expect(controller.getTelemetrySnapshot().isAccStandby).toBe(false);

    transport.engineOff = true;
    transport.state.atrvV = 12.4;
    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getTelemetrySnapshot().isAccStandby).toBe(true);
    expect(controller.getTelemetrySnapshot().rpm).toBeNull();
    expect(controller.getTelemetrySnapshot().obdVoltageV).toBeCloseTo(12.4, 1);
    expect(ticks.at(-1)).toMatchObject({ rpm: 0, runTimeSec: 0 });
    const ticksInStandby = ticks.length;

    // During the 4.5 s ACC pause the transport is not polled again
    await vi.advanceTimersByTimeAsync(4000);
    expect(ticks.length).toBe(ticksInStandby);

    await vi.advanceTimersByTimeAsync(700);
    expect(ticks.length).toBeGreaterThan(ticksInStandby);

    controller.stop();
    await Promise.resolve();
  });

  it("does not declare ACC standby or emit an rpm 0 tick on a single transient engine PID error", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    transport.state.runTimeSec = 600;
    const elm = new Elm327Client(() => transport);
    const ticks: Array<{ rpm: number | null; runTimeSec: number | null }> = [];
    const standbyStates: boolean[] = [];
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate: 38400,
        enableEcoPids: false,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
      (tick) => ticks.push(tick),
    );
    controller.subscribeTelemetry((state) => standbyStates.push(state.isAccStandby));

    controller.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(controller.getTelemetrySnapshot().runTimeSec).toBe(600);
    const tickCountBefore = ticks.length;

    transport.noDataPids.add("010C");
    await vi.advanceTimersByTimeAsync(40);
    transport.noDataPids.delete("010C");
    await vi.advanceTimersByTimeAsync(300);

    expect(standbyStates.some(Boolean)).toBe(false);
    expect(controller.getTelemetrySnapshot().isAccStandby).toBe(false);
    expect(controller.getTelemetrySnapshot().connectionState.kind).toBe("Connected");
    expect(ticks.length).toBeGreaterThan(tickCountBefore);
    expect(ticks.some((tick) => tick.rpm === 0 || tick.runTimeSec === 0)).toBe(false);
    expect(controller.getTelemetrySnapshot().runTimeSec).toBe(600);

    controller.stop();
    await Promise.resolve();
  });

  it("clears stale 011F run time during ACC standby and never replays the previous trip after restart", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    transport.state.runTimeSec = 600;
    const elm = new Elm327Client(() => transport);
    const ticks: Array<{ rpm: number | null; runTimeSec: number | null }> = [];
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate: 38400,
        enableEcoPids: false,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
      (tick) => ticks.push(tick),
    );

    controller.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(controller.getTelemetrySnapshot().runTimeSec).toBe(600);

    // Engine stopped, music playing on ACC for 8 minutes; ECU 011F is gone
    transport.engineOff = true;
    transport.state.runTimeSec = 2;
    await vi.advanceTimersByTimeAsync(200);
    expect(controller.getTelemetrySnapshot().isAccStandby).toBe(true);
    expect(controller.getTelemetrySnapshot().runTimeSec).toBeNull();
    await vi.advanceTimersByTimeAsync(8 * 60_000);

    // Engine restarts: the first ticks before a fresh 011F poll must not carry 600s
    ticks.length = 0;
    transport.engineOff = false;
    await vi.advanceTimersByTimeAsync(10_000);
    const runningTicks = ticks.filter((tick) => tick.rpm !== null && tick.rpm >= 300);
    expect(runningTicks.length).toBeGreaterThan(0);
    runningTicks.forEach((tick) => {
      expect(tick.runTimeSec === null || tick.runTimeSec <= 2).toBe(true);
    });

    controller.stop();
    await Promise.resolve();
  });

  it("nulls coolant and CVVT oil temps during ACC standby so a cold start is not misread as warm", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate: 38400,
        enableEcoPids: false,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
      () => {},
    );

    controller.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(controller.getTelemetrySnapshot().coolantTempC).not.toBeNull();

    transport.engineOff = true;
    await vi.advanceTimersByTimeAsync(200);
    expect(controller.getTelemetrySnapshot().isAccStandby).toBe(true);
    expect(controller.getTelemetrySnapshot().coolantTempC).toBeNull();
    expect(controller.getTelemetrySnapshot().cvvtOilTempC).toBeNull();
    expect(controller.getTelemetrySnapshot().atfTempC).toBeNull();

    controller.stop();
    await Promise.resolve();
  });

  it("reconnectNow awaits transport disconnect before opening a new connection", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate: 38400,
        enableEcoPids: false,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
    );

    controller.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(transport.connectCount).toBe(1);

    let releaseDisconnect!: () => void;
    transport.disconnectGate = new Promise<void>((resolve) => {
      releaseDisconnect = resolve;
    });

    controller.reconnectNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.disconnectCount).toBe(1);
    expect(transport.connectCount).toBe(1);

    releaseDisconnect();
    transport.disconnectGate = null;
    await vi.advanceTimersByTimeAsync(200);
    expect(transport.connectCount).toBe(2);

    controller.stop();
    await Promise.resolve();
  });

  it("polls TCU 21A0 first and publishes gear before engine PIDs finish", async () => {
    vi.useFakeTimers();
    const transport = new ControlledTransport();
    transport.hold("010C");
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(() => transport, elm, {
      baudRate: 38400,
      enableEcoPids: false,
      tcuConfig: DEFAULT_TCU_CONFIG,
    });
    const seenGears: string[] = [];
    controller.subscribeTelemetry((state) => {
      seenGears.push(state.gear);
    });

    controller.start();
    await vi.advanceTimersByTimeAsync(120);

    expect(transport.commands.indexOf("21A0")).toBeGreaterThanOrEqual(0);
    expect(transport.commands.indexOf("21A0")).toBeLessThan(
      transport.commands.indexOf("010C"),
    );
    expect(controller.getTelemetrySnapshot().gear).toBe("5");
    expect(controller.getTelemetrySnapshot().selector).toBe("D");
    expect(seenGears).toContain("5");

    transport.release();
    await vi.advanceTimersByTimeAsync(60);
    controller.stop();
    await Promise.resolve();
  });

  it("holds the last TCU gear through a single failed TCU poll instead of flashing an estimated gear", async () => {
    vi.useFakeTimers();
    const transport = new GearFaultTransport();
    transport.state.rpm = 3000;
    transport.speedKmh = 60;
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(() => transport, elm, {
      baudRate: 38400,
      enableEcoPids: false,
      tcuConfig: DEFAULT_TCU_CONFIG,
    });
    const seenGears: string[] = [];
    controller.subscribeTelemetry((state) => {
      seenGears.push(state.gear);
    });

    controller.start();
    await vi.advanceTimersByTimeAsync(120);
    expect(controller.getTelemetrySnapshot().gear).toBe("5");
    expect(controller.getTelemetrySnapshot().selector).toBe("D");

    transport.tcuFails = true;
    const firstGearIndex = seenGears.indexOf("5");
    await vi.advanceTimersByTimeAsync(300);
    expect(controller.getTelemetrySnapshot().gear).toBe("5");
    const gearsAfterFailure = seenGears.slice(firstGearIndex);
    expect(gearsAfterFailure.every((gear) => gear === "5")).toBe(true);

    transport.tcuFails = false;
    await vi.advanceTimersByTimeAsync(120);
    expect(controller.getTelemetrySnapshot().gear).toBe("5");

    controller.stop();
    await Promise.resolve();
  });

  it("drops the held gear after 5 consecutive failed TCU polls", async () => {
    vi.useFakeTimers();
    const transport = new GearFaultTransport();
    transport.state.rpm = 3000;
    transport.speedKmh = 60;
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(() => transport, elm, {
      baudRate: 38400,
      enableEcoPids: false,
      tcuConfig: { ...DEFAULT_TCU_CONFIG, useGearFallback: false },
    });

    controller.start();
    await vi.advanceTimersByTimeAsync(120);
    expect(controller.getTelemetrySnapshot().gear).toBe("5");

    transport.tcuFails = true;
    // 3 misses, then 4 s backoff between further attempts: still held after a short outage
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getTelemetrySnapshot().gear).toBe("5");

    // 5th miss happens after two backoff intervals
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getTelemetrySnapshot().gear).toBe("—");

    controller.stop();
    await Promise.resolve();
  });

  it("does not inherit the previous session gear after reconnect", async () => {
    vi.useFakeTimers();
    const transport = new GearFaultTransport();
    transport.state.rpm = 3000;
    transport.speedKmh = 60;
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(() => transport, elm, {
      baudRate: 38400,
      enableEcoPids: false,
      tcuConfig: { ...DEFAULT_TCU_CONFIG, useGearFallback: false },
    });

    controller.start();
    await vi.advanceTimersByTimeAsync(120);
    expect(controller.getTelemetrySnapshot().gear).toBe("5");

    transport.tcuFails = true;
    controller.reconnectNow();
    await vi.advanceTimersByTimeAsync(600);
    expect(controller.getTelemetrySnapshot().gear).toBe("—");

    controller.stop();
    await Promise.resolve();
  });

  it("spreads slow PIDs one per cycle and keeps 21A0 at the head of every cycle", async () => {
    vi.useFakeTimers();
    const transport = new ControlledTransport();
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(() => transport, elm, {
      baudRate: 38400,
      enableEcoPids: false,
      tcuConfig: DEFAULT_TCU_CONFIG,
    });

    controller.start();
    await vi.advanceTimersByTimeAsync(2700);
    controller.stop();
    await Promise.resolve();

    const slowCommands = new Set([
      "0105",
      "2101",
      "011F",
      "0142",
      "0107",
      "0103",
      "010F",
      "ATRV",
    ]);
    const cycleStarts = transport.commands
      .map((cmd, idx) => (cmd === "ATSH 7E1" ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(cycleStarts.length).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < cycleStarts.length - 1; i += 1) {
      const cycle = transport.commands.slice(cycleStarts[i], cycleStarts[i + 1]);
      expect(cycle[1]).toBe("21A0");
      expect(cycle).toContain("010C");
      expect(cycle).toContain("010D");
      expect(cycle).toContain("0106");
      const slowInCycle = cycle.filter((cmd) => slowCommands.has(cmd));
      expect(slowInCycle.length).toBeLessThanOrEqual(1);
    }
  });

  it("publishes STFT, LTFT, fuel system status and IAT, clearing a field on NO DATA", async () => {
    vi.useFakeTimers();
    const transport = new ScriptedTransport();
    transport.state.stftByte = 0x90; // +12.5 %
    transport.state.ltftByte = 0x70; // -12.5 %
    transport.state.fuelStatusByte = 0x02; // closed loop
    transport.state.iatByte = 0x44; // +28 °C
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(() => transport, elm, {
      baudRate: 38400,
      enableEcoPids: false,
      tcuConfig: DEFAULT_TCU_CONFIG,
    });

    controller.start();
    await vi.advanceTimersByTimeAsync(600);
    let snapshot = controller.getTelemetrySnapshot();
    expect(snapshot.stftPct).toBeCloseTo(12.5, 1);
    expect(snapshot.ltftPct).toBeCloseTo(-12.5, 1);
    expect(snapshot.fuelSystemStatus).toBe("closed");
    expect(snapshot.intakeAirTempC).toBe(28);

    transport.noDataPids.add("0107");
    await vi.advanceTimersByTimeAsync(2700);
    snapshot = controller.getTelemetrySnapshot();
    expect(snapshot.ltftPct).toBeNull();
    expect(snapshot.stftPct).toBeCloseTo(12.5, 1);
    expect(snapshot.fuelSystemStatus).toBe("closed");
    expect(snapshot.intakeAirTempC).toBe(28);

    controller.stop();
    await Promise.resolve();
  });
});
