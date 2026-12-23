import { getNativeBridgeApi } from '../data/transport/NativeBridgeTransport';
import type {
  DashboardSettings,
  EngineHoursState,
  FloatingPillContentMode,
  FloatingPillSizeMode,
  FloatingPillTheme,
  FloatingPillVisibility,
  TelemetryData,
  TelemetryFieldAvailability,
} from '../types/dashboard';
import type { PillAlertSelection } from './pillAlertEscalation';

export type FloatingPillResourceStatus = 'ok' | 'warn' | 'crit';
export type FloatingPillAlertLevel = 'none' | 'warn' | 'crit';
export type AlertChimeSeverity = 'warn' | 'crit' | 'ready';

export interface FloatingPillPayload {
  enabled: boolean;
  visibility: FloatingPillVisibility;
  hazardsEnabled: boolean;
  contentMode: FloatingPillContentMode;
  sizeMode: FloatingPillSizeMode;
  theme: FloatingPillTheme;
  resolvedAppTheme: 'dark' | 'light';
  accentHex: string;
  accentOnSolidHex: string;
  hours: number;
  limit: number;
  recording: boolean;
  resourceStatus: FloatingPillResourceStatus;
  coolantTempC: number | null;
  atfTempC: number | null;
  isEcuLive: boolean;
  longPressCycleEnabled: boolean;
  alertEscalationEnabled: boolean;
  alertLevel: FloatingPillAlertLevel;
  alertLabel: string;
  alertTargetTab: string;
  alertTabCaption: string;
  infoBannerText?: string;
}

export interface PillTempSnapshot {
  coolantTempC: number | null;
  atfTempC: number | null;
}

export interface BuildFloatingPillPayloadInput {
  settings: DashboardSettings;
  resolvedTheme: 'dark' | 'light';
  accentHex: string;
  accentOnSolidHex: string;
  engineHours: EngineHoursState;
  telemetry: TelemetryData;
  isEcuLive: boolean;
  pillAlert: PillAlertSelection | null;
  warmupBannerText: string;
}

export interface FloatingPillDispatcher {
  dispatch: (payload: FloatingPillPayload, options?: { force?: boolean }) => boolean;
  reset: () => void;
}

/**
 * Rounds live ECU temperatures to whole degrees; null means "no data" (never a fake 0°).
 * When `availableFields` is supplied, channels without a confirmed frame stay null.
 */
export function resolvePillTemps(
  isEcuLive: boolean,
  coolantTempC: number,
  atfTempC: number,
  availableFields?: TelemetryFieldAvailability,
): PillTempSnapshot {
  if (!isEcuLive) return { coolantTempC: null, atfTempC: null };
  const hasCoolant = availableFields ? availableFields.coolantTempC === true : true;
  const hasAtf = availableFields ? availableFields.atfTempC === true : true;
  return {
    coolantTempC:
      hasCoolant && Number.isFinite(coolantTempC) ? Math.round(coolantTempC) : null,
    atfTempC: hasAtf && Number.isFinite(atfTempC) ? Math.round(atfTempC) : null,
  };
}

