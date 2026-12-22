import { DEFAULT_TELEMETRY_STATE } from "../../domain/model/defaults";
import type {
  ConnectionState,
  GearState,
  PollingRuntimeConfig,
  SelectorState,
  TelemetryState,
} from "../../domain/model/types";
import { GearEstimator } from "../../domain/parser/GearEstimator";
import { HyundaiTcuParser } from "../../domain/parser/HyundaiTcuParser";
import { StandardPidParser } from "../../domain/parser/StandardPidParser";
import type { EngineHoursTick } from "../../domain/hours/EngineHoursTracker";
import type { ObdTransport } from "../transport/ObdTransport";
import type { Elm327Client } from "./Elm327Client";
import { waitForDelay, waitForNextCycle } from "./backgroundTick";

const ENGINE_HEADER = "7E0";
const SLOW_POLL_INTERVAL_MS = 2500;
const SLOW_SWEEP_STEPS = 8;
const TCU_BACKOFF_INTERVAL_MS = 4000;
const RECONNECT_DELAY_MS = 2500;
const CYCLE_IDLE_DELAY_MS = 40;
const ACC_POLL_DELAY_USB_MS = 4500;
// A single failed engine cycle must not be mistaken for ACC standby (would close the trip).
const ACC_STANDBY_CONFIRM_COUNT = 2;
const MAX_CONSECUTIVE_ENGINE_ERRORS = 3;
const HZ_WINDOW_SIZE = 10;
// Consecutive failed TCU polls after which the held gear is considered stale.
const TCU_GEAR_HOLD_MAX_MISSES = 5;
const NON_FATAL_LOG_THROTTLE_MS = 60_000;

function sleep(ms: number): Promise<void> {
  return waitForDelay(ms);
}

function getMonotonicMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

// Elm327Client throws on any ELM error token; only NO DATA means the PID is unsupported/absent.
function isNoDataError(err: unknown): boolean {
  return err instanceof Error && err.message.toUpperCase().includes("NO DATA");
}

export class PollingController {
  private readonly transportProvider: () => ObdTransport;
  private readonly elmClient: Elm327Client;
  private readonly onHoursTick?: (tick: EngineHoursTick) => void;
  private readonly telemetryListeners = new Set<(state: TelemetryState) => void>();
  private readonly nonFatalErrorLoggedAt = new Map<string, number>();

  private telemetryState: TelemetryState = { ...DEFAULT_TELEMETRY_STATE };
  private config: PollingRuntimeConfig;
  private running = false;
  private paused = false;
  private loopEpoch = 0;

  constructor(
    transportProvider: () => ObdTransport,
    elmClient: Elm327Client,
    initialConfig: PollingRuntimeConfig,
    onHoursTick?: (tick: EngineHoursTick) => void,
  ) {
    this.transportProvider = transportProvider;
    this.elmClient = elmClient;
    this.config = initialConfig;
    this.onHoursTick = onHoursTick;
  }

  getTelemetrySnapshot(): TelemetryState {
    return this.telemetryState;
  }

  subscribeTelemetry(listener: (state: TelemetryState) => void): () => void {
    this.telemetryListeners.add(listener);
    listener(this.telemetryState);
    return () => {
      this.telemetryListeners.delete(listener);
    };
  }

  updateConfig(nextConfig: PollingRuntimeConfig): void {
    const transportChanged = this.config.baudRate !== nextConfig.baudRate;

    this.config = nextConfig;

    if (transportChanged && this.running) {
      this.reconnectNow();
    }
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.loopEpoch += 1;
    void this.runConnectionLoop(this.loopEpoch);
  }

  stop(): void {
    this.running = false;
    this.loopEpoch += 1;
    void this.transportProvider().disconnect();
    this.elmClient.resetHeaderCache();
    this.updateTelemetry({
      connectionState: { kind: "Disconnected" },
      pollingHz: 0,
      isAccStandby: false,
    });
  }

