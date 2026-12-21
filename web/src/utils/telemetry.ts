import type {
  AccentTheme,
  CardAlertLevel,
  DashboardSettings,
  EngineHoursState,
  FloatingPillContentMode,
  FloatingPillTheme,
  FloatingPillVisibility,
  GearSelector,
  IconStyleId,
  NavTabId,
  StatusLevel,
  TelemetryData,
  TelemetryFontId,
  TempStyleId,
  ThemeMode,
  WarmupTargetTempC,
} from '../types/dashboard';
import type { FuelAlertLevel } from './fuelDiagnostics';

export interface StatusInfo {
  level: StatusLevel;
  label: string;
}

export interface RpmSegment {
  index: number;
  active: boolean;
  zone: 'normal' | 'warning' | 'critical';
}

export const RPM_MAX = 8000;
export const RPM_SEGMENTS_COUNT = 32;
export const RPM_REDLINE = 6600;
export const HEAD_UNIT_WIDTH = 1280;
export const HEAD_UNIT_HEIGHT = 720;

export function computeHeadUnitScale(
  viewportWidth: number,
  viewportHeight: number,
  paddingX = 32,
  paddingY = 64,
): number {
  const availW = Math.max(320, viewportWidth - paddingX);
  const availH = Math.max(240, viewportHeight - paddingY);
  const scale = Math.min(1, availW / HEAD_UNIT_WIDTH, availH / HEAD_UNIT_HEIGHT);
  return Number(scale.toFixed(4));
}

export interface TelemetryFontOption {
  id: TelemetryFontId;
  name: string;
  shortName: string;
  character: string;
  weight: 600 | 700;
  primaryFamily: string;
  cssFamily: string;
}

export const TELEMETRY_FONT_OPTIONS: TelemetryFontOption[] = [
  {
    id: 'helios',
    name: 'Helios',
    shortName: 'Helios',
    character: 'Жирный · 700',
    weight: 700,
    primaryFamily: 'Helios',
    cssFamily: "'Helios', 'HeliosC', 'Helvetica Neue', 'Arimo', sans-serif",
  },
  {
    id: 'tt-fors',
    name: 'TT Fors',
    shortName: 'TT Fors',
    character: 'Жирный · 700',
    weight: 700,
    primaryFamily: 'TT Fors',
    cssFamily: "'TT Fors', 'TT Fors Variable', 'Poppins', sans-serif",
  },
  {
    id: 'tt-commons',
    name: 'TT Commons Pro',
    shortName: 'TT Commons Pro',
    character: 'Средний · 600',
    weight: 600,
    primaryFamily: 'TT Commons Pro',
    cssFamily: "'TT Commons Pro', 'TT Commons', 'Outfit', sans-serif",
  },
  {
    id: 'ds-digital',
    name: 'DS-Digital',
    shortName: 'DS-Digital',
    character: 'Цифровой · 700',
    weight: 700,
    primaryFamily: 'DS-Digital',
    cssFamily: "'DS-Digital', 'Arimo', 'Helvetica Neue', sans-serif",
  },
];

export interface IconStyleOption {
  id: IconStyleId;
  label: string;
  shortLabel: string;
  description: string;
}

export const ICON_STYLE_OPTIONS: IconStyleOption[] = [
  {
    id: 'solid-antiglare',
    label: 'Solid Антиблик',
    shortLabel: 'Solid',
    description: 'Силуэты на солнце',
  },
  {
    id: 'oem-duotone',
    label: 'OEM Дуотон',
    shortLabel: 'Дуотон',
    description: 'Контур + заливка',
  },
  {
    id: 'cockpit-badge',
    label: 'Кокпит-бейджи',
    shortLabel: 'Кокпит',
    description: 'Плитки CarPlay',
  },
  {
    id: 'micro-hud',
    label: 'Техно HUD',
    shortLabel: 'HUD',
    description: 'Приборный штрих',
  },
];

export interface TempStyleOption {
  id: TempStyleId;
  label: string;
  shortLabel: string;
  description: string;
}

