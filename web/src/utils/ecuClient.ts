import type {
  EcuConnectionState,
  TelemetryData,
} from '../types/dashboard';
import type { TelemetryState } from '../domain/model/types';
import { DEFAULT_TCU_CONFIG } from '../domain/model/defaults';
import type { EngineHoursTick } from '../domain/hours/EngineHoursTracker';
import { PollingController } from '../data/obd/PollingController';
import { Elm327Client } from '../data/obd/Elm327Client';
import type { ObdTransport } from '../data/transport/ObdTransport';
import { WebSerialTransport } from '../data/transport/WebSerialTransport';
import {
  NativeBridgeTransport,
  getNativeBridgeApi,
  isNativeTransportAvailable,
} from '../data/transport/NativeBridgeTransport';

const CONNECT_TIMEOUT_MS = 20_000;
const ELM_PROTOCOL = 'ISO 15765-4 CAN (500 kbps)';

export interface EcuClientCallbacks {
  onTelemetry: (patch: Partial<TelemetryData>) => void;
  onConnectionChange: (state: EcuConnectionState) => void;
  /** Engine hours ticks from the verified PollingController (011F watermark). */
  onHoursTick?: (tick: EngineHoursTick) => void;
}

export const INITIAL_ECU_CONNECTION: EcuConnectionState = {
  status: 'disconnected',
  transport: null,
  adapterName: null,
  protocol: null,
  lastFrameAt: null,
  errorMessage: null,
  isAccStandby: false,
};

