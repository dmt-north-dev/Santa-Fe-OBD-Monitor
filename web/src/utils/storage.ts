import { getNativeBridgeApi } from '../data/transport/NativeBridgeTransport';
import type {
  CustomTelemetryFont,
  DashboardSettings,
  EngineHoursState,
} from '../types/dashboard';
import { isValidTelemetryFontId } from './customFonts';
import { isValidFloatingPillSizeMode } from './pillSizeModes';
import {
  DEFAULT_ENGINE_HOURS,
  DEFAULT_OIL_LIMIT_HOURS,
  DEFAULT_SETTINGS,
  ICON_STYLE_OPTIONS,
  isValidAccentTheme,
  isValidFloatingPillContentMode,
  isValidFloatingPillTheme,
  isValidFloatingPillVisibility,
  isValidOilLimitHours,
  isValidWarmupTargetTempC,
} from './telemetry';

const VALID_ICON_STYLE_IDS = new Set(ICON_STYLE_OPTIONS.map((i) => i.id));

const KEYS = {
  hours: 'santafe_obd_hours_v1',
  settings: 'santafe_obd_settings_v1',
  customFonts: 'santafe_obd_custom_fonts_v1',
  chromeHidden: 'santafe_obd_chrome_hidden_v1',
} as const;

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export interface StorageWriteResult {
  ok: boolean;
  quotaExceeded?: boolean;
}

function isQuotaExceededError(err: unknown): boolean {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014
    );
  }
  if (err && typeof err === 'object') {
    const maybeErr = err as { name?: string; code?: number };
    return (
      maybeErr.name === 'QuotaExceededError' ||
      maybeErr.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      maybeErr.code === 22 ||
      maybeErr.code === 1014
    );
  }
  return false;
}

function safeWrite<T>(key: string, value: T): StorageWriteResult {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      quotaExceeded: isQuotaExceededError(err),
    };
  }
}

function nonNegativeFinite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseEngineHours(raw: unknown): EngineHoursState | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.currentHours !== 'number' || !Number.isFinite(raw.currentHours)) {
    return null;
  }
  if (!Array.isArray(raw.journal)) {
    return null;
  }
  const limitHours =
    typeof raw.limitHours === 'number' && isValidOilLimitHours(raw.limitHours)
      ? raw.limitHours
      : DEFAULT_OIL_LIMIT_HOURS;
  const intervalStartDate =
    typeof raw.intervalStartDate === 'string' && raw.intervalStartDate.length > 0
      ? raw.intervalStartDate
      : DEFAULT_ENGINE_HOURS.intervalStartDate;

  return {
    ...DEFAULT_ENGINE_HOURS,
    currentHours: nonNegativeFinite(raw.currentHours),
    limitHours,
    intervalStartDate,
    journal: raw.journal,
    intervalDistanceKm: nonNegativeFinite(raw.intervalDistanceKm),
    intervalColdHours: nonNegativeFinite(raw.intervalColdHours),
    intervalIdleHours: nonNegativeFinite(raw.intervalIdleHours),
    intervalRunningHours: nonNegativeFinite(raw.intervalRunningHours),
  };
}

