import type { ObdTransport } from "./ObdTransport";

export interface NativeObdBridgeApi {
  connect(requestId: string, baudRate: number): void;
  disconnect(requestId: string): void;
  write(requestId: string, text: string): void;
  readUntilPrompt(requestId: string, prompt: string, timeoutMs: number): void;
  transact?: (requestId: string, text: string, prompt: string, timeoutMs: number) => void;
  hasAdapter?: () => boolean;
  setEngineActive?: (active: boolean) => void;
  notifyAppReady?: () => void;
  setAccentTheme?: (themeId: string) => void;
  saveHoursBackup?: (json: string) => boolean;
  loadHoursBackup?: () => string;
  hasOverlayPermission?: () => boolean;
  requestOverlayPermission?: () => void;
  updateFloatingPill?: (payloadJson: string) => void;
  playAlertChime?: (severity: string) => void;
  shareTripFile?: (fileName: string, mimeType: string, base64: string) => boolean;
  saveTripFile?: (fileName: string, mimeType: string, base64: string) => boolean;
  getGpsStatusJson?: () => string;
  requestLocationPermission?: () => boolean;
  openLocationSettings?: () => void;
  refreshCameraDb?: () => boolean;
  getCameraStateJson?: () => string;
  setCameraEnabled?: (enabled: boolean) => boolean;
  setCameraToleranceKmh?: (toleranceKmh: number) => boolean;
  setCameraPillOverspeed?: (enabled: boolean) => boolean;
  saveCameraFeedUrl?: (url: string) => boolean;
  importCameraDb?: () => boolean;
  setCameraSoundEnabled?: (enabled: boolean) => boolean;
  setCameraHazardSoundEnabled?: (enabled: boolean) => boolean;
  setCameraSoundVolume?: (volumePercent: number) => boolean;
  setCameraSoundDuckMusic?: (enabled: boolean) => boolean;
  setCameraSoundChannel?: (channel: string) => boolean;
  setCameraWarnWithoutOverspeed?: (enabled: boolean) => boolean;
  playCameraSoundTest?: (scenario: string) => boolean;
}

type NativeCallback = (id: string, ok: boolean, payload: string) => void;

interface NativeGlobals {
  __SANTA_FE_NATIVE__?: unknown;
  __SANTA_FE_NATIVE_CALLBACK__?: NativeCallback;
}

interface PendingCall {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pendingCalls = new Map<string, PendingCall>();
let callSequence = 0;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNativeBridgeApi(value: unknown): value is NativeObdBridgeApi {
  if (!isObjectRecord(value)) {
    return false;
  }
  return (
    typeof value["connect"] === "function" &&
    typeof value["disconnect"] === "function" &&
    typeof value["write"] === "function" &&
    typeof value["readUntilPrompt"] === "function"
  );
}

export function getNativeBridgeApi(): NativeObdBridgeApi | null {
  if (typeof globalThis === "undefined") {
    return null;
  }
  const globals = globalThis as unknown as NativeGlobals;
  const api = globals.__SANTA_FE_NATIVE__;
  return isNativeBridgeApi(api) ? api : null;
}

export function isNativeTransportAvailable(): boolean {
  return getNativeBridgeApi() !== null;
}

const nativeCallback: NativeCallback = (id, ok, payload) => {
  const entry = pendingCalls.get(id);
  if (!entry) {
    return;
  }
  pendingCalls.delete(id);
  globalThis.clearTimeout(entry.timer);
  if (ok) {
    entry.resolve(payload);
  } else {
    entry.reject(new Error(payload || "Ошибка USB-моста Android"));
  }
};

function installCallback(): void {
  if (typeof globalThis === "undefined") {
    return;
  }
  (globalThis as unknown as NativeGlobals).__SANTA_FE_NATIVE_CALLBACK__ = nativeCallback;
}

function buildTimeoutError(): Error {
  return new Error("Таймаут ответа USB-моста Android");
}

export class NativeBridgeTransport implements ObdTransport {
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private connected = false;
  private readonly apiOverride: NativeObdBridgeApi | null;

  constructor(api: NativeObdBridgeApi | null = null) {
    this.apiOverride = api;
    installCallback();
  }

  private resolveApi(): NativeObdBridgeApi | null {
    return this.apiOverride ?? getNativeBridgeApi();
  }

  isConnected(): boolean {
    return this.connected;
  }

  subscribeConnection(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    listener(this.connected);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  async connect(baudRate: number): Promise<void> {
    await this.invoke("connect", [baudRate], 25_000);
    this.setConnected(true);
  }

  async disconnect(): Promise<void> {
    try {
      if (this.resolveApi() !== null) {
        await this.invoke("disconnect", [], 5_000);
      }
    } catch (error) {
      console.warn("Ошибка отключения USB-моста Android", error);
    } finally {
      this.setConnected(false);
    }
  }

  async write(command: string): Promise<void> {
    if (!this.connected) {
      throw new Error("USB CH340 порт не подключён");
    }
    const payload = command.endsWith("\r") ? command : `${command}\r`;
    await this.invoke("write", [payload], 5_000);
  }

  async readUntilPrompt(prompt = ">", timeoutMs = 1000): Promise<string> {
    if (!this.connected) {
      throw new Error("Поток чтения USB CH340 закрыт");
    }
    return this.invoke(
      "readUntilPrompt",
      [prompt, timeoutMs],
      Math.max(timeoutMs + 5_000, 8_000),
    );
  }

  async transact(command: string, prompt = ">", timeoutMs = 1000): Promise<string> {
    if (!this.connected) {
      throw new Error("USB CH340 порт не подключён");
    }
    const payload = command.endsWith("\r") ? command : `${command}\r`;
    const api = this.resolveApi();
    if (api && typeof api.transact === "function") {
      return this.invoke(
        "transact",
        [payload, prompt, timeoutMs],
        Math.max(timeoutMs + 5_000, 8_000),
      );
    }
    await this.write(payload);
    return this.readUntilPrompt(prompt, timeoutMs);
  }

  private invoke(method: keyof NativeObdBridgeApi, args: unknown[], timeoutMs: number): Promise<string> {
    const api = this.resolveApi();
    if (api === null) {
      return Promise.reject(new Error("Нативный USB-мост Android недоступен"));
    }
    installCallback();
    const id = `native-${++callSequence}`;

    return new Promise<string>((resolve, reject) => {
      const timer = globalThis.setTimeout(() => {
        if (pendingCalls.delete(id)) {
          reject(buildTimeoutError());
        }
      }, timeoutMs);
      pendingCalls.set(id, { resolve, reject, timer });

      try {
        switch (method) {
          case "connect":
            api.connect(id, Number(args[0]));
            break;
          case "disconnect":
            api.disconnect(id);
            break;
          case "write":
            api.write(id, String(args[0] ?? ""));
            break;
          case "readUntilPrompt":
            api.readUntilPrompt(id, String(args[0] ?? ">"), Number(args[1]));
            break;
          case "transact":
            api.transact?.(id, String(args[0] ?? ""), String(args[1] ?? ">"), Number(args[2]));
            break;
        }
      } catch (err) {
        if (pendingCalls.delete(id)) {
          globalThis.clearTimeout(timer);
          reject(err instanceof Error ? err : new Error("Ошибка вызова USB-моста Android"));
        }
      }
    });
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) {
      return;
    }
    this.connected = next;
    for (const listener of this.connectionListeners) {
      listener(next);
    }
  }
}
