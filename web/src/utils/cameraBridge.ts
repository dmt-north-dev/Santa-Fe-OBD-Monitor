import { getNativeBridgeApi } from '../data/transport/NativeBridgeTransport';

export type CameraAlertLevel = 'none' | 'in_zone' | 'overspeed';
export type CameraSoundChannel =
  | 'main'
  | 'navigation'
  | 'alarm'
  | 'notification'
  | 'bluetooth';
export type CameraSoundTestScenario = 'test' | 'camera_in_zone' | 'overspeed' | 'hazard';

export interface CameraUiState {
  enabled: boolean;
  toleranceKmh: number;
  floatingPillOverspeed: boolean;
  cameraSoundEnabled: boolean;
  hazardSoundEnabled: boolean;
  soundVolumePercent: number;
  soundDuckMusic: boolean;
  soundChannel: CameraSoundChannel;
  warnWithoutOverspeed: boolean;
  feedUrl: string;
  level: CameraAlertLevel;
  cameraId: number | null;
  cameraType: number | null;
  dirType: number | null;
  speedLimitKmh: number | null;
  currentSpeedKmh: number | null;
  excessKmh: number;
  distanceM: number | null;
  isReverseRay: boolean;
  isPassed: boolean;
}

export const CAMERA_TOLERANCE_OPTIONS = [0, 10, 15, 20] as const;
export const DEFAULT_CAMERA_TOLERANCE_KMH = 10;
export const DEFAULT_CAMERA_SOUND_VOLUME_PERCENT = 70;
export const CAMERA_SOUND_CHANNEL_OPTIONS: ReadonlyArray<{
  value: CameraSoundChannel;
  label: string;
}> = [
  { value: 'main', label: 'Основной' },
  { value: 'navigation', label: 'Навигация' },
  { value: 'alarm', label: 'Будильник' },
  { value: 'notification', label: 'Уведомления' },
  { value: 'bluetooth', label: 'Bluetooth' },
];

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export const DEFAULT_CAMERA_UI_STATE: CameraUiState = {
  enabled: true,
  toleranceKmh: DEFAULT_CAMERA_TOLERANCE_KMH,
  floatingPillOverspeed: true,
  cameraSoundEnabled: true,
  hazardSoundEnabled: true,
  soundVolumePercent: DEFAULT_CAMERA_SOUND_VOLUME_PERCENT,
  soundDuckMusic: false,
  soundChannel: 'main',
  warnWithoutOverspeed: true,
  feedUrl: '',
  level: 'none',
  cameraId: null,
  cameraType: null,
  dirType: null,
  speedLimitKmh: null,
  currentSpeedKmh: null,
  excessKmh: 0,
  distanceM: null,
  isReverseRay: false,
  isPassed: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBoolean(obj: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const val = obj[key];
  return typeof val === 'boolean' ? val : fallback;
}

function readNullableNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function readNullableInt(obj: Record<string, unknown>, key: string): number | null {
  const val = readNullableNumber(obj, key);
  return val === null ? null : Math.round(val);
}

function readString(obj: Record<string, unknown>, key: string, fallback = ''): string {
  const val = obj[key];
  return typeof val === 'string' ? val.trim() : fallback;
}

export function isValidCameraTolerance(value: number): boolean {
  return (CAMERA_TOLERANCE_OPTIONS as readonly number[]).includes(value);
}

export function sanitizeCameraTolerance(value: unknown): number {
  return typeof value === 'number' && isValidCameraTolerance(value)
    ? value
    : DEFAULT_CAMERA_TOLERANCE_KMH;
}

export function isValidCameraSoundVolume(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 100;
}

export function sanitizeCameraSoundVolume(value: unknown): number {
  return typeof value === 'number' && isValidCameraSoundVolume(value)
    ? value
    : DEFAULT_CAMERA_SOUND_VOLUME_PERCENT;
}

export function sanitizeCameraSoundChannel(value: unknown): CameraSoundChannel {
  if (typeof value !== 'string') return 'main';
  const normalized = value.trim().toLowerCase();
  return CAMERA_SOUND_CHANNEL_OPTIONS.some((option) => option.value === normalized)
    ? (normalized as CameraSoundChannel)
    : 'main';
}

export function formatCameraSoundChannelLabel(channel: CameraSoundChannel): string {
  return CAMERA_SOUND_CHANNEL_OPTIONS.find((option) => option.value === channel)?.label ?? 'Основной';
}

function parseCameraLevel(raw: unknown): CameraAlertLevel {
  switch (raw) {
    case 'in_zone':
    case 'overspeed':
      return raw;
    default:
      return 'none';
  }
}

export function parseCameraStateJson(raw: string): CameraUiState | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const level = parseCameraLevel(parsed['level']);
    const excess = readNullableNumber(parsed, 'excessKmh');
    return {
      enabled: readBoolean(parsed, 'enabled', true),
      toleranceKmh: sanitizeCameraTolerance(parsed['toleranceKmh']),
      floatingPillOverspeed: readBoolean(parsed, 'floatingPillOverspeed', true),
      cameraSoundEnabled: readBoolean(parsed, 'cameraSoundEnabled', true),
      hazardSoundEnabled: readBoolean(parsed, 'hazardSoundEnabled', true),
      soundVolumePercent: sanitizeCameraSoundVolume(parsed['soundVolumePercent']),
      soundDuckMusic: readBoolean(parsed, 'soundDuckMusic', false),
      soundChannel: sanitizeCameraSoundChannel(parsed['soundChannel']),
      warnWithoutOverspeed: readBoolean(parsed, 'warnWithoutOverspeed', true),
      feedUrl: readString(parsed, 'feedUrl'),
      level,
      cameraId: readNullableInt(parsed, 'cameraId'),
      cameraType: readNullableInt(parsed, 'cameraType'),
      dirType: readNullableInt(parsed, 'dirType'),
      speedLimitKmh: readNullableInt(parsed, 'speedLimitKmh'),
      currentSpeedKmh: readNullableInt(parsed, 'currentSpeedKmh'),
      excessKmh: level === 'overspeed' && excess !== null ? Math.max(0, Math.round(excess)) : 0,
      distanceM: readNullableInt(parsed, 'distanceM'),
      isReverseRay: readBoolean(parsed, 'isReverseRay', false),
      isPassed: readBoolean(parsed, 'isPassed', false),
    };
  } catch {
    return null;
  }
}