export const TEMP_STYLE_OPTIONS: TempStyleOption[] = [
  {
    id: 'vertical-column',
    label: 'Вертикальная шкала',
    shortLabel: 'Столбец',
    description: 'Толстая шкала слева + крупные цифры',
  },
  {
    id: 'wedge-bar',
    label: 'Клин-термометр',
    shortLabel: 'Клин',
    description: 'Скошенные сегменты в стиле тахометра',
  },
  {
    id: 'arc-dial',
    label: 'Полукольцо-прибор',
    shortLabel: 'Дуга',
    description: 'Дуга C–H слева + крупные цифры',
  },
  {
    id: 'corridor-hud',
    label: 'Термо-коридор HUD',
    shortLabel: 'Коридор',
    description: 'Выделенный зелёный коридор нормы',
  },
  {
    id: 'column-trend',
    label: 'Столбец + тренд',
    shortLabel: 'Тренд',
    description: 'Вертикальные диоды + график прогрева',
  },
];

export interface ThermalScaleSpec {
  minC: number;
  maxC: number;
  coldEndC: number;
  warnStartC: number;
  critStartC: number;
  nominalC: number;
  normalRangeLabel: string;
  midTicks: number[];
}

export function getThermalScaleSpec(
  kind: 'coolant' | 'atf' | 'oil',
  warnC: number,
  minObservedTempC?: number,
  maxObservedTempC?: number,
): ThermalScaleSpec {
  const hasWinterSubZero =
    minObservedTempC !== undefined &&
    Number.isFinite(minObservedTempC) &&
    minObservedTempC < 0;
  const adaptiveMinC = hasWinterSubZero
    ? Math.max(-50, Math.min(-20, Math.floor((minObservedTempC - 5) / 10) * 10))
    : 0;

  if (kind === 'coolant') {
    return {
      minC: adaptiveMinC,
      maxC: 120,
      coldEndC: 75,
      warnStartC: warnC,
      critStartC: warnC + 5,
      nominalC: 90,
      normalRangeLabel: `75–${warnC - 1}°C`,
      midTicks: hasWinterSubZero ? [0, 60, 90] : [60, 90],
    };
  }
  if (kind === 'oil') {
    return {
      minC: adaptiveMinC,
      maxC: 135,
      coldEndC: 70,
      warnStartC: warnC,
      critStartC: warnC + 8,
      nominalC: 95,
      normalRangeLabel: `70–${warnC - 1}°C`,
      midTicks: hasWinterSubZero ? [0, 70, 100] : [70, 100],
    };
  }

  // Adaptive ATF ceiling matching AtfTemperatureCard: 0–120 °C normally, expanding to 150 °C above 110 °C
  const observedHigh =
    maxObservedTempC !== undefined && Number.isFinite(maxObservedTempC)
      ? maxObservedTempC
      : minObservedTempC !== undefined && Number.isFinite(minObservedTempC)
        ? minObservedTempC
        : undefined;
  const adaptiveAtfMaxC =
    observedHigh !== undefined && observedHigh > 110 ? 150 : 120;

  return {
    minC: adaptiveMinC,
    maxC: adaptiveAtfMaxC,
    coldEndC: 45,
    warnStartC: warnC,
    critStartC: warnC + 9,
    nominalC: 75,
    normalRangeLabel: `45–${warnC - 1}°C`,
    midTicks:
      adaptiveAtfMaxC === 150
        ? hasWinterSubZero
          ? [0, 50, 100]
          : [50, 100]
        : hasWinterSubZero
          ? [0, 40, 80]
          : [40, 80],
  };
}

export function getThermalPercent(
  tempC: number,
  spec: ThermalScaleSpec,
): number {
  const ratio = (tempC - spec.minC) / (spec.maxC - spec.minC);
  return Math.max(0, Math.min(100, Number((ratio * 100).toFixed(2))));
}

export function getThermalZoneAt(
  tempC: number,
  spec: ThermalScaleSpec,
): StatusLevel {
  if (tempC < spec.coldEndC) return 'cold';
  if (tempC >= spec.critStartC) return 'critical';
  if (tempC >= spec.warnStartC) return 'warning';
  return 'normal';
}