function parseJsonSafely(raw: string | null | undefined): unknown {
  if (!raw || raw.trim().length === 0) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function serializeHoursBackupEnvelope(
  state: EngineHoursState,
  savedAtMs: number = Date.now(),
): string {
  return JSON.stringify({
    savedAt: savedAtMs,
    engineHours: state,
  });
}

export function parseHoursBackupEnvelope(raw: string | null | undefined): EngineHoursState | null {
  const parsed = parseJsonSafely(raw);
  if (!isRecord(parsed)) return null;
  return parseEngineHours(parsed.engineHours);
}

/**
 * Resolves persisted engine hours between primary `localStorage` and the native SharedPreferences
 * backup. Restores from backup ONLY when `localStorage` is missing/invalid or when the backup
 * holds strictly greater `currentHours` — never overwriting a fresher local value.
 */
export function resolveEngineHoursWithBackup(
  localRaw: string | null | undefined,
  backupRaw: string | null | undefined,
): { state: EngineHoursState; restoredFromBackup: boolean } {
  const local = parseEngineHours(parseJsonSafely(localRaw));
  const backup = parseHoursBackupEnvelope(backupRaw);

  if (local === null) {
    if (backup !== null) {
      return { state: backup, restoredFromBackup: true };
    }
    return { state: DEFAULT_ENGINE_HOURS, restoredFromBackup: false };
  }

  if (backup !== null && backup.currentHours > local.currentHours) {
    return { state: backup, restoredFromBackup: true };
  }

  return { state: local, restoredFromBackup: false };
}

export function loadEngineHours(): EngineHoursState {
  let localRaw: string | null = null;
  try {
    localRaw =
      typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(KEYS.hours)
        : null;
  } catch {
    localRaw = null;
  }

  let backupRaw: string | null = null;
  try {
    backupRaw = getNativeBridgeApi()?.loadHoursBackup?.() ?? null;
  } catch {
    backupRaw = null;
  }

  const { state, restoredFromBackup } = resolveEngineHoursWithBackup(localRaw, backupRaw);
  if (restoredFromBackup) {
    saveEngineHours(state);
  }
  return state;
}

export function saveEngineHours(state: EngineHoursState): StorageWriteResult {
  return safeWrite(KEYS.hours, state);
}

export function saveEngineHoursBackup(state: EngineHoursState): boolean {
  try {
    const api = getNativeBridgeApi();
    if (!api?.saveHoursBackup) return false;
    return api.saveHoursBackup(serializeHoursBackupEnvelope(state));
  } catch {
    return false;
  }
}

export function loadCustomFonts(): CustomTelemetryFont[] {
  const saved = safeRead<CustomTelemetryFont[]>(KEYS.customFonts, []);
  if (!Array.isArray(saved)) return [];
  return saved.filter(
    (item): item is CustomTelemetryFont =>
      typeof item?.id === 'string' &&
      item.id.startsWith('custom-') &&
      typeof item.name === 'string' &&
      typeof item.familyName === 'string' &&
      typeof item.dataUrl === 'string',
  );
}

export function saveCustomFonts(fonts: CustomTelemetryFont[]): StorageWriteResult {
  return safeWrite(KEYS.customFonts, fonts);
}

export function loadSettings(
  customFonts: CustomTelemetryFont[] = loadCustomFonts(),
): DashboardSettings {
  const saved = safeRead<Partial<DashboardSettings>>(KEYS.settings, {});
  const merged = { ...DEFAULT_SETTINGS, ...saved };
  if (!isValidTelemetryFontId(merged.telemetryFont, customFonts)) {
    merged.telemetryFont = DEFAULT_SETTINGS.telemetryFont;
  }
  if (!VALID_ICON_STYLE_IDS.has(merged.iconStyle)) {
    merged.iconStyle = DEFAULT_SETTINGS.iconStyle;
  }
  if (!isValidAccentTheme(merged.accentTheme)) {
    merged.accentTheme = DEFAULT_SETTINGS.accentTheme;
  }
  if (typeof merged.floatingPillEnabled !== 'boolean') {
    merged.floatingPillEnabled = DEFAULT_SETTINGS.floatingPillEnabled;
  }
  if (!isValidFloatingPillTheme(merged.floatingPillTheme)) {
    merged.floatingPillTheme = DEFAULT_SETTINGS.floatingPillTheme;
  }
  if (!isValidFloatingPillVisibility(merged.floatingPillVisibility)) {
    merged.floatingPillVisibility = DEFAULT_SETTINGS.floatingPillVisibility;
  }
  if (!isValidFloatingPillContentMode(merged.floatingPillContentMode)) {
    merged.floatingPillContentMode = DEFAULT_SETTINGS.floatingPillContentMode;
  }
  if (!isValidFloatingPillSizeMode(merged.floatingPillSizeMode)) {
    merged.floatingPillSizeMode = DEFAULT_SETTINGS.floatingPillSizeMode;
  }
  if (typeof merged.floatingPillLongPressCycle !== 'boolean') {    merged.floatingPillLongPressCycle = DEFAULT_SETTINGS.floatingPillLongPressCycle;
  }
  if (typeof merged.floatingPillHazards !== 'boolean') {
    merged.floatingPillHazards = DEFAULT_SETTINGS.floatingPillHazards;
  }
  if (typeof merged.floatingPillAlertEscalation !== 'boolean') {
    merged.floatingPillAlertEscalation = DEFAULT_SETTINGS.floatingPillAlertEscalation;
  }
  if (typeof merged.floatingPillAlertSound !== 'boolean') {
    merged.floatingPillAlertSound = DEFAULT_SETTINGS.floatingPillAlertSound;
  }
  if (typeof merged.floatingPillFuelAlertSound !== 'boolean') {
    merged.floatingPillFuelAlertSound = DEFAULT_SETTINGS.floatingPillFuelAlertSound;
  }
  if (typeof merged.warmupNotifyEnabled !== 'boolean') {
    merged.warmupNotifyEnabled = DEFAULT_SETTINGS.warmupNotifyEnabled;
  }
  if (!isValidWarmupTargetTempC(merged.warmupTargetTempC)) {
    merged.warmupTargetTempC = DEFAULT_SETTINGS.warmupTargetTempC;
  }
  if (typeof merged.warmupSoundEnabled !== 'boolean') {
    merged.warmupSoundEnabled = DEFAULT_SETTINGS.warmupSoundEnabled;
  }
  merged.tempStyle = 'column-trend';
  merged.fullscreenVariant = 'dual-dials';
  return merged;
}

export function saveSettings(settings: DashboardSettings): StorageWriteResult {
  return safeWrite(KEYS.settings, settings);
}

export function loadChromeHidden(): boolean {
  const saved = safeRead<unknown>(KEYS.chromeHidden, false);
  return saved === true;
}

export function saveChromeHidden(hidden: boolean): StorageWriteResult {
  return safeWrite(KEYS.chromeHidden, hidden);
}
