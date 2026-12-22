import type { FuelSystemStatus } from '../domain/model/types';

export type { FuelSystemStatus };

export type NavTabId =
  | 'home'
  | 'custom'
  | 'engine'
  | 'transmission'
  | 'hours'
  | 'battery'
  | 'charts'
  | 'fuel'
  | 'settings';

export type GearSelector = 'P' | 'R' | 'N' | 'D';

export type StatusLevel = 'cold' | 'normal' | 'warning' | 'critical';
export type CardAlertLevel = 'warning' | 'critical';

export type EcuConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export type EcuTransportType = 'serial' | 'bridge';

export interface EcuConnectionState {
  status: EcuConnectionStatus;
  transport: EcuTransportType | null;
  adapterName: string | null;
  protocol: string | null;
  lastFrameAt: number | null;
  errorMessage: string | null;
  isAccStandby: boolean;
}

export type ThemeMode = 'dark' | 'light' | 'auto';
export type BuiltInTelemetryFontId = 'helios' | 'tt-fors' | 'tt-commons' | 'ds-digital';
export type TelemetryFontId = BuiltInTelemetryFontId | `custom-${string}`;

export interface CustomTelemetryFont {
  id: `custom-${string}`;
  name: string;
  fileName: string;
  familyName: string;
  dataUrl: string;
}
export type IconStyleId =
  | 'oem-duotone'
  | 'cockpit-badge'
  | 'micro-hud'
  | 'solid-antiglare';
export type TempStyleId =
  | 'vertical-column'
  | 'wedge-bar'
  | 'arc-dial'
  | 'corridor-hud'
  | 'column-trend';
export type FullscreenVariantId = 'dual-dials';
export type AccentTheme =
  | 'cyan'
  | 'amber'
  | 'emerald'
  | 'ice'
  | 'titanium'
  | 'teal'
  | 'amethyst'
  | 'copper';
export type ScalePreset = 'compact' | 'standard' | 'large';
export type FrameMode = 'bezel' | 'fullscreen';
export type ContrastMode = 'standard' | 'high';

export interface TelemetryFieldAvailability {
  speed?: boolean;
  rpm?: boolean;
  coolantTempC?: boolean;
  atfTempC?: boolean;
  oilTempC?: boolean;
  mapKpa?: boolean;
  engineLoadPct?: boolean;
  ecoActive?: boolean;
  selector?: boolean;
  tcc?: boolean;
  stftPct?: boolean;
  ltftPct?: boolean;
  fuelSystemStatus?: boolean;
  intakeAirTempC?: boolean;
}

export interface TelemetryData {
  speedKmh: number;
  rpm: number;
  gear: number; // 1..6 when selector === 'D', 0 otherwise
  selector: GearSelector;
  coolantTempC: number;
  atfTempC: number;
  oilTempC: number;
  mapKpa: number;
  engineLoadPct: number;
  stftPct: number | null;
  ltftPct: number | null;
  fuelSystemStatus: FuelSystemStatus | null;
  intakeAirTempC: number | null;
  ecoActive: boolean;
  tccSlipRpm: number;
  tccLocked: boolean;
  ecuVoltage: number;
  obdVoltage: number;
  minCrankVoltage: number;
  tripMinutes: number;
  tripDistanceKm: number;
  avgSpeedKmh: number;
  idleSharePct: number;
  coldEngineHours: number;
  availableFields?: TelemetryFieldAvailability;
}

export interface OilChangeRecord {
  id: string;
  date: string;
  hoursAtChange: number;
  limitHours: number;
  estimatedKm: number;
  coldHours: number;
  idleSharePct: number;
}

export interface EngineHoursState {
  currentHours: number;
  limitHours: number;
  intervalStartDate: string;
  journal: OilChangeRecord[];
  /** Accumulated totals across the entire current oil-change interval */
  intervalDistanceKm?: number;
  intervalColdHours?: number;
  intervalIdleHours?: number;
  intervalRunningHours?: number;
}

export type FloatingPillTheme = 'auto' | 'dark' | 'light' | 'glass' | 'accent';
export type FloatingPillVisibility = 'background' | 'always';
export type FloatingPillContentMode = 'hours' | 'temps' | 'mix';
export type FloatingPillSizeMode = 'compact' | 'enlarged';
export type WarmupTargetTempC = 40 | 50 | 60;

export interface DashboardSettings {
  vehicleName: string;
  themeMode: ThemeMode;
  telemetryFont: TelemetryFontId;
  iconStyle: IconStyleId;
  tempStyle: TempStyleId;
  fullscreenVariant: FullscreenVariantId;
  accentTheme: AccentTheme;
  scalePreset: ScalePreset;
  frameMode: FrameMode;
  contrastMode: ContrastMode;
  showPidCodes: boolean;
  rpmGlow: boolean;
  floatingPillEnabled: boolean;
  floatingPillTheme: FloatingPillTheme;
  floatingPillVisibility: FloatingPillVisibility;
  floatingPillHazards: boolean;
  floatingPillContentMode: FloatingPillContentMode;
  floatingPillSizeMode: FloatingPillSizeMode;
  floatingPillLongPressCycle: boolean;
  floatingPillAlertEscalation: boolean;
  floatingPillAlertSound: boolean;
  floatingPillFuelAlertSound: boolean;
  coolantWarnC: number;
  atfWarnC: number;
  lowVoltageWarnV: number;
  warmupNotifyEnabled: boolean;
  warmupTargetTempC: WarmupTargetTempC;
  warmupSoundEnabled: boolean;
}