export const SPEED_MAX = 240;
export const SPEED_WARN = 130;
export const SPEED_CRIT = 160;

export function getSpeedPercent(speedKmh: number): number {
  const clamped = Math.max(0, Math.min(SPEED_MAX, speedKmh));
  return Number(((clamped / SPEED_MAX) * 100).toFixed(2));
}

export function getSpeedZoneAt(speedKmh: number): 'normal' | 'warning' | 'critical' {
  if (speedKmh >= SPEED_CRIT) return 'critical';
  if (speedKmh >= SPEED_WARN) return 'warning';
  return 'normal';
}

export interface GearModeTone {
  tone: 'drive' | 'reverse' | 'neutral';
  modeLabel: string;
  colorVar: string;
  softBg: string;
  borderColor: string;
}

/**
 * Semantic selector color coding for peripheral vision:
 * - D: signature accent blue
 * - R: high-visibility amber-crimson reverse alert
 * - P / N: calm neutral cockpit tone
 */
export function getGearModeTone(selector: GearSelector): GearModeTone {
  if (selector === 'D') {
    return {
      tone: 'drive',
      modeLabel: 'Движение',
      colorVar: 'var(--accent)',
      softBg: 'var(--accent-soft)',
      borderColor: 'var(--accent-border)',
    };
  }
  if (selector === 'R') {
    return {
      tone: 'reverse',
      modeLabel: 'Задний ход',
      colorVar: 'color-mix(in srgb, var(--status-crit) 68%, var(--status-warn))',
      softBg: 'color-mix(in srgb, var(--status-crit) 16%, transparent)',
      borderColor: 'color-mix(in srgb, var(--status-crit) 48%, var(--status-warn))',
    };
  }
  return {
    tone: 'neutral',
    modeLabel: selector === 'P' ? 'Паркинг' : 'Нейтраль',
    colorVar: 'var(--text-primary)',
    softBg: 'var(--bg-card-recessed)',
    borderColor: 'var(--border-subtle)',
  };
}

export interface AccentThemeOption {
  id: AccentTheme;
  label: string;
  swatchDark: string;
  swatchLight: string;
}

export const ACCENT_THEME_OPTIONS: AccentThemeOption[] = [
  { id: 'cyan', label: 'Штатный', swatchDark: '#38BDF8', swatchLight: '#0369A1' },
  { id: 'amber', label: 'Янтарь', swatchDark: '#F59E0B', swatchLight: '#B45309' },
  { id: 'emerald', label: 'Изумруд', swatchDark: '#34D399', swatchLight: '#047857' },
  { id: 'ice', label: 'Кобальт', swatchDark: '#60A5FA', swatchLight: '#1D4ED8' },
  { id: 'titanium', label: 'Титан', swatchDark: '#CBD5E1', swatchLight: '#334155' },
  { id: 'teal', label: 'Бирюза', swatchDark: '#2DD4BF', swatchLight: '#0D9488' },
  { id: 'amethyst', label: 'Аметист', swatchDark: '#A78BFA', swatchLight: '#7C3AED' },
  { id: 'copper', label: 'Медь', swatchDark: '#FB923C', swatchLight: '#C2410C' },
];

export function isValidAccentTheme(value: unknown): value is AccentTheme {
  return (
    typeof value === 'string' &&
    ACCENT_THEME_OPTIONS.some((option) => option.id === value)
  );
}

export function isValidFloatingPillTheme(value: unknown): value is FloatingPillTheme {
  return (
    value === 'auto' ||
    value === 'dark' ||
    value === 'light' ||
    value === 'glass' ||
    value === 'accent'
  );
}

export function isValidFloatingPillVisibility(
  value: unknown,
): value is FloatingPillVisibility {
  return value === 'background' || value === 'always';
}

export function isValidFloatingPillContentMode(
  value: unknown,
): value is FloatingPillContentMode {
  return value === 'hours' || value === 'temps' || value === 'mix';
}