export function buildFloatingPillPayload({
  settings,
  resolvedTheme,
  accentHex,
  accentOnSolidHex,
  engineHours,
  telemetry,
  isEcuLive,
  pillAlert,
  warmupBannerText,
}: BuildFloatingPillPayloadInput): FloatingPillPayload {
  const pillHours = Math.round(engineHours.currentHours * 10) / 10;
  const pillLimit = engineHours.limitHours;
  const pillTemps = resolvePillTemps(
    isEcuLive,
    telemetry.coolantTempC,
    telemetry.atfTempC,
    telemetry.availableFields,
  );
  const resourceStatus: FloatingPillResourceStatus =
    pillLimit > 0 && pillHours >= pillLimit
      ? 'crit'
      : pillLimit > 0 && pillHours / pillLimit >= 0.85
        ? 'warn'
        : 'ok';
  const alertActive = settings.floatingPillAlertEscalation && pillAlert !== null;

  return {
    enabled: settings.floatingPillEnabled,
    visibility: settings.floatingPillVisibility,
    hazardsEnabled: settings.floatingPillHazards,
    contentMode: settings.floatingPillContentMode,
    sizeMode: settings.floatingPillSizeMode,
    theme: settings.floatingPillTheme,
    resolvedAppTheme: resolvedTheme,
    accentHex,
    accentOnSolidHex,
    hours: pillHours,
    limit: pillLimit,
    recording: isEcuLive && telemetry.rpm > 0,
    resourceStatus,
    coolantTempC: pillTemps.coolantTempC,
    atfTempC: pillTemps.atfTempC,
    isEcuLive,
    longPressCycleEnabled: settings.floatingPillLongPressCycle,
    alertEscalationEnabled: settings.floatingPillAlertEscalation,
    alertLevel: alertActive && pillAlert ? pillAlert.level : 'none',
    alertLabel: alertActive && pillAlert ? pillAlert.label : '',
    alertTargetTab: alertActive && pillAlert ? pillAlert.targetTab : '',
    alertTabCaption: alertActive && pillAlert ? pillAlert.tabCaption : '',
    infoBannerText: warmupBannerText,
  };
}

function sendFloatingPillJson(json: string): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.updateFloatingPill !== 'function') {
      return false;
    }
    api.updateFloatingPill(json);
    return true;
  } catch (error) {
    if (import.meta.env.DEV) {
      console.debug('Синхронизация плавающей пилюли пропущена', error);
    }
    return false;
  }
}

export function createFloatingPillDispatcher(
  sendJson: (json: string) => boolean = sendFloatingPillJson,
): FloatingPillDispatcher {
  let lastSentJson: string | null = null;

  return {
    dispatch(payload: FloatingPillPayload, options?: { force?: boolean }): boolean {
      const json = JSON.stringify(payload);
      if (!options?.force && json === lastSentJson) {
        return false;
      }
      const sent = sendJson(json);
      if (sent) {
        lastSentJson = json;
      }
      return sent;
    },
    reset(): void {
      lastSentJson = null;
    },
  };
}

export function isNativeFloatingPillSupported(): boolean {
  try {
    const api = getNativeBridgeApi();
    return typeof api?.updateFloatingPill === 'function';
  } catch {
    return false;
  }
}

export function hasOverlayPermission(): boolean {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.hasOverlayPermission !== 'function') {
      return false;
    }
    return Boolean(api.hasOverlayPermission());
  } catch {
    return false;
  }
}

export function requestOverlayPermission(): void {
  try {
    const api = getNativeBridgeApi();
    api?.requestOverlayPermission?.();
  } catch (error) {
    if (import.meta.env.DEV) {
      console.debug('Запрос разрешения overlay недоступен в веб-предпросмотре', error);
    }
  }
}

export function syncFloatingPill(payload: FloatingPillPayload): void {
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.updateFloatingPill !== 'function') {
      return;
    }
    api.updateFloatingPill(JSON.stringify(payload));
  } catch (error) {
    if (import.meta.env.DEV) {
      console.debug('Синхронизация плавающей пилюли пропущена', error);
    }
  }
}

interface ChimeSegment {
  freqHz: number;
  startSec: number;
  durationSec: number;
}

const CHIME_MASTER_GAIN = 0.9;
const CHIME_FADE_IN_SEC = 0.008;
const CHIME_FUNDAMENTAL_MIX = 0.78;
const CHIME_HARMONIC_MIX = 0.22;
const CHIME_SUSTAIN_RATIO = 0.5;
const CHIME_RELEASE_DECAY = 1.7;

const WARN_SEGMENTS: readonly ChimeSegment[] = [
  { freqHz: 659.25, startSec: 0, durationSec: 0.26 },
];