export function isWebSerialSupported(): boolean {
  if (isNativeTransportAvailable()) {
    return true;
  }
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

interface ElmLink {
  kind: 'elm';
  transport: ObdTransport;
  elm: Elm327Client;
  controller: PollingController;
  adapterName: string;
  unsubscribe: () => void;
}

interface BridgeLink {
  kind: 'bridge';
}

type ActiveLink = ElmLink | BridgeLink;

interface PendingConnect {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
}

function parseGearNumber(gear: string): number {
  if (gear >= '1' && gear <= '6') {
    return Number(gear);
  }
  return 0;
}

export function mapSnapshotToPatch(  snapshot: TelemetryState,
): Partial<TelemetryData> | null {
  if (snapshot.connectionState.kind !== 'Connected') {
    return null;
  }
  const patch: Partial<TelemetryData> = {};
  const standby = snapshot.isAccStandby;

  if (snapshot.rpm !== null) {
    patch.rpm = snapshot.rpm;
  } else if (standby) {
    patch.rpm = 0;
  }
  if (snapshot.speedKmh !== null) {
    patch.speedKmh = snapshot.speedKmh;
  } else if (standby) {
    patch.speedKmh = 0;
  }
  const clearedFields: NonNullable<TelemetryData['availableFields']> = {};
  let hasClearedFields = false;
  if (snapshot.coolantTempC !== null) {
    patch.coolantTempC = snapshot.coolantTempC;
  } else if (standby) {
    patch.coolantTempC = 0;
    clearedFields.coolantTempC = false;
    hasClearedFields = true;
  }
  if (snapshot.cvvtOilTempC !== null) {
    patch.oilTempC = snapshot.cvvtOilTempC;
  } else if (standby) {
    patch.oilTempC = 0;
    clearedFields.oilTempC = false;
    hasClearedFields = true;
  }
  if (snapshot.atfTempC !== null) {
    patch.atfTempC = snapshot.atfTempC;
  } else if (standby) {
    patch.atfTempC = 0;
    clearedFields.atfTempC = false;
    hasClearedFields = true;
  }
  if (hasClearedFields) {
    patch.availableFields = clearedFields;
  }
  if (snapshot.mapKpa !== null) patch.mapKpa = snapshot.mapKpa;
  if (snapshot.engineLoadPct !== null) patch.engineLoadPct = snapshot.engineLoadPct;

  let selector: TelemetryData['selector'] | null = null;
  if (
    snapshot.selector === 'P' ||
    snapshot.selector === 'R' ||
    snapshot.selector === 'N' ||
    snapshot.selector === 'D'
  ) {
    selector = snapshot.selector;
  } else if (snapshot.selector === 'M') {
    selector = 'D';
  }
  if (selector) {
    patch.selector = selector;
    if (selector === 'D') {
      // PollingController already holds lastTcuGear across transient misses;
      // "—" here means the hold expired (5+ misses) or a fresh session started,
      // so explicitly emit 0 to clear any previously rendered drive gear.
      patch.gear = parseGearNumber(snapshot.gear);
    } else {
      patch.gear = 0;
    }
  } else if (snapshot.gear >= '1' && snapshot.gear <= '6') {
    patch.selector = 'D';
    patch.gear = parseGearNumber(snapshot.gear);
  }

  if (typeof snapshot.tccLocked === 'boolean') patch.tccLocked = snapshot.tccLocked;
  if (snapshot.slipRpm !== null && Number.isFinite(snapshot.slipRpm)) {
    patch.tccSlipRpm = snapshot.slipRpm;
  }
  if (snapshot.ecuVoltageV !== null && snapshot.ecuVoltageV > 0) {
    patch.ecuVoltage = snapshot.ecuVoltageV;
  }
  if (snapshot.obdVoltageV !== null && snapshot.obdVoltageV > 0) {
    patch.obdVoltage = snapshot.obdVoltageV;
  }
  if (snapshot.crankMinVoltageV !== null && snapshot.crankMinVoltageV > 0) {
    patch.minCrankVoltage = snapshot.crankMinVoltageV;
  }
  // Fuel PIDs always travel explicitly: null means "ЭБУ больше не отдаёт значение"
  // (ACC standby / NO DATA) and must clear stale trim/status in the store.
  patch.stftPct =
    snapshot.stftPct !== null && Number.isFinite(snapshot.stftPct)
      ? snapshot.stftPct
      : null;
  patch.ltftPct =
    snapshot.ltftPct !== null && Number.isFinite(snapshot.ltftPct)
      ? snapshot.ltftPct
      : null;
  patch.fuelSystemStatus =
    snapshot.fuelSystemStatus !== null ? snapshot.fuelSystemStatus : null;
  patch.intakeAirTempC =
    snapshot.intakeAirTempC !== null && Number.isFinite(snapshot.intakeAirTempC)
      ? snapshot.intakeAirTempC
      : null;
  return patch;
}

export interface StreamWatchdogInput {
  nowMs: number;
  lastFrameAtMs: number | null;
  isAccStandby: boolean;
  visibilityState: DocumentVisibilityState | string;
  visibleSinceMs: number;
  staleTimeoutMs: number;
}

/**
 * Prevents the UI freshness watchdog from tearing down background PollingController
 * when Android WebView throttles timers in a hidden/screen-off tab, while keeping
 * the 5s visible stale guard (plus a post-wake grace window so healthy polling can resume).
 */
export function shouldTriggerStreamStaleWatchdog(
  input: StreamWatchdogInput,
): boolean {
  if (input.isAccStandby || input.lastFrameAtMs === null) {
    return false;
  }
  if (input.visibilityState === 'hidden') {
    return false;
  }
  if (input.nowMs - input.visibleSinceMs <= input.staleTimeoutMs) {
    return false;
  }
  return input.nowMs - input.lastFrameAtMs > input.staleTimeoutMs;
}

export class EcuObdClient {
  private readonly callbacks: EcuClientCallbacks;
  private state: EcuConnectionState = { ...INITIAL_ECU_CONNECTION };
  private link: ActiveLink | null = null;
  private pending: PendingConnect | null = null;
  private lastFrameAt: number | null = null;
  private latestRunTimeSec: number | null = null;
  private accStandby = false;

  constructor(callbacks: EcuClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getConnectionState(): EcuConnectionState {
    return this.state;
  }

  public getLastFrameAt(): number | null {
    return this.lastFrameAt;
  }

  public getLatestRunTimeSec(): number | null {
    return this.latestRunTimeSec;
  }

  public isAccStandby(): boolean {
    return this.accStandby;
  }

  /** Forces the next query to resend ATSH after native background polling touched the header. */
  public resetHeaderCache(): void {
    if (this.link?.kind === 'elm') {
      this.link.elm.resetHeaderCache();
    }
  }

  private emitState(patch: Partial<EcuConnectionState>): void {
    const next = { ...this.state, ...patch };
    if (next.status !== 'connected') {
      next.isAccStandby = false;
    }
    this.state = next;
    this.callbacks.onConnectionChange(this.state);
  }

  private settlePending(err?: Error): void {
    const pending = this.pending;
    if (!pending || pending.settled) return;
    pending.settled = true;
    this.pending = null;
    globalThis.clearTimeout(pending.timer);
    if (err) {
      pending.reject(err);
    } else {
      pending.resolve();
    }
  }

  private async teardown(emitReset: boolean): Promise<void> {
    this.settlePending(new Error('Подключение прервано'));
    const link = this.link;
    this.link = null;
    this.lastFrameAt = null;
    this.latestRunTimeSec = null;
    this.accStandby = false;

    if (link?.kind === 'elm') {
      link.unsubscribe();
      link.controller.stop();
      try {
        await link.transport.disconnect();
      } catch (error) {
        console.warn('Не удалось отключить транспорт ELM327', error);
      }
      link.elm.resetHeaderCache();
    }

    if (emitReset) {
      this.state = { ...INITIAL_ECU_CONNECTION };
      this.callbacks.onConnectionChange(this.state);
    }
  }

  public async connectSerial(baudRate = 38400): Promise<void> {
    const nativeApi = getNativeBridgeApi();
    if (nativeApi === null && !isWebSerialSupported()) {
      const msg = 'Web Serial API не поддерживается в этом браузере.';
      this.emitState({
        status: 'error',
        transport: null,
        adapterName: null,
        protocol: null,
        lastFrameAt: null,
        errorMessage: msg,
      });
      throw new Error(msg);
    }

    const adapterLabel = nativeApi !== null ? 'USB ELM327 (CH340)' : 'USB ELM327';
    this.emitState({
      status: 'connecting',
      transport: 'serial',
      adapterName: adapterLabel,
      protocol: null,
      lastFrameAt: null,
      errorMessage: null,
    });
    await this.teardown(false);

    const transport: ObdTransport =
      nativeApi !== null ? new NativeBridgeTransport(nativeApi) : new WebSerialTransport();
    if (nativeApi === null) {
      try {
        const webSerial = transport as WebSerialTransport;
        if (!webSerial.hasSelectedPort()) {
          await webSerial.requestUsbPort();
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Не удалось выбрать USB-порт адаптера';
        this.emitState({
          status: 'error',
          transport: null,
          adapterName: null,
          protocol: null,
          lastFrameAt: null,
          errorMessage: message,
        });
        throw err instanceof Error ? err : new Error(message);
      }
    }

    await this.connectElm(transport, adapterLabel, baudRate);
  }

  private async connectElm(
    transport: ObdTransport,
    adapterName: string,
    baudRate: number,
  ): Promise<void> {
    const elm = new Elm327Client(() => transport);
    const controller = new PollingController(
      () => transport,
      elm,
      {
        baudRate,
        enableEcoPids: true,
        tcuConfig: DEFAULT_TCU_CONFIG,
      },
      (tick) => {
        if (tick.runTimeSec !== null) {
          this.latestRunTimeSec = tick.runTimeSec;
        }
        this.callbacks.onHoursTick?.(tick);
      },
    );

    let telemetryUnsubscribe: (() => void) | null = null;
    const link: ElmLink = {
      kind: 'elm',
      transport,
      elm,
      controller,
      adapterName,
      unsubscribe: () => {
        telemetryUnsubscribe?.();
        telemetryUnsubscribe = null;
      },
    };

    const outcome = new Promise<void>((resolve, reject) => {
      const timer = globalThis.setTimeout(() => {
        this.settlePending(new Error('Таймаут подключения к адаптеру ELM327'));
      }, CONNECT_TIMEOUT_MS);
      this.pending = { resolve, reject, timer, settled: false };
    });

    telemetryUnsubscribe = controller.subscribeTelemetry((snapshot) => {
      this.handleElmSnapshot(link, snapshot);
    });
    this.link = link;
    controller.start();

    try {
      await outcome;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Не удалось подключиться к ELM327';
      if (this.link === link) {
        await this.teardown(false);
        this.emitState({
          status: 'error',
          transport: null,
          adapterName: null,
          protocol: null,
          lastFrameAt: null,
          errorMessage: message,
        });
      }
      throw err instanceof Error ? err : new Error(message);
    }
  }

  private handleElmSnapshot(link: ElmLink, snapshot: TelemetryState): void {
    if (this.link !== link) {
      return;
    }
    const kind = snapshot.connectionState.kind;

    if (kind === 'Error') {
      const message =
        snapshot.lastError ??
        (snapshot.connectionState.kind === 'Error'
          ? snapshot.connectionState.message
          : null) ??
        'Ошибка связи с ЭБУ';
      if (this.pending) {
        this.settlePending(new Error(message));
        return;
      }
      this.lastFrameAt = null;
      this.accStandby = false;
      if (this.state.status !== 'error' || this.state.errorMessage !== message) {
        this.emitState({
          status: 'error',
          transport: 'serial',
          adapterName: link.adapterName,
          protocol: this.state.protocol,
          lastFrameAt: null,
          errorMessage: message,
        });
      }
      return;
    }

    if (
      kind === 'Connecting' ||
      kind === 'Initializing' ||
      kind === 'Reconnecting' ||
      kind === 'WaitingForPermission'
    ) {
      if (this.pending) {
        return;
      }
      this.lastFrameAt = null;
      if (this.state.status !== 'connecting') {
        this.emitState({
          status: 'connecting',
          transport: 'serial',
          adapterName: link.adapterName,
          protocol: this.state.protocol,
          lastFrameAt: null,
          errorMessage: null,
        });
      }
      return;
    }

    if (kind === 'Connected') {
      const now = Date.now();
      this.lastFrameAt = now;
      this.accStandby = snapshot.isAccStandby === true;
      this.settlePending();

      const patch = mapSnapshotToPatch(snapshot);
      if (
        this.state.status !== 'connected' ||
        this.state.errorMessage !== null ||
        this.state.transport !== 'serial' ||
        this.state.isAccStandby !== this.accStandby
      ) {
        this.emitState({
          status: 'connected',
          transport: 'serial',
          adapterName: link.adapterName,
          protocol: ELM_PROTOCOL,
          lastFrameAt: now,
          errorMessage: null,
          isAccStandby: this.accStandby,
        });
      }
      if (patch && Object.keys(patch).length > 0) {
        this.callbacks.onTelemetry(patch);
      }
    }
  }

  public markBridgeActive(adapterName = 'Android ГУ Bridge'): void {
    const now = Date.now();
    if (
      this.state.status === 'connected' &&
      this.state.transport === 'bridge' &&
      this.state.adapterName === adapterName &&
      this.state.errorMessage === null
    ) {
      this.lastFrameAt = now;
      return;
    }
    if (this.link !== null && this.link.kind !== 'bridge') {
      void this.teardown(false);
    }
    if (this.link === null) {
      this.link = { kind: 'bridge' };
    }
    this.lastFrameAt = now;
    this.accStandby = false;
    this.emitState({
      status: 'connected',
      transport: 'bridge',
      adapterName,
      protocol: ELM_PROTOCOL,
      lastFrameAt: now,
      errorMessage: null,
      isAccStandby: false,
    });
  }

  public markStreamStale(
    errorMessage = 'Потерян поток данных от ЭБУ (> 5 с). Показания сброшены.',
  ): void {
    if (this.state.status !== 'connected') return;
    const link = this.link;
    void this.teardown(false);
    const transport = link?.kind === 'elm' ? 'serial' : null;
    const adapterName = link?.kind === 'elm' ? link.adapterName : this.state.adapterName;
    this.emitState({
      status: 'error',
      transport,
      adapterName,
      lastFrameAt: null,
      errorMessage,
    });
  }

  public async disconnect(): Promise<void> {
    await this.teardown(true);
  }
}