export function isValidWarmupTargetTempC(
  value: unknown,
): value is WarmupTargetTempC {
  return value === 40 || value === 50 || value === 60;
}

export const DEFAULT_SETTINGS: DashboardSettings = {
  vehicleName: 'SANTA FE OBD MONITOR',
  themeMode: 'dark',
  telemetryFont: 'helios',
  iconStyle: 'solid-antiglare',
  tempStyle: 'column-trend',
  fullscreenVariant: 'dual-dials',
  accentTheme: 'cyan',
  scalePreset: 'standard',
  frameMode: 'fullscreen',
  contrastMode: 'standard',
  showPidCodes: true,
  rpmGlow: true,
  floatingPillEnabled: false,
  floatingPillTheme: 'auto',
  floatingPillVisibility: 'background',
  floatingPillHazards: true,
  floatingPillContentMode: 'hours',
  floatingPillSizeMode: 'compact',
  floatingPillLongPressCycle: true,
  floatingPillAlertEscalation: true,
  floatingPillAlertSound: true,
  floatingPillFuelAlertSound: true,
  coolantWarnC: 103,
  atfWarnC: 96,
  lowVoltageWarnV: 12.2,
  warmupNotifyEnabled: true,
  warmupTargetTempC: 50,
  warmupSoundEnabled: true,
};

export function resolveThemeMode(
  mode: ThemeMode,
  systemPrefersDark: boolean,
): 'dark' | 'light' {
  if (mode === 'auto') {
    return systemPrefersDark ? 'dark' : 'light';
  }
  return mode;
}

export function toAlertLevel(level: StatusLevel): CardAlertLevel | undefined {
  if (level === 'warning' || level === 'critical') return level;
  return undefined;
}