const CRIT_SEGMENTS: readonly ChimeSegment[] = [
  { freqHz: 880, startSec: 0, durationSec: 0.18 },
  { freqHz: 1046.5, startSec: 0.19, durationSec: 0.26 },
];

const READY_SEGMENTS: readonly ChimeSegment[] = [
  { freqHz: 523.25, startSec: 0, durationSec: 0.12 },
  { freqHz: 783.99, startSec: 0.15, durationSec: 0.24 },
];

let fallbackAudioContext: AudioContext | null = null;

function getFallbackAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) return null;
  if (!fallbackAudioContext || fallbackAudioContext.state === 'closed') {
    fallbackAudioContext = new ctor();
  }
  return fallbackAudioContext;
}

function playFallbackChime(kind: AlertChimeSeverity): void {
  const ctx = getFallbackAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch((error: unknown) => {
      if (import.meta.env.DEV) {
        console.debug('Web Audio не возобновлён', error);
      }
    });
  }
  const segments =
    kind === 'crit' ? CRIT_SEGMENTS : kind === 'ready' ? READY_SEGMENTS : WARN_SEGMENTS;
  const master = ctx.createGain();
  master.gain.value = CHIME_MASTER_GAIN;
  master.connect(ctx.destination);
  const baseTime = ctx.currentTime + 0.01;
  for (const segment of segments) {
    const start = baseTime + segment.startSec;
    const end = start + segment.durationSec;
    const attackEnd = start + Math.min(CHIME_FADE_IN_SEC, segment.durationSec);
    const sustainEnd = start + segment.durationSec * CHIME_SUSTAIN_RATIO;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(1, attackEnd);
    if (sustainEnd > attackEnd) {
      envelope.gain.setValueAtTime(1, sustainEnd);
    }
    envelope.gain.exponentialRampToValueAtTime(
      Math.exp(-CHIME_RELEASE_DECAY),
      end,
    );
    envelope.gain.setValueAtTime(0, end);
    envelope.connect(master);

    const fundamental = ctx.createOscillator();
    fundamental.type = 'sine';
    fundamental.frequency.setValueAtTime(segment.freqHz, start);
    const fundamentalGain = ctx.createGain();
    fundamentalGain.gain.value = CHIME_FUNDAMENTAL_MIX;
    fundamental.connect(fundamentalGain);
    fundamentalGain.connect(envelope);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(segment.freqHz * 2, start);
    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = CHIME_HARMONIC_MIX;
    harmonic.connect(harmonicGain);
    harmonicGain.connect(envelope);

    fundamental.start(start);
    harmonic.start(start);
    fundamental.stop(end + 0.02);
    harmonic.stop(end + 0.02);
  }
}

export function playAlertChime(severity: string): void {
  const normalized = severity.trim().toLowerCase();
  const kind: AlertChimeSeverity =
    normalized === 'crit' ? 'crit' : normalized === 'ready' ? 'ready' : 'warn';
  try {
    const api = getNativeBridgeApi();
    if (typeof api?.playAlertChime === 'function') {
      api.playAlertChime(kind);
      return;
    }
    playFallbackChime(kind);
  } catch (error) {
    if (import.meta.env.DEV) {
      console.debug('Воспроизведение OEM-сигнала недоступно', error);
    }
  }
}

export function cssColorToHex(raw: string, fallback: string): string {
  const value = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    return value.toUpperCase();
  }
  if (/^#[0-9a-f]{3}$/i.test(value)) {
    const expanded = value
      .slice(1)
      .split('')
      .map((char) => char + char)
      .join('');
    return `#${expanded}`.toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/i.exec(value);
  if (rgb) {
    const channel = (input: string) => {
      const clamped = Math.max(0, Math.min(255, Number(input)));
      return clamped.toString(16).padStart(2, '0');
    };
    return `#${channel(rgb[1])}${channel(rgb[2])}${channel(rgb[3])}`.toUpperCase();
  }
  return fallback.toUpperCase();
}