export function isAllowedCameraFeedUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(host);
  return false;
}

export function isNativeCameraBridgeAvailable(): boolean {
  try {
    const api = getNativeBridgeApi();
    return typeof api?.getCameraStateJson === 'function';
  } catch {
    return false;
  }
}

export function readInitialCameraState(): CameraUiState {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.getCameraStateJson !== 'function') {
      return DEFAULT_CAMERA_UI_STATE;
    }
    const raw = api.getCameraStateJson();
    return parseCameraStateJson(raw) ?? DEFAULT_CAMERA_UI_STATE;
  } catch {
    return DEFAULT_CAMERA_UI_STATE;
  }
}

export function requestNativeCameraEnabled(enabled: boolean): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraEnabled !== 'function') return false;
    return Boolean(api.setCameraEnabled(enabled));
  } catch {
    return false;
  }
}

export function requestNativeCameraTolerance(toleranceKmh: number): boolean {
  if (!isValidCameraTolerance(toleranceKmh)) return false;
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraToleranceKmh !== 'function') return false;
    return Boolean(api.setCameraToleranceKmh(toleranceKmh));
  } catch {
    return false;
  }
}

export function requestNativeCameraPillOverspeed(enabled: boolean): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraPillOverspeed !== 'function') return false;
    return Boolean(api.setCameraPillOverspeed(enabled));
  } catch {
    return false;
  }
}

export function requestNativeSaveCameraFeedUrl(url: string): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.saveCameraFeedUrl !== 'function') return false;
    return Boolean(api.saveCameraFeedUrl(url));
  } catch {
    return false;
  }
}

export function requestNativeCameraSoundEnabled(enabled: boolean): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraSoundEnabled !== 'function') return false;
    return Boolean(api.setCameraSoundEnabled(enabled));
  } catch {
    return false;
  }
}

export function requestNativeCameraHazardSoundEnabled(enabled: boolean): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraHazardSoundEnabled !== 'function') return false;
    return Boolean(api.setCameraHazardSoundEnabled(enabled));
  } catch {
    return false;
  }
}

export function requestNativeCameraSoundVolume(volumePercent: number): boolean {
  if (!isValidCameraSoundVolume(volumePercent)) return false;
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraSoundVolume !== 'function') return false;
    return Boolean(api.setCameraSoundVolume(volumePercent));
  } catch {
    return false;
  }
}

export function requestNativeCameraSoundDuckMusic(enabled: boolean): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraSoundDuckMusic !== 'function') return false;
    return Boolean(api.setCameraSoundDuckMusic(enabled));
  } catch {
    return false;
  }
}

export function requestNativeCameraSoundChannel(channel: CameraSoundChannel): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraSoundChannel !== 'function') return false;
    return Boolean(api.setCameraSoundChannel(channel));
  } catch {
    return false;
  }
}

export function requestNativeCameraWarnWithoutOverspeed(enabled: boolean): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.setCameraWarnWithoutOverspeed !== 'function') return false;
    return Boolean(api.setCameraWarnWithoutOverspeed(enabled));
  } catch {
    return false;
  }
}

export function requestNativePlayCameraSoundTest(scenario: CameraSoundTestScenario): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.playCameraSoundTest !== 'function') return false;
    return Boolean(api.playCameraSoundTest(scenario));
  } catch {
    return false;
  }
}

export function requestNativeImportCameraDb(): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.importCameraDb !== 'function') return false;
    return Boolean(api.importCameraDb());
  } catch {
    return false;
  }
}

export function formatCameraToleranceLabel(toleranceKmh: number): string {
  const safe = sanitizeCameraTolerance(toleranceKmh);
  return safe === 0 ? '0' : `+${safe}`;
}

export function formatCameraDistanceLabel(
  distanceM: number | null,
  isPassed: boolean,
): string {
  if (distanceM === null || !Number.isFinite(distanceM)) return '';
  const rounded = Math.round(Math.max(0, distanceM) / 10) * 10;
  const meters = Math.max(10, rounded);
  const prefix = isPassed ? 'от камеры' : 'до камеры';
  return `${prefix} ${meters} м`;
}

export function cameraDistanceBarFraction(
  distanceM: number | null,
  zoneDistanceM: number | null,
): number {
  if (
    distanceM === null ||
    zoneDistanceM === null ||
    !Number.isFinite(distanceM) ||
    !Number.isFinite(zoneDistanceM) ||
    zoneDistanceM <= 0
  ) {
    return 0;
  }
  const remaining = Math.max(0, distanceM) / zoneDistanceM;
  return Math.min(1, Math.max(0, 1 - remaining));
}

export function formatCameraDirTypeLabel(dirType: number | null): string {
  switch (dirType) {
    case 0:
      return 'Круговая зона';
    case 1:
      return 'В лоб';
    case 2:
      return 'Двусторонняя';
    case 3:
      return 'В спину';
    case 4:
      return 'Спереди и сзади';
    default:
      return '—';
  }
}
