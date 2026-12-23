import type { LogDirection, TerminalLogEntry } from "../../domain/model/types";
import { IsoTpAssembler } from "../../domain/parser/IsoTpAssembler";
import type { ObdTransport } from "../transport/ObdTransport";
import { waitForDelay } from "./backgroundTick";

const RESET_TIMEOUT_MS = 2000;
const DEFAULT_TIMEOUT_MS = 1000;
const INIT_SETTLE_DELAY_MS = 90;
const MAX_BUFFER_LOGS = 400;

const ERROR_TOKENS: ReadonlyArray<string> = [
  "NO DATA",
  "UNABLE TO CONNECT",
  "BUS INIT",
  "CAN ERROR",
  "STOPPED",
  "BUFFER FULL",
  "ACT ALERT",
  "LV RESET",
  "ERROR",
  "?",
];

/**
 * Strictly read-only OBD/UDS safety policy (allowlist).
 * Only the read-only diagnostic services the app actually uses are permitted:
 * 01 (current data), 02 (freeze frame), 03 (stored DTCs), 09 (vehicle info),
 * 21/22 (read data by id). Everything else — including Mode 04 (Clear DTC),
 * 10/11 (session/reset), and write/IO/routine/flash services — is blocked.
 * Commands are split on CR/LF so multi-line injection ("010D\r04") is caught
 * line-by-line instead of only inspecting the first two characters.
 */
const ALLOWED_OBD_PREFIXES: ReadonlyArray<string> = [
  "01",
  "02",
  "03",
  "09",
  "21",
  "22",
];

const HEADER_PATTERN = /^[0-9A-F]{3}$/;

export function assertReadOnlyCommand(command: string): void {
  const lines = command
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(/\s+/g, "").toUpperCase())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new Error("Пустая команда");
  }
  for (const line of lines) {
    if (line.startsWith("AT")) {
      continue;
    }
    const servicePrefix = line.slice(0, 2);
    if (!ALLOWED_OBD_PREFIXES.includes(servicePrefix)) {
      throw new Error(
        `Заблокировано политикой read-only: команда ${line} запрещена (только чтение)`,
      );
    }
  }
}

export function assertValidHeader(header: string): void {
  const normalized = header.trim().toUpperCase();
  if (!HEADER_PATTERN.test(normalized)) {
    throw new Error(
      `Недопустимый заголовок ${header}: ожидаются 3 шестнадцатеричных символа (например 7E0)`,
    );
  }
}

function cleanElmResponse(rawWithPrompt: string, sentCommand: string): string {
  const withoutPrompt = rawWithPrompt.replace(/>/g, "");
  const cmdUpper = sentCommand.trim().toUpperCase();

  const lines = withoutPrompt
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.toUpperCase() !== cmdUpper);

  return lines.join("\n");
}

function isElmError(response: string): boolean {
  const upper = response.trim().toUpperCase();
  if (upper.length === 0) {
    return true;
  }
  return ERROR_TOKENS.some((token) =>
    token === "?" ? upper === "?" || upper.endsWith("?") : upper.includes(token),
  );
}

export class Elm327Client {
  private readonly transportProvider: () => ObdTransport;
  private readonly logListeners = new Set<(logs: ReadonlyArray<TerminalLogEntry>) => void>();

  private mutexChain: Promise<void> = Promise.resolve();
  private currentHeader: string | null = null;
  private logBuffer: TerminalLogEntry[] = [];
  private nextLogId = 1;

  constructor(transportProvider: () => ObdTransport) {
    this.transportProvider = transportProvider;
  }

  subscribeLogs(listener: (logs: ReadonlyArray<TerminalLogEntry>) => void): () => void {
    this.logListeners.add(listener);
    listener(this.logBuffer);
    return () => {
      this.logListeners.delete(listener);
    };
  }

  getLogsSnapshot(): ReadonlyArray<TerminalLogEntry> {
    return this.logBuffer;
  }

  clearLogs(): void {
    this.logBuffer = [];
    this.notifyLogListeners();
  }

  resetHeaderCache(): void {
    this.currentHeader = null;
  }

  async initialize(): Promise<string> {
    return this.withLock(async () => {
      this.currentHeader = null;
      try {
        const resetResponse = await this.executeLocked("ATZ", RESET_TIMEOUT_MS);
        await waitForDelay(INIT_SETTLE_DELAY_MS);

        const initCommands = [
          "ATE0",
          "ATL0",
          "ATS0",
          "ATCAF1",
          "ATH1",
          "ATSP6",
          "ATAT1",
        ];

        for (const cmd of initCommands) {
          const resp = await this.executeLocked(cmd, DEFAULT_TIMEOUT_MS);
          if (resp.includes("?")) {
            this.emitLog("INFO", `Предупреждение: адаптер не понял ${cmd} (${resp})`);
          }
        }

        this.emitLog("INFO", `ELM327 готов (read-only): ${resetResponse}`);
        return resetResponse;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Неизвестная ошибка";
        this.emitLog("ERROR", `Ошибка инициализации ELM327: ${message}`);
        throw err;
      }
    });
  }

