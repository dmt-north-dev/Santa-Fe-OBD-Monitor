import { getNativeBridgeApi } from '../data/transport/NativeBridgeTransport';

export type GpsConnectionStatus =
  | 'unavailable'
  | 'no_permission'
  | 'disabled'
  | 'searching'
  | 'fixed';

export type CameraDbSyncState =
  | 'empty'
  | 'loading'
  | 'ready'
  | 'updating'
  | 'error';

export interface CameraDbUiState {
  state: CameraDbSyncState;
  cameraCount: number;
  build: number;
  lastSuccessWallMs: number;
  hasFeedUrl: boolean;
  errorMessage: string | null;
}

export interface GpsUiState {
  status: GpsConnectionStatus;
  permissionGranted: boolean;
  fineLocationGranted: boolean;
  providerEnabled: boolean;
  accuracyM: number | null;
  courseDeg: number | null;
  provider: string | null;
  satellitesUsed: number | null;
  satellitesInView: number | null;
  fixAgeMs: number | null;
  isStale: boolean;
  isPoorAccuracy: boolean;
  cameraDb: CameraDbUiState;
}

export const DEFAULT_CAMERA_DB_UI_STATE: CameraDbUiState = {
  state: 'empty',
  cameraCount: 0,
  build: 0,
  lastSuccessWallMs: 0,
  hasFeedUrl: false,
  errorMessage: null,
};

export const DEFAULT_GPS_UI_STATE: GpsUiState = {
  status: 'unavailable',
  permissionGranted: false,
  fineLocationGranted: false,
  providerEnabled: false,
  accuracyM: null,
  courseDeg: null,
  provider: null,
  satellitesUsed: null,
  satellitesInView: null,
  fixAgeMs: null,
  isStale: false,
  isPoorAccuracy: false,
  cameraDb: DEFAULT_CAMERA_DB_UI_STATE,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBoolean(obj: Record<string, unknown>, key: string, fallback = false): boolean {
  const val = obj[key];
  return typeof val === 'boolean' ? val : fallback;
}

function readNullableNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function readNonNegativeInt(obj: Record<string, unknown>, key: string, fallback = 0): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return fallback;
  return Math.floor(val);
}

function readNullableString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseGpsStatus(raw: unknown): GpsConnectionStatus | null {
  switch (raw) {
    case 'no_permission':
    case 'disabled':
    case 'searching':
    case 'fixed':
    case 'unavailable':
      return raw;
    default:
      return null;
  }
}

function parseCameraDbState(raw: unknown): CameraDbSyncState {
  switch (raw) {
    case 'empty':
    case 'loading':
    case 'ready':
    case 'updating':
    case 'error':
      return raw;
    default:
      return 'empty';
  }
}

export function parseGpsStatusJson(raw: string): GpsUiState | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const status = parseGpsStatus(parsed['status']);
    if (!status) return null;

    const rawDb = parsed['cameraDb'];
    const cameraDb: CameraDbUiState = isRecord(rawDb)
      ? {
          state: parseCameraDbState(rawDb['state']),
          cameraCount: readNonNegativeInt(rawDb, 'cameraCount', 0),
          build: readNonNegativeInt(rawDb, 'build', 0),
          lastSuccessWallMs: readNonNegativeInt(rawDb, 'lastSuccessWallMs', 0),
          hasFeedUrl: readBoolean(rawDb, 'hasFeedUrl', false),
          errorMessage: readNullableString(rawDb, 'errorMessage'),
        }
      : DEFAULT_CAMERA_DB_UI_STATE;

    return {
      status,
      permissionGranted: readBoolean(parsed, 'permissionGranted', false),
      fineLocationGranted: readBoolean(parsed, 'fineLocationGranted', false),
      providerEnabled: readBoolean(parsed, 'providerEnabled', false),
      accuracyM: readNullableNumber(parsed, 'accuracyM'),
      courseDeg: readNullableNumber(parsed, 'courseDeg'),
      provider: readNullableString(parsed, 'provider'),
      satellitesUsed: readNullableNumber(parsed, 'satellitesUsed'),
      satellitesInView: readNullableNumber(parsed, 'satellitesInView'),
      fixAgeMs: readNullableNumber(parsed, 'fixAgeMs'),
      isStale: readBoolean(parsed, 'isStale', false),
      isPoorAccuracy: readBoolean(parsed, 'isPoorAccuracy', false),
      cameraDb,
    };
  } catch {
    return null;
  }
}