  pausePolling(): void {
    this.paused = true;
  }

  resumePolling(): void {
    this.elmClient.resetHeaderCache();
    this.paused = false;
  }

  reconnectNow(): void {
    if (!this.running) {
      this.start();
      return;
    }
    const epoch = ++this.loopEpoch;
    this.elmClient.resetHeaderCache();
    void (async () => {
      try {
        await this.transportProvider().disconnect();
      } catch (err) {
        this.recordNonFatalError("reconnect:disconnect", err);
      }
      if (!this.running || epoch !== this.loopEpoch) {
        return;
      }
      void this.runConnectionLoop(epoch);
    })();
  }

  private async runConnectionLoop(epoch: number): Promise<void> {
    while (this.running && epoch === this.loopEpoch) {
      const transport = this.transportProvider();
      const baudRate = this.config.baudRate;

      try {
        this.updateTelemetry({
          connectionState: { kind: "Connecting" },
          pollingHz: 0,
          isAccStandby: false,
          lastError: null,
          // A new session must not carry engine run time from the previous one
          runTimeSec: null,
          // A new session must not display a gear confirmed by the previous one
          gear: "—",
          stftPct: null,
          ltftPct: null,
          fuelSystemStatus: null,
          intakeAirTempC: null,
        });

        await transport.connect(baudRate);
        if (!this.running || epoch !== this.loopEpoch) {
          await transport.disconnect();
          return;
        }

        this.updateTelemetry({ connectionState: { kind: "Initializing" } });
        await this.elmClient.initialize();

        if (!this.running || epoch !== this.loopEpoch) {
          await transport.disconnect();
          return;
        }

        this.updateTelemetry({
          connectionState: { kind: "Connected" },
          lastError: null,
        });

        await this.runPollingSession(transport, epoch);
        if (!this.running || epoch !== this.loopEpoch) {
          await transport.disconnect();
          return;
        }

        await this.handleDisconnect(transport, "Связь с адаптером прервана", epoch);
      } catch (err) {
        if (!this.running || epoch !== this.loopEpoch) {
          await transport.disconnect();
          return;
        }
        const msg = err instanceof Error ? err.message : "Неизвестная ошибка обмена";
        await this.handleDisconnect(transport, msg, epoch);
      }

      if (!this.running || epoch !== this.loopEpoch) {
        return;
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  private async runPollingSession(transport: ObdTransport, epoch: number): Promise<void> {
    let consecutiveEngineErrors = 0;
    let consecutiveAccProbes = 0;
    let consecutiveTcuErrors = 0;
    let lastSlowPollAtMs = 0;
    let slowStepIndex = 0;
    let lastTcuAttemptAtMs = 0;
    // Gear confirmed by the TCU in THIS session only (never inherited across reconnects)
    let lastTcuGear: GearState = "—";
    let tcuWarning: string | null = null;
    let crankMinV: number | null = this.telemetryState.crankMinVoltageV;
    let wasEngineRunning = false;
    const cycleTimestamps: number[] = [];

    while (this.running && epoch === this.loopEpoch && transport.isConnected()) {
      if (this.paused) {
        this.updateTelemetry({ pollingHz: 0 });
        await sleep(120);
        continue;
      }

      const tcuCfg = this.config.tcuConfig;
      const nowMs = Date.now();
      let hadEngineSuccess = false;

      // 1. TCU Loop first (Hyundai 7E1 21A0): Gear + Selector + ATF + TCC + Slip in one frame.
      // Results are published immediately so the gear display does not wait for engine/slow PIDs.
      let nextAtf = this.telemetryState.atfTempC;
      let nextGear: GearState = this.telemetryState.gear;
      let nextSelector: SelectorState = this.telemetryState.selector;
      let nextTcc: boolean | null = this.telemetryState.tccLocked;
      let nextSlip: number | null = this.telemetryState.slipRpm;
      let gearFromTcu = false;

      const tcuInBackoff =
        consecutiveTcuErrors >= 3 && nowMs - lastTcuAttemptAtMs < TCU_BACKOFF_INTERVAL_MS;

      if (!tcuInBackoff && !this.telemetryState.isAccStandby) {
        lastTcuAttemptAtMs = nowMs;
        try {
          const tcuRaw = await this.elmClient.queryPid(tcuCfg.header, tcuCfg.pid, 1200);
          const parsedTcu = HyundaiTcuParser.parse(tcuRaw, tcuCfg);
          if (parsedTcu !== null) {
            consecutiveTcuErrors = 0;
            tcuWarning = null;
            const patch: { -readonly [K in keyof TelemetryState]?: TelemetryState[K] } = {};
            if (parsedTcu.atfTempC !== null) {
              nextAtf = parsedTcu.atfTempC;
              patch.atfTempC = parsedTcu.atfTempC;
            }
            if (parsedTcu.selector !== "—") {
              nextSelector = parsedTcu.selector;
              patch.selector = parsedTcu.selector;
            }
            if (parsedTcu.tccLocked !== null) {
              nextTcc = parsedTcu.tccLocked;
              patch.tccLocked = parsedTcu.tccLocked;
            }
            if (parsedTcu.slipRpm !== null) {
              nextSlip = parsedTcu.slipRpm;
              patch.slipRpm = parsedTcu.slipRpm;
            }
            if (parsedTcu.gear !== "—") {
              nextGear = parsedTcu.gear;
              lastTcuGear = parsedTcu.gear;
              gearFromTcu = true;
              patch.gear = parsedTcu.gear;
            }
            if (Object.keys(patch).length > 0) {
              this.updateTelemetry(patch);
            }
          } else {
            consecutiveTcuErrors += 1;
          }
        } catch {
          consecutiveTcuErrors += 1;
          tcuWarning = `Нет ответа от ${tcuCfg.header} (${tcuCfg.pid})`;
        }
      }

      // 2. Fast Engine Loop (7E0): RPM + Speed (+ optional Eco MAP/Load)
      let nextRpm = this.telemetryState.rpm;
      let nextSpeed = this.telemetryState.speedKmh;
      let nextMap = this.config.enableEcoPids ? this.telemetryState.mapKpa : null;
      let nextLoad = this.config.enableEcoPids ? this.telemetryState.engineLoadPct : null;

      try {
        const rpmRaw = await this.elmClient.queryPid(ENGINE_HEADER, "010C");
        const parsedRpm = StandardPidParser.parseRpm(rpmRaw);
        if (parsedRpm !== null) {
          nextRpm = parsedRpm;
        }

        const speedRaw = await this.elmClient.queryPid(ENGINE_HEADER, "010D");
        const parsedSpeed = StandardPidParser.parseSpeedKmh(speedRaw);
        if (parsedSpeed !== null) {
          nextSpeed = parsedSpeed;
        }

        if (this.config.enableEcoPids) {
          try {
            const mapRaw = await this.elmClient.queryPid(ENGINE_HEADER, "010B");
            const parsedMap = StandardPidParser.parseMapKpa(mapRaw);
            if (parsedMap !== null) nextMap = parsedMap;
          } catch (err) {
            this.recordNonFatalError("pid:010B", err);
          }
          try {
            const loadRaw = await this.elmClient.queryPid(ENGINE_HEADER, "0104");
            const parsedLoad = StandardPidParser.parseEngineLoadPct(loadRaw);
            if (parsedLoad !== null) nextLoad = parsedLoad;
          } catch (err) {
            this.recordNonFatalError("pid:0104", err);
          }
        }

        hadEngineSuccess = true;
        consecutiveEngineErrors = 0;
        consecutiveAccProbes = 0;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Ошибка ЭБУ 7E0";
        // Check if adapter itself is alive (ACC parking mode: head unit on, ECU asleep)
        try {
          const atrvRaw = await this.elmClient.queryAtCommand("ATRV");
          const parsedAtrv = StandardPidParser.parseAtrvVoltage(atrvRaw);
          if (parsedAtrv !== null) {
            consecutiveEngineErrors = 0;
            consecutiveAccProbes += 1;
            if (consecutiveAccProbes < ACC_STANDBY_CONFIRM_COUNT) {
              this.updateTelemetry({ lastError: msg });
              await sleep(CYCLE_IDLE_DELAY_MS);
              continue;
            }
            wasEngineRunning = false;
            slowStepIndex = 0;
            lastSlowPollAtMs = 0;
            lastTcuGear = "—";
            this.onHoursTick?.({
              rpm: 0,
              speedKmh: 0,
              coolantTempC: null,
              runTimeSec: 0,
              nowMonoMs: getMonotonicMs(),
              nowWallMs: Date.now(),
            });
            this.updateTelemetry({
              connectionState: { kind: "Connected" },
              isAccStandby: true,
              rpm: null,
              speedKmh: null,
              ecuVoltageV: null,
              obdVoltageV: parsedAtrv,
              stftPct: null,
              ltftPct: null,
              fuelSystemStatus: null,
              intakeAirTempC: null,
              // ECU is asleep: 011F from the previous trip must not leak into the next start
              runTimeSec: null,
              // Temps/pressures from the previous trip must not leak into the next cold start
              coolantTempC: null,
              cvvtOilTempC: null,
              atfTempC: null,
              mapKpa: null,
              engineLoadPct: null,
              pollingHz: 0,
              lastError: null,
            });
            await sleep(ACC_POLL_DELAY_USB_MS);
            continue;
          }
        } catch (atrvErr) {
          // Adapter also unresponsive — proceed with normal reconnect error tracking
          this.recordNonFatalError("acc:ATRV", atrvErr);
        }

        consecutiveEngineErrors += 1;
        this.updateTelemetry({ lastError: msg });
        if (consecutiveEngineErrors >= MAX_CONSECUTIVE_ENGINE_ERRORS) {
          return;
        }
      }

      // 3. Slow Engine Loop: one query per cycle, sweep restarted every 2.5s
      // (Voltage 0142, Coolant, CVVT Oil 2101, RunTime 011F, LTFT 0107, Fuel loop 0103, IAT 010F, ATRV)
      // so 21A0 never waits for a burst. STFT 0106 is polled every cycle for a live lambda trace.
      let nextCoolant = this.telemetryState.coolantTempC;
      let nextCvvtOil = this.telemetryState.cvvtOilTempC;
      let nextRunTimeSec = this.telemetryState.runTimeSec;
      let nextEcuV = this.telemetryState.ecuVoltageV;
      let nextObdV = this.telemetryState.obdVoltageV;
      let nextStft = this.telemetryState.stftPct;
      let nextLtft = this.telemetryState.ltftPct;
      let nextFuelStatus = this.telemetryState.fuelSystemStatus;
      let nextIat = this.telemetryState.intakeAirTempC;

      if (hadEngineSuccess) {
        try {
          const stftRaw = await this.elmClient.queryPid(ENGINE_HEADER, "0106");
          nextStft = StandardPidParser.parseStftPct(stftRaw);
        } catch (err) {
          if (isNoDataError(err)) nextStft = null;
          // Otherwise keep last valid STFT
        }
      }

      if (hadEngineSuccess) {
        const sweepDue =
          lastSlowPollAtMs === 0 || nowMs - lastSlowPollAtMs >= SLOW_POLL_INTERVAL_MS;
        if (slowStepIndex >= SLOW_SWEEP_STEPS && sweepDue) {
          slowStepIndex = 0;
        }
        if (slowStepIndex === 0 && sweepDue) {
          lastSlowPollAtMs = nowMs;
        }
      }

      if (hadEngineSuccess && slowStepIndex < SLOW_SWEEP_STEPS) {
        const slowStep = slowStepIndex;
        slowStepIndex += 1;

        if (slowStep === 0) {
          try {
            const vRaw = await this.elmClient.queryPid(ENGINE_HEADER, "0142");
            const parsedV = StandardPidParser.parseControlModuleVoltage(vRaw);
            if (parsedV !== null) {
              nextEcuV = parsedV;
              const isRunningNow = nextRpm !== null && nextRpm >= 300;
              if (isRunningNow && !wasEngineRunning) {
                // Preserve a crank dip captured before rpm crossed the running threshold
                crankMinV =
                  crankMinV === null ? parsedV : Math.min(crankMinV, parsedV);
              } else if (crankMinV === null || parsedV < crankMinV) {
                crankMinV = parsedV;
              }
            }
          } catch (err) {
            // Keep last valid ECU voltage
            this.recordNonFatalError("pid:0142", err);
          }
        } else if (slowStep === 1) {
          try {
            const coolantRaw = await this.elmClient.queryPid(ENGINE_HEADER, "0105");
            const parsed = StandardPidParser.parseCoolantTempC(coolantRaw);
            if (parsed !== null) nextCoolant = parsed;
          } catch (err) {
            // Keep last valid coolant
            this.recordNonFatalError("pid:0105", err);
          }
        } else if (slowStep === 2) {
          try {
            const oilRaw = await this.elmClient.queryPid(ENGINE_HEADER, "2101", 1200);
            const parsedOil = StandardPidParser.parseCvvtOilTempC(oilRaw);
            if (parsedOil !== null) nextCvvtOil = parsedOil;
          } catch (err) {
            // Keep last valid CVVT oil temp
            this.recordNonFatalError("pid:2101", err);
          }
        } else if (slowStep === 3) {
          try {
            const runRaw = await this.elmClient.queryPid(ENGINE_HEADER, "011F");
            const parsedRun = StandardPidParser.parseRunTimeSec(runRaw);
            if (parsedRun !== null) nextRunTimeSec = parsedRun;
          } catch (err) {
            // Keep last valid run time
            this.recordNonFatalError("pid:011F", err);
          }
        } else if (slowStep === 4) {
          try {
            const ltftRaw = await this.elmClient.queryPid(ENGINE_HEADER, "0107");
            nextLtft = StandardPidParser.parseLtftPct(ltftRaw);
          } catch (err) {
            if (isNoDataError(err)) nextLtft = null;
          }
        } else if (slowStep === 5) {
          try {
            const statusRaw = await this.elmClient.queryPid(ENGINE_HEADER, "0103");
            nextFuelStatus = StandardPidParser.parseFuelSystemStatus(statusRaw);
          } catch (err) {
            if (isNoDataError(err)) nextFuelStatus = null;
          }
        } else if (slowStep === 6) {
          try {
            const iatRaw = await this.elmClient.queryPid(ENGINE_HEADER, "010F");
            nextIat = StandardPidParser.parseIntakeAirTempC(iatRaw);
          } catch (err) {
            if (isNoDataError(err)) nextIat = null;
          }
        } else {
          try {
            const atrvRaw = await this.elmClient.queryAtCommand("ATRV");
            const parsedAtrv = StandardPidParser.parseAtrvVoltage(atrvRaw);
            if (parsedAtrv !== null) nextObdV = parsedAtrv;
          } catch (err) {
            // Keep last valid ATRV
            this.recordNonFatalError("cmd:ATRV", err);
          }
        }
      }

      if (nextRpm !== null && nextRpm >= 300) {
        wasEngineRunning = true;
      } else if (nextRpm === 0) {
        wasEngineRunning = false;
        crankMinV = null;
      }

      if (!gearFromTcu) {
        const holdExpired = consecutiveTcuErrors >= TCU_GEAR_HOLD_MAX_MISSES;
        const leftDrive = nextSelector !== "D" && nextSelector !== "M";
        if (holdExpired || leftDrive) {
          // Stale hold: drop it so the display (below) is refreshed instead of stuck
          lastTcuGear = "—";
        }
        if (lastTcuGear !== "—") {
          // Hold the last confirmed TCU gear through transient misses; RPM/speed
          // estimation can pick a neighboring gear and causes visible flicker.
          nextGear = lastTcuGear;
        } else if (tcuCfg.useGearFallback) {
          nextGear = GearEstimator.estimate(nextRpm, nextSpeed);
        } else {
          nextGear = "—";
        }
      }

      let hz = this.telemetryState.pollingHz;
      if (hadEngineSuccess) {
        const finishedMs = Date.now();
        cycleTimestamps.push(finishedMs);
        while (cycleTimestamps.length > HZ_WINDOW_SIZE) {
          cycleTimestamps.shift();
        }
        if (cycleTimestamps.length >= 2) {
          const first = cycleTimestamps[0];
          const last = cycleTimestamps[cycleTimestamps.length - 1];
          if (first !== undefined && last !== undefined) {
            const spanSec = (last - first) / 1000.0;
            if (spanSec > 0.05) {
              hz = (cycleTimestamps.length - 1) / spanSec;
            }
          }
        }

        this.onHoursTick?.({
          rpm: nextRpm,
          speedKmh: nextSpeed,
          coolantTempC: nextCoolant,
          runTimeSec: nextRunTimeSec,
          nowMonoMs: getMonotonicMs(),
          nowWallMs: Date.now(),
        });
      }

      this.updateTelemetry({
        connectionState: { kind: "Connected" },
        isAccStandby: false,
        rpm: nextRpm,
        speedKmh: nextSpeed,
        coolantTempC: nextCoolant,
        cvvtOilTempC: nextCvvtOil,
        atfTempC: nextAtf,
        gear: nextGear,
        selector: nextSelector,
        tccLocked: nextTcc,
        slipRpm: nextSlip,
        runTimeSec: nextRunTimeSec,
        ecuVoltageV: nextEcuV,
        obdVoltageV: nextObdV,
        crankMinVoltageV: crankMinV,
        mapKpa: nextMap,
        engineLoadPct: nextLoad,
        stftPct: nextStft,
        ltftPct: nextLtft,
        fuelSystemStatus: nextFuelStatus,
        intakeAirTempC: nextIat,
        pollingHz: hz,
        lastError: hadEngineSuccess ? tcuWarning : this.telemetryState.lastError,
      });

      await waitForNextCycle(CYCLE_IDLE_DELAY_MS);
    }
  }

  private async handleDisconnect(
    transport: ObdTransport,
    reason: string,
    epoch: number,
  ): Promise<void> {
    try {
      await transport.disconnect();
    } catch (err) {
      this.recordNonFatalError("handleDisconnect:disconnect", err);
    }
    this.elmClient.resetHeaderCache();
    if (!this.running || epoch !== this.loopEpoch) {
      return;
    }
    const errState: ConnectionState = { kind: "Error", message: reason };
    this.updateTelemetry({
      connectionState: errState,
      isAccStandby: false,
      pollingHz: 0,
      lastError: reason,
    });
  }

  private recordNonFatalError(scope: string, err: unknown): void {
    const nowMs = getMonotonicMs();
    const lastLogged = this.nonFatalErrorLoggedAt.get(scope);
    if (lastLogged !== undefined && nowMs - lastLogged < NON_FATAL_LOG_THROTTLE_MS) {
      return;
    }
    this.nonFatalErrorLoggedAt.set(scope, nowMs);
    const detail = err instanceof Error ? err.message : String(err);
    console.debug(`[PollingController] non-fatal ${scope}: ${detail}`);
  }

  private updateTelemetry(patch: Partial<TelemetryState>): void {
    this.telemetryState = {
      ...this.telemetryState,
      ...patch,
    };
    for (const listener of this.telemetryListeners) {
      listener(this.telemetryState);
    }
  }
}