export function formatDateDDMMYY(date: Date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}.${mm}.${yy}`;
}

export const OIL_LIMIT_MIN_HOURS = 50;
export const OIL_LIMIT_MAX_HOURS = 500;
export const DEFAULT_OIL_LIMIT_HOURS = 250;

export function isValidOilLimitHours(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= OIL_LIMIT_MIN_HOURS &&
    value <= OIL_LIMIT_MAX_HOURS
  );
}

export function createDefaultEngineHours(date: Date = new Date()): EngineHoursState {
  return {
    currentHours: 0,
    limitHours: DEFAULT_OIL_LIMIT_HOURS,
    intervalStartDate: formatDateDDMMYY(date),
    journal: [],
    intervalDistanceKm: 0,
    intervalColdHours: 0,
    intervalIdleHours: 0,
    intervalRunningHours: 0,
  };
}

export const DEFAULT_ENGINE_HOURS: EngineHoursState = createDefaultEngineHours();

/**
 * Neutral standby telemetry prior to receiving real frames from the vehicle ECU.
 */
export const EMPTY_ECU_TELEMETRY: TelemetryData = {
  speedKmh: 0,
  rpm: 0,
  gear: 0,
  selector: 'P',
  coolantTempC: 0,
  atfTempC: 0,
  oilTempC: 0,
  mapKpa: 0,
  engineLoadPct: 0,
  stftPct: null,
  ltftPct: null,
  fuelSystemStatus: null,
  intakeAirTempC: null,
  ecoActive: false,
  tccSlipRpm: 0,
  tccLocked: false,
  ecuVoltage: 0,
  obdVoltage: 0,
  minCrankVoltage: 0,
  tripMinutes: 0,
  tripDistanceKm: 0,
  avgSpeedKmh: 0,
  idleSharePct: 0,
  coldEngineHours: 0,
};

export function getCoolantStatus(tempC: number, warnC = 103): StatusInfo {
  if (!Number.isFinite(tempC)) {
    return { level: 'normal', label: 'Нет данных' };
  }
  if (tempC < 75) {
    return { level: 'cold', label: 'Прогрев' };
  }
  if (tempC >= warnC + 5) {
    return { level: 'critical', label: 'Перегрев' };
  }
  if (tempC >= warnC) {
    return { level: 'warning', label: 'Высокая' };
  }
  return { level: 'normal', label: 'Норма' };
}

export function getAtfStatus(tempC: number, warnC = 96): StatusInfo {
  if (!Number.isFinite(tempC)) {
    return { level: 'normal', label: 'Нет данных' };
  }
  if (tempC < 45) {
    return { level: 'cold', label: 'Прогрев' };
  }
  if (tempC >= warnC + 9) {
    return { level: 'critical', label: 'Перегрев' };
  }
  if (tempC >= warnC) {
    return { level: 'warning', label: 'Нагрев' };
  }
  return { level: 'normal', label: 'Норма' };
}

export function getOilStatus(tempC: number): StatusInfo {
  if (!Number.isFinite(tempC)) {
    return { level: 'normal', label: 'Нет данных' };
  }
  if (tempC < 70) {
    return { level: 'cold', label: 'Прогрев' };
  }
  if (tempC >= 120) {
    return { level: 'critical', label: 'Перегрев' };
  }
  if (tempC >= 112) {
    return { level: 'warning', label: 'Нагрев' };
  }
  return { level: 'normal', label: 'Норма' };
}

export function getVoltageStatus(
  ecuVoltage: number,
  lowWarnV = 12.2,
  rpm?: number,
): StatusInfo {
  if (!Number.isFinite(ecuVoltage)) {
    return { level: 'normal', label: 'Нет данных' };
  }
  if (ecuVoltage > 14.9) {
    return { level: 'critical', label: 'Перезаряд' };
  }

  // Ignition ON, engine stopped (rpm === 0): resting battery 12.0–12.9 V is normal
  if (rpm !== undefined && Number.isFinite(rpm) && rpm <= 0) {
    const restCritV = Math.min(11.6, lowWarnV);
    if (ecuVoltage < restCritV) {
      return { level: 'critical', label: 'Низкий заряд' };
    }
    if (ecuVoltage < 12.0) {
      return { level: 'warning', label: 'Низкий заряд' };
    }
    return { level: 'normal', label: 'Зажигание · АКБ' };
  }

  // Engine running (or legacy call without rpm): Hyundai AMS smart alternator corridor
  if (ecuVoltage < lowWarnV) {
    return { level: 'critical', label: 'Низкий заряд' };
  }
  if (ecuVoltage < 12.5) {
    return { level: 'warning', label: 'АКБ без заряда' };
  }
  return { level: 'normal', label: 'Норма · AMS' };
}

export function getObdVoltageStatus(obdVoltage: number, lowWarnV = 12.2): StatusInfo {
  if (!Number.isFinite(obdVoltage)) {
    return { level: 'normal', label: 'Нет данных' };
  }
  if (obdVoltage < lowWarnV - 0.3) {
    return { level: 'critical', label: 'Низкое' };
  }
  if (obdVoltage < 12.2) {
    return { level: 'warning', label: 'Ниже нормы' };
  }
  return { level: 'normal', label: 'Норма' };
}

export function getVoltageDelta(ecuVoltage: number, obdVoltage: number): number {
  return Number((ecuVoltage - obdVoltage).toFixed(2));
}

export function formatSignedDelta(value: number, decimals = 2): string {
  const fixed = Math.abs(value).toFixed(decimals);
  if (value > 0) return `+${fixed}`;
  if (value < 0) return `-${fixed}`;
  return `0.${'0'.repeat(decimals)}`;
}

export function getRpmSegments(rpm: number): RpmSegment[] {
  const clamped = Math.max(0, Math.min(RPM_MAX, rpm));
  const activeCount = Math.round((clamped / RPM_MAX) * RPM_SEGMENTS_COUNT);
  return Array.from({ length: RPM_SEGMENTS_COUNT }, (_, index) => {
    const segRpm = ((index + 1) / RPM_SEGMENTS_COUNT) * RPM_MAX;
    const zone: RpmSegment['zone'] =
      segRpm >= RPM_REDLINE ? 'critical' : segRpm > 6000 ? 'warning' : 'normal';
    return {
      index,
      active: index < activeCount,
      zone,
    };
  });
}

export function getRpmStatus(rpm: number): StatusInfo {
  if (rpm <= 0) return { level: 'normal', label: 'Остановлен' };
  if (rpm >= RPM_REDLINE) return { level: 'critical', label: 'Отсечка' };
  if (rpm >= 5800) return { level: 'warning', label: 'Высокие' };
  return { level: 'normal', label: 'Норма' };
}

export function getOilResourceStats(currentHours: number, limitHours: number): {
  remainingHours: number;
  percentUsed: number;
  status: StatusInfo;
} {
  const safeHours = Math.max(0, currentHours);
  const remainingHours = Math.max(0, Number((limitHours - safeHours).toFixed(1)));
  const percentUsed = Math.min(100, Math.max(0, (safeHours / limitHours) * 100));

  let status: StatusInfo;
  if (safeHours >= limitHours) {
    status = { level: 'critical', label: 'Пора менять масло' };
  } else if (remainingHours <= 25) {
    status = { level: 'warning', label: 'Скоро замена' };
  } else {
    status = { level: 'normal', label: 'Ресурс в норме' };
  }

  return { remainingHours, percentUsed, status };
}

export function formatTripDuration(totalMinutes: number): string {
  const clamped = Math.max(0, Math.floor(totalMinutes));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${hours}ч ${String(mins).padStart(2, '0')}м`;
}