  async setHeader(header: string): Promise<void> {
    const normalized = header.trim().toUpperCase();
    assertValidHeader(normalized);
    return this.withLock(async () => {
      if (this.currentHeader === normalized) {
        return;
      }
      const resp = await this.executeLocked(`ATSH ${normalized}`, DEFAULT_TIMEOUT_MS);
      if (isElmError(resp)) {
        throw new Error(`Не удалось сменить заголовок на ${normalized}: ${resp}`);
      }
      this.currentHeader = normalized;
    });
  }

  async queryAtCommand(atCommand: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    const normalized = atCommand.trim().toUpperCase();
    if (!normalized.startsWith("AT")) {
      throw new Error(`Ожидалась AT-команда, получено: ${normalized}`);
    }
    assertReadOnlyCommand(normalized);
    return this.withLock(async () => {
      const resp = await this.executeLocked(normalized, timeoutMs);
      if (isElmError(resp)) {
        throw new Error(`Ошибка ${normalized}: ${resp}`);
      }
      return resp;
    });
  }

  async queryPid(
    header: string,
    pidCommand: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<string> {
    const normalizedHeader = header.trim().toUpperCase();
    const normalizedPid = pidCommand.trim().toUpperCase();
    assertValidHeader(normalizedHeader);
    assertReadOnlyCommand(normalizedPid);

    return this.withLock(async () => {
      if (this.currentHeader !== normalizedHeader) {
        const headerResp = await this.executeLocked(
          `ATSH ${normalizedHeader}`,
          DEFAULT_TIMEOUT_MS,
        );
        if (isElmError(headerResp)) {
          throw new Error(`Ошибка ATSH ${normalizedHeader}: ${headerResp}`);
        }
        this.currentHeader = normalizedHeader;
      }

      const resp = await this.executeLocked(normalizedPid, timeoutMs);
      if (isElmError(resp)) {
        throw new Error(`Ошибка ${normalizedPid} (${normalizedHeader}): ${resp}`);
      }
      return resp;
    });
  }

  async sendCommand(command: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    const trimmed = command.trim().toUpperCase();
    assertReadOnlyCommand(trimmed);

    return this.withLock(async () => {
      const response = await this.executeLocked(trimmed, timeoutMs);
      if (trimmed.startsWith("ATSH") && !isElmError(response)) {
        this.currentHeader = trimmed.slice(4).trim();
      } else if (trimmed === "ATZ") {
        this.currentHeader = null;
      }
      return response;
    });
  }

  private withLock<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.mutexChain.then(operation, operation);
    this.mutexChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async executeLocked(command: string, timeoutMs: number): Promise<string> {
    const cleanCmd = command.trim().toUpperCase();
    this.emitLog("TX", cleanCmd);

    const transport = this.transportProvider();
    const rawWithPrompt =
      typeof transport.transact === "function"
        ? await transport.transact(`${cleanCmd}\r`, ">", timeoutMs)
        : await (async () => {
            await transport.write(`${cleanCmd}\r`);
            return transport.readUntilPrompt(">", timeoutMs);
          })();
    const cleaned = cleanElmResponse(rawWithPrompt, cleanCmd);

    this.emitLog("RX", cleaned.length === 0 ? "(пусто)" : cleaned);
    return cleaned;
  }

  private emitLog(direction: LogDirection, rawText: string): void {
    let decodedBytes: string | null = null;
    if (direction === "RX") {
      const assembled = IsoTpAssembler.assemble(rawText);
      if (assembled !== null && assembled.length > 0) {
        decodedBytes = IsoTpAssembler.formatIndexedBytes(assembled);
      }
    }

    const entry: TerminalLogEntry = {
      id: this.nextLogId++,
      timestampMs: Date.now(),
      direction,
      rawText,
      decodedBytes,
    };

    const nextLogs = [...this.logBuffer, entry];
    this.logBuffer =
      nextLogs.length > MAX_BUFFER_LOGS
        ? nextLogs.slice(nextLogs.length - MAX_BUFFER_LOGS)
        : nextLogs;
    this.notifyLogListeners();
  }

  private notifyLogListeners(): void {
    for (const listener of this.logListeners) {
      listener(this.logBuffer);
    }
  }
}