export function isNativeGpsBridgeAvailable(): boolean {
  try {
    const api = getNativeBridgeApi();
    return typeof api?.getGpsStatusJson === 'function';
  } catch {
    return false;
  }
}

export function readInitialGpsStatus(): GpsUiState {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.getGpsStatusJson !== 'function') {
      return DEFAULT_GPS_UI_STATE;
    }
    const raw = api.getGpsStatusJson();
    return parseGpsStatusJson(raw) ?? DEFAULT_GPS_UI_STATE;
  } catch {
    return DEFAULT_GPS_UI_STATE;
  }
}

export function requestNativeLocationPermission(): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.requestLocationPermission !== 'function') return false;
    return Boolean(api.requestLocationPermission());
  } catch {
    return false;
  }
}

export function openNativeLocationSettings(): void {
  try {
    const api = getNativeBridgeApi();
    api?.openLocationSettings?.();
  } catch (error) {
    if (import.meta.env.DEV) {
      console.debug('Открытие настроек геолокации недоступно в веб-предпросмотре', error);
    }
  }
}

export function refreshNativeCameraDb(): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.refreshCameraDb !== 'function') return false;
    return Boolean(api.refreshCameraDb());
  } catch {
    return false;
  }
}

export function formatGpsPillLabel(state: GpsUiState): string {
  switch (state.status) {
    case 'fixed': {
      if (state.accuracyM !== null) {
        return `GPS · ${Math.max(1, Math.round(state.accuracyM))} м`;
      }
      return 'GPS';
    }
    case 'searching':
      return 'Поиск GPS';
    case 'disabled':
      return 'GPS выкл.';
    case 'no_permission':
      return 'GPS · права';
    case 'unavailable':
      return 'GPS';
  }
}

export function formatAccuracyLabel(accuracyM: number | null): string {
  if (accuracyM === null || !Number.isFinite(accuracyM) || accuracyM < 0) return '—';
  return `±${Math.max(1, Math.round(accuracyM))} м`;
}

export function formatCourseLabel(courseDeg: number | null): string {
  if (courseDeg === null || !Number.isFinite(courseDeg)) return '—';
  return `${Math.round(courseDeg)}°`;
}

export function formatFixAgeLabel(fixAgeMs: number | null, isStale: boolean): string {
  if (isStale) return 'Устарел';
  if (fixAgeMs === null || !Number.isFinite(fixAgeMs) || fixAgeMs < 0) return '—';
  if (fixAgeMs < 1000) return '< 1 с';
  return `${Math.round(fixAgeMs / 1000)} с`;
}

export function formatProviderLabel(provider: string | null): string {
  if (!provider) return '—';
  switch (provider.toLowerCase()) {
    case 'gps':
      return 'GPS / GNSS';
    case 'network':
      return 'Сеть';
    case 'fused':
      return 'Fused';
    case 'passive':
      return 'Passive';
    default:
      return provider;
  }
}

export function formatCameraDbUpdatedAt(lastSuccessWallMs: number): string {
  if (!Number.isFinite(lastSuccessWallMs) || lastSuccessWallMs <= 0) return 'Не обновлялась';
  const date = new Date(lastSuccessWallMs);
  if (!Number.isFinite(date.getTime())) return 'Не обновлялась';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} в ${hh}:${min}`;
}