export interface SystemAlert {
  id: 'coolant' | 'atf' | 'oil' | 'battery' | 'fuel' | 'hours';
  severity: CardAlertLevel;
  tab: NavTabId;
  shortLabel: string;
  detail: string;
  priority: number;
}

export interface ComputeSystemAlertsInput {
  isConnected: boolean;
  telemetry: TelemetryData;
  engineHours: EngineHoursState;
  settings: DashboardSettings;
  fuelAlertLevel?: FuelAlertLevel | null;
}

/**
 * Computes a prioritized, compact list of active warnings and critical alerts
 * across vehicle systems. Live telemetry checks run only when ECU data is
 * connected/valid; persisted oil service reminders remain active.
 */
export function computeSystemAlerts({
  isConnected,
  telemetry,
  engineHours,
  settings,
  fuelAlertLevel = null,
}: ComputeSystemAlertsInput): SystemAlert[] {
  const alerts: SystemAlert[] = [];

  if (isConnected) {
    if (Number.isFinite(telemetry.coolantTempC)) {
      const coolant = getCoolantStatus(telemetry.coolantTempC, settings.coolantWarnC);
      if (coolant.level === 'critical' || coolant.level === 'warning') {
        const temp = Math.round(telemetry.coolantTempC);
        alerts.push({
          id: 'coolant',
          severity: coolant.level,
          tab: 'engine',
          shortLabel: `ОЖ ${temp} °C`,
          detail: `Охлаждающая жидкость ${temp} °C (${coolant.label})`,
          priority: coolant.level === 'critical' ? 100 : 50,
        });
      }
    }

    if (Number.isFinite(telemetry.atfTempC)) {
      const atf = getAtfStatus(telemetry.atfTempC, settings.atfWarnC);
      if (atf.level === 'critical' || atf.level === 'warning') {
        const temp = Math.round(telemetry.atfTempC);
        alerts.push({
          id: 'atf',
          severity: atf.level,
          tab: 'transmission',
          shortLabel: `АКПП ${temp} °C`,
          detail: `Температура АКПП ${temp} °C (${atf.label})`,
          priority: atf.level === 'critical' ? 95 : 48,
        });
      }
    }

    if (Number.isFinite(telemetry.oilTempC) && telemetry.oilTempC > 0) {
      const oil = getOilStatus(telemetry.oilTempC);
      if (oil.level === 'critical' || oil.level === 'warning') {
        const temp = Math.round(telemetry.oilTempC);
        alerts.push({
          id: 'oil',
          severity: oil.level,
          tab: 'engine',
          shortLabel: `Масло ${temp} °C`,
          detail: `Температура масла ДВС ${temp} °C (${oil.label})`,
          priority: oil.level === 'critical' ? 92 : 45,
        });
      }
    }

    if (Number.isFinite(telemetry.ecuVoltage) && telemetry.ecuVoltage > 0) {
      const voltage = getVoltageStatus(
        telemetry.ecuVoltage,
        settings.lowVoltageWarnV,
        telemetry.rpm,
      );
      if (voltage.level === 'critical' || voltage.level === 'warning') {
        const volts = telemetry.ecuVoltage.toFixed(1);
        alerts.push({
          id: 'battery',
          severity: voltage.level,
          tab: 'battery',
          shortLabel: `АКБ ${volts} В`,
          detail: `Напряжение АКБ ${volts} В (${voltage.label})`,
          priority: voltage.level === 'critical' ? 90 : 42,
        });
      }
    }

    if (
      fuelAlertLevel &&
      telemetry.ltftPct !== null &&
      Number.isFinite(telemetry.ltftPct)
    ) {
      const val = telemetry.ltftPct;
      const sign = val > 0.05 ? '+' : val < -0.05 ? '−' : '';
      const abs = Math.abs(val);
      alerts.push({
        id: 'fuel',
        severity: fuelAlertLevel === 'crit' ? 'critical' : 'warning',
        tab: 'fuel',
        shortLabel: `Топливо ${sign}${abs.toFixed(1)} %`,
        detail: `Долговременная коррекция LTFT ${sign}${abs.toFixed(1)} % — устойчивое отклонение смеси`,
        priority: fuelAlertLevel === 'crit' ? 88 : 40,
      });
    }
  }

  if (Number.isFinite(engineHours.currentHours) && engineHours.currentHours > 0) {
    const oilStats = getOilResourceStats(
      engineHours.currentHours,
      engineHours.limitHours,
    );
    if (oilStats.status.level === 'critical' || oilStats.status.level === 'warning') {
      alerts.push({
        id: 'hours',
        severity: oilStats.status.level,
        tab: 'hours',
        shortLabel:
          oilStats.status.level === 'critical'
            ? 'Замена масла'
            : `ТО ${Math.round(oilStats.remainingHours)} ч`,
        detail: `Ресурс масла: ${oilStats.status.label}`,
        priority: oilStats.status.level === 'critical' ? 80 : 35,
      });
    }
  }

  return alerts.sort((a, b) => b.priority - a.priority);
}

export function buildTabAlertMap(
  alerts: SystemAlert[],
): Partial<Record<NavTabId, CardAlertLevel>> {
  const map: Partial<Record<NavTabId, CardAlertLevel>> = {};
  for (const alert of alerts) {
    const existing = map[alert.tab];
    if (!existing || (existing === 'warning' && alert.severity === 'critical')) {
      map[alert.tab] = alert.severity;
    }
  }
  return map;
}

export function statusColorVar(level: StatusLevel): string {
  switch (level) {
    case 'cold':
      return 'var(--status-cold)';
    case 'normal':
      return 'var(--status-ok)';
    case 'warning':
      return 'var(--status-warn)';
    case 'critical':
      return 'var(--status-crit)';
  }
}

export function statusBadgeVars(level: StatusLevel): {
  bg: string;
  text: string;
  border: string;
} {
  switch (level) {
    case 'cold':
      return {
        bg: 'var(--status-cold-badge-bg)',
        text: 'var(--status-cold-badge-text)',
        border: 'var(--status-cold-badge-border)',
      };
    case 'normal':
      return {
        bg: 'var(--status-ok-badge-bg)',
        text: 'var(--status-ok-badge-text)',
        border: 'var(--status-ok-badge-border)',
      };
    case 'warning':
      return {
        bg: 'var(--status-warn-badge-bg)',
        text: 'var(--status-warn-badge-text)',
        border: 'var(--status-warn-badge-border)',
      };
    case 'critical':
      return {
        bg: 'var(--status-crit-badge-bg)',
        text: 'var(--status-crit-badge-text)',
        border: 'var(--status-crit-badge-border)',
      };
  }
}
