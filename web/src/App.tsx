import {
  Suspense,
  lazy,
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { EcuConnectionPopover } from './components/EcuConnectionPopover';
import { GpsStatusPopover } from './components/GpsStatusPopover';
import { FullscreenDashboardHost } from './components/fullscreen/FullscreenDashboardHost';
import { ImmersiveHudOverlay } from './components/ImmersiveHudOverlay';
import { Sidebar } from './components/Sidebar';
import { StartupSplashOverlay } from './components/StartupSplashOverlay';
import { TopBar } from './components/TopBar';
import { EcuAccStandbyContext, EcuLiveDataContext } from './components/ui/ThermalGauge';
import type {
  CustomTelemetryFont,
  DashboardSettings,
  EcuConnectionState,
  EngineHoursState,
  NavTabId,
  OilChangeRecord,
  TelemetryData,
} from './types/dashboard';
import {
  buildCustomFontCssFamily,
  purgeShadowedBuiltInFonts,
  removeCustomFontFromList,
  resolveActiveCustomFont,
} from './utils/customFonts';
import {
  EcuObdClient,
  INITIAL_ECU_CONNECTION,
  shouldTriggerStreamStaleWatchdog,
} from './utils/ecuClient';
import { installBackgroundTickBridge } from './data/obd/backgroundTick';
import { getNativeBridgeApi } from './data/transport/NativeBridgeTransport';
import {
  buildFloatingPillPayload,
  createFloatingPillDispatcher,
  cssColorToHex,
  playAlertChime,
  resolvePillTemps,
} from './utils/floatingPillBridge';
import {
  openNativeLocationSettings,
  parseGpsStatusJson,
  readInitialGpsStatus,
  refreshNativeCameraDb,
  requestNativeLocationPermission,
  type GpsUiState,
} from './utils/gpsBridge';
import {
  isNativeCameraBridgeAvailable,
  parseCameraStateJson,
  readInitialCameraState,
  requestNativeCameraEnabled,
  requestNativeCameraHazardSoundEnabled,
  requestNativeCameraPillOverspeed,
  requestNativeCameraSoundChannel,
  requestNativeCameraSoundDuckMusic,
  requestNativeCameraSoundEnabled,
  requestNativeCameraSoundVolume,
  requestNativeCameraTolerance,
  requestNativeCameraWarnWithoutOverspeed,
  requestNativePlayCameraSoundTest,
  type CameraSoundChannel,
  type CameraSoundTestScenario,
  type CameraUiState,
} from './utils/cameraBridge';
import { playCameraSoundPreview } from './utils/cameraSoundPreview';
import { createFuelAlertTracker, type FuelAlertLevel } from './utils/fuelDiagnostics';
import {
  createPillAlertSoundController,
  isValidNavTabId,
  selectPriorityPillAlert,
  type PillAlertSelection,
} from './utils/pillAlertEscalation';
import { WARMUP_BANNER_DURATION_MS, createWarmupAutomaton } from './utils/warmupAlert';
import {
  loadChromeHidden,
  loadCustomFonts,
  loadEngineHours,
  loadSettings,
  saveChromeHidden,
  saveCustomFonts,
  saveEngineHours,
  saveEngineHoursBackup,
  saveSettings,
} from './utils/storage';
import {
  classifyScreenGesture,
  getAdjacentNavTab,
  isInteractiveTapTarget,
  isSwipeBlockedTarget,
} from './utils/screenGestures';
import {
  EMPTY_ECU_TELEMETRY,
  HEAD_UNIT_HEIGHT,
  HEAD_UNIT_WIDTH,
  buildTabAlertMap,
  computeHeadUnitScale,
  computeSystemAlerts,
  isValidFloatingPillContentMode,
  isValidOilLimitHours,
  resolveThemeMode,
} from './utils/telemetry';
import { useTripRecorder } from './hooks/useTripRecorder';
import {
  buildAlertsSignature,
  createLiveTelemetryStore,
  mergeTelemetryPatch,
  shouldCommitRootTelemetry,
} from './utils/liveTelemetryStore';
import {
  applyEngineHoursTick,
  createDefaultEngineHoursState,
  didTripClose,
  resetOilChangeInterval,
  resumeEngineHoursState,
  summarizeEngineHours,
  type EngineHoursState as TrackerHoursState,
  type EngineHoursTick,
} from './domain/hours/EngineHoursTracker';

const loadHomeScreen = () => import('./components/HomeScreen');
const loadEngineScreen = () => import('./components/EngineScreen');
const loadTransmissionScreen = () => import('./components/TransmissionScreen');
const loadEngineHoursScreen = () => import('./components/EngineHoursScreen');
const loadBatteryScreen = () => import('./components/BatteryScreen');
const loadChartsScreen = () => import('./components/ChartsScreen');
const loadFuelScreen = () => import('./components/FuelScreen');
const loadSettingsScreen = () => import('./components/SettingsScreen');

const MemoFullscreenDashboardHost = memo(FullscreenDashboardHost);
const LazyHomeScreen = lazy(() =>
  loadHomeScreen().then((m) => ({ default: m.HomeScreen })),
);
const LazyEngineScreen = lazy(() =>
  loadEngineScreen().then((m) => ({ default: m.EngineScreen })),
);
const LazyTransmissionScreen = lazy(() =>
  loadTransmissionScreen().then((m) => ({ default: m.TransmissionScreen })),
);
const LazyEngineHoursScreen = lazy(() =>
  loadEngineHoursScreen().then((m) => ({ default: m.EngineHoursScreen })),
);
const LazyBatteryScreen = lazy(() =>
  loadBatteryScreen().then((m) => ({ default: m.BatteryScreen })),
);
const LazyChartsScreen = lazy(() =>
  loadChartsScreen().then((m) => ({ default: m.ChartsScreen })),
);
const LazyFuelScreen = lazy(() =>
  loadFuelScreen().then((m) => ({ default: m.FuelScreen })),
);
const LazySettingsScreen = lazy(() =>
  loadSettingsScreen().then((m) => ({ default: m.SettingsScreen })),
);

declare global {
  interface Window {
    __SANTA_FE_ECU__?: {
      pushTelemetry: (patch: Partial<TelemetryData>, adapterName?: string) => void;
      disconnect: () => void;
    };
    __SANTA_FE_NATIVE_RESUME__?: () => void;
    __SANTA_FE_BG_TICK__?: () => void;
    __SANTA_FE_FLUSH_HOURS__?: () => void;
    __SANTA_FE_SPLASH_DISMISSED__?: () => void;
    __SANTA_FE_OPEN_TAB__?: (tabId: string) => void;
    __SANTA_FE_PENDING_TAB__?: string;
    __SANTA_FE_PILL_MODE_CHANGED__?: (mode: string) => void;
    __SANTA_FE_PENDING_PILL_MODE__?: string;
    __SANTA_FE_GPS_STATE__?: (json: string) => void;
    __SANTA_FE_PENDING_GPS_STATE__?: string;
    __SANTA_FE_CAMERA_STATE__?: (json: string) => void;
    __SANTA_FE_PENDING_CAMERA_STATE__?: string;
  }
}

function formatNow() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return {
    dateLabel: `${dd}.${mm}.${yy}`,
    timeLabel: `${hh}:${min}`,
  };
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

const HOURS_SAVE_THROTTLE_MS = 20_000;
const HOURS_UI_MIRROR_INTERVAL_MS = 1_000;
const FUEL_HISTORY_SAMPLE_MS = 1_000;
const FUEL_HISTORY_MAX_POINTS = 60;
const TRACKER_STORAGE_KEY = 'santafe_obd_hours_tracker_v1';

function getMonoMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function parseIntervalStartDate(label: string): number | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(label.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const yy = Number(match[3]);
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  const date = new Date(year, month - 1, day);
  return Number.isFinite(date.getTime()) ? date.getTime() : null;
}

function createTrackerFromUiHours(ui: EngineHoursState): TrackerHoursState {
  const base = createDefaultEngineHoursState(
    parseIntervalStartDate(ui.intervalStartDate) ?? Date.now(),
  );
  const totalSeconds = Math.max(0, ui.currentHours) * 3600;
  return {
    ...base,
    targetHours: ui.limitHours,
    committedSeconds: totalSeconds,
    idleSeconds: Math.min(Math.max(0, ui.intervalIdleHours ?? 0) * 3600, totalSeconds),
    coldSeconds: Math.min(Math.max(0, ui.intervalColdHours ?? 0) * 3600, totalSeconds),
    estimatedKm: Math.max(0, ui.intervalDistanceKm ?? 0),
  };
}

function loadTrackerState(ui: EngineHoursState): TrackerHoursState {
  try {
    const raw = window.localStorage.getItem(TRACKER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TrackerHoursState>;
      if (
        parsed &&
        typeof parsed.committedSeconds === 'number' &&
        typeof parsed.targetHours === 'number'
      ) {
        const restored = resumeEngineHoursState({
          ...createDefaultEngineHoursState(),
          ...parsed,
          history: Array.isArray(parsed.history) ? parsed.history : [],
        });
        const trackerSummary = summarizeEngineHours(restored);
        if (ui.currentHours > trackerSummary.totalHours + 0.0005) {
          return {
            ...createTrackerFromUiHours(ui),
            history: restored.history,
          };
        }
        return restored;
      }
    }
  } catch (error) {
    console.warn(
      'Не удалось прочитать сохранённые моточасы, используется значение по умолчанию',
      error,
    );
  }
  return createTrackerFromUiHours(ui);
}

function saveTrackerState(state: TrackerHoursState): boolean {
  try {
    window.localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function mirrorTrackerToUiHours(
  prev: EngineHoursState,
  tracker: TrackerHoursState,
): EngineHoursState {
  const summary = summarizeEngineHours(tracker);
  return {
    ...prev,
    currentHours: Number(summary.totalHours.toFixed(5)),
    intervalDistanceKm: Number(tracker.estimatedKm.toFixed(4)),
    intervalColdHours: Number((tracker.coldSeconds / 3600).toFixed(5)),
    intervalIdleHours: Number((tracker.idleSeconds / 3600).toFixed(5)),
    intervalRunningHours: Number(summary.totalHours.toFixed(5)),
  };
}

function buildTripPatchFromTracker(
  tracker: TrackerHoursState,
): Pick<
  TelemetryData,
  'tripMinutes' | 'tripDistanceKm' | 'avgSpeedKmh' | 'idleSharePct' | 'coldEngineHours'
> {
  const summary = summarizeEngineHours(tracker);
  return {
    tripMinutes: summary.currentTripSeconds / 60,
    tripDistanceKm: Math.round(tracker.estimatedKm * 10) / 10,
    avgSpeedKmh: Math.round(summary.avgSpeedKmh * 10) / 10,
    idleSharePct: Math.round(summary.idlePct),
    coldEngineHours: Math.round(summary.coldHours * 10) / 10,
  };
}

function createEmptyTelemetry(tracker: TrackerHoursState): TelemetryData {
  return {
    ...EMPTY_ECU_TELEMETRY,
    ...buildTripPatchFromTracker(tracker),
    availableFields: {},
  };
}

const readFiniteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTabId>('custom');
  const [chromeHidden, setChromeHidden] = useState<boolean>(loadChromeHidden);
  const [swipeHudVisible, setSwipeHudVisible] = useState(false);
  const [appReady, setAppReady] = useState(false);
  const [ceremonyReady, setCeremonyReady] = useState(false);
  const [ecuMenuOpen, setEcuMenuOpen] = useState(false);
  const [gpsMenuOpen, setGpsMenuOpen] = useState(false);
  const [gpsState, setGpsState] = useState<GpsUiState>(readInitialGpsStatus);
  const [cameraState, setCameraState] = useState<CameraUiState>(readInitialCameraState);
  const activeTabRef = useRef<NavTabId>(activeTab);
  activeTabRef.current = activeTab;
  const ecuMenuOpenRef = useRef<boolean>(ecuMenuOpen);
  ecuMenuOpenRef.current = ecuMenuOpen;
  const gpsMenuOpenRef = useRef<boolean>(gpsMenuOpen);
  gpsMenuOpenRef.current = gpsMenuOpen;
  const swipeHudTimerRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const pointerGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    maxMovePx: number;
    startTimeMs: number;
    startedOnInteractive: boolean;
    startedOnSwipeBlocker: boolean;
  } | null>(null);
  const [ecuConnection, setEcuConnection] =
    useState<EcuConnectionState>(INITIAL_ECU_CONNECTION);

  const initialHoursBundleRef = useRef<{
    ui: EngineHoursState;
    tracker: TrackerHoursState;
  } | null>(null);
  if (initialHoursBundleRef.current === null) {
    const savedUi = loadEngineHours();
    const tracker = loadTrackerState(savedUi);
    initialHoursBundleRef.current = {
      ui: mirrorTrackerToUiHours(savedUi, tracker),
      tracker,
    };
  }
  const initialHoursBundle = initialHoursBundleRef.current;

  const [telemetry, setTelemetry] = useState<TelemetryData>(() =>
    createEmptyTelemetry(initialHoursBundle.tracker),
  );
  const liveTelemetryStoreRef = useRef(createLiveTelemetryStore(telemetry));
  const committedTelemetryRef = useRef<TelemetryData>(telemetry);
  const lastRootTelemetryCommitAtRef = useRef<number>(0);
  const ecuConnectedRef = useRef<boolean>(false);
  ecuConnectedRef.current =
    ecuConnection.status === 'connected' && !ecuConnection.isAccStandby;

  const [engineHours, setEngineHours] = useState<EngineHoursState>(
    initialHoursBundle.ui,
  );
  const [customFonts, setCustomFonts] =
    useState<CustomTelemetryFont[]>(loadCustomFonts);
  const [settings, setSettings] = useState<DashboardSettings>(() =>
    loadSettings(loadCustomFonts()),
  );
  const settingsRef = useRef<DashboardSettings>(settings);
  settingsRef.current = settings;
  const [systemPrefersDark, setSystemPrefersDark] = useState(getSystemPrefersDark);
  const loadedFontFacesRef = useRef<Map<string, FontFace>>(new Map());
  const ecuClientRef = useRef<EcuObdClient | null>(null);
  const bridgeLiveRef = useRef<{
    rpm: number | null;
    speedKmh: number | null;
    coolantTempC: number | null;
  }>({ rpm: null, speedKmh: null, coolantTempC: null });
  const telemetryRef = useRef<TelemetryData>(telemetry);
  const engineHoursRef = useRef<EngineHoursState>(engineHours);
  const trackerRef = useRef<TrackerHoursState>(initialHoursBundle.tracker);
  const dirtyEngineHoursRef = useRef<boolean>(false);
  const lastEngineHoursSaveAtRef = useRef<number>(Date.now());
  const lastHoursUiMirrorAtRef = useRef<number>(0);
  const lastReportedEngineActiveRef = useRef<boolean | null>(null);
  const visibleSinceRef = useRef<number>(Date.now());
  const fuelHistoryRef = useRef<{ stft: number[]; ltft: number[] }>({
    stft: [],
    ltft: [],
  });
  const lastFuelSampleAtRef = useRef<number>(0);
  const fuelAlertTrackerRef = useRef(createFuelAlertTracker());
  const fuelAlertLevelRef = useRef<FuelAlertLevel | null>(null);
  const [fuelAlertLevel, setFuelAlertLevel] = useState<FuelAlertLevel | null>(null);

  committedTelemetryRef.current = telemetry;
  engineHoursRef.current = engineHours;

  const commitTelemetryToRoot = useCallback((next: TelemetryData) => {
    telemetryRef.current = next;
    committedTelemetryRef.current = next;
    lastRootTelemetryCommitAtRef.current = getMonoMs();
    liveTelemetryStoreRef.current.publish(next);
    setTelemetry(next);
  }, []);

  const [clock, setClock] = useState(formatNow);

  const resolvedTheme = resolveThemeMode(settings.themeMode, systemPrefersDark);
  const resolvedThemeRef = useRef<'dark' | 'light'>(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;
  const isAccStandby = ecuConnection.status === 'connected' && ecuConnection.isAccStandby;
  const isEcuLive = ecuConnection.status === 'connected' && !isAccStandby;
  const pillTemps = resolvePillTemps(
    isEcuLive,
    telemetry.coolantTempC,
    telemetry.atfTempC,
    telemetry.availableFields,
  );
  const pillCoolantC = pillTemps.coolantTempC;
  const pillAtfC = pillTemps.atfTempC;
  const tripRecorder = useTripRecorder({
    store: liveTelemetryStoreRef.current,
    isEcuLive,
  });

  const prevAlertsRef = useRef<{ sig: string; list: ReturnType<typeof computeSystemAlerts> }>({
    sig: '',
    list: [],
  });
  const activeAlerts = useMemo(() => {
    const next = computeSystemAlerts({
      isConnected: isEcuLive,
      telemetry,
      engineHours,
      settings,
      fuelAlertLevel,
    });
    const sig = buildAlertsSignature(next);
    if (sig === prevAlertsRef.current.sig) {
      return prevAlertsRef.current.list;
    }
    prevAlertsRef.current = { sig, list: next };
    return next;
  }, [isEcuLive, telemetry, engineHours, settings, fuelAlertLevel]);

  const tabAlerts = useMemo(() => buildTabAlertMap(activeAlerts), [activeAlerts]);

  const pillAlert = useMemo(
    () => selectPriorityPillAlert(activeAlerts, isEcuLive),
    [activeAlerts, isEcuLive],
  );
  const pillAlertRef = useRef<PillAlertSelection | null>(pillAlert);
  pillAlertRef.current = pillAlert;
  const warmupBannerTextRef = useRef<string>('');
  const pillAccentColorsRef = useRef<{ accentHex: string; accentOnSolidHex: string }>({
    accentHex: resolvedTheme === 'light' ? '#0369A1' : '#38BDF8',
    accentOnSolidHex: resolvedTheme === 'light' ? '#FFFFFF' : '#071520',
  });
  const pillDispatcherRef = useRef(createFloatingPillDispatcher());

  const pushFloatingPillNow = useCallback(
    (overrides?: {
      engineHours?: EngineHoursState;
      telemetry?: TelemetryData;
      isEcuLive?: boolean;
      pillAlert?: PillAlertSelection | null;
      warmupBannerText?: string;
      force?: boolean;
    }) => {
      const payload = buildFloatingPillPayload({
        settings: settingsRef.current,
        resolvedTheme: resolvedThemeRef.current,
        accentHex: pillAccentColorsRef.current.accentHex,
        accentOnSolidHex: pillAccentColorsRef.current.accentOnSolidHex,
        engineHours: overrides?.engineHours ?? engineHoursRef.current,
        telemetry: overrides?.telemetry ?? telemetryRef.current,
        isEcuLive: overrides?.isEcuLive ?? ecuConnectedRef.current,
        pillAlert:
          overrides && 'pillAlert' in overrides
            ? (overrides.pillAlert ?? null)
            : pillAlertRef.current,
        warmupBannerText:
          overrides?.warmupBannerText ?? warmupBannerTextRef.current,
      });
      pillDispatcherRef.current.dispatch(payload, { force: overrides?.force });
    },
    [],
  );

  const pillAlertControllerRef = useRef(createPillAlertSoundController());
  const appVisibleRef = useRef<boolean>(
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden',
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const updateVisibility = () => {
      appVisibleRef.current = document.visibilityState !== 'hidden';
    };
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);

  const evaluatePillAlertSound = useCallback(() => {
    const currentSettings = settingsRef.current;
    const currentAlert = pillAlertRef.current;
    const soundEnabled =
      currentSettings.floatingPillAlertSound &&
      (currentAlert?.id !== 'fuel' || currentSettings.floatingPillFuelAlertSound);
    const decision = pillAlertControllerRef.current.evaluate({
      alert: currentAlert,
      nowMs: getMonoMs(),
      escalationEnabled: currentSettings.floatingPillAlertEscalation,
      soundEnabled,
      appVisible: appVisibleRef.current,
      activeTab: activeTabRef.current,
    });
    if (decision) {
      playAlertChime(decision);
    }
  }, []);

  useEffect(() => {
    evaluatePillAlertSound();
  }, [
    pillAlert,
    settings.floatingPillAlertEscalation,
    settings.floatingPillAlertSound,
    settings.floatingPillFuelAlertSound,
    activeTab,
    evaluatePillAlertSound,
  ]);

  useEffect(() => {
    const id = window.setInterval(evaluatePillAlertSound, 1000);
    return () => window.clearInterval(id);
  }, [evaluatePillAlertSound]);

  const evaluateFuelAlert = useCallback(() => {
    const currentTelemetry = telemetryRef.current;
    const availability = currentTelemetry.availableFields;
    const next = fuelAlertTrackerRef.current.evaluate({
      nowMs: getMonoMs(),
      isLive: ecuConnectedRef.current,
      fuelSystemStatus:
        availability?.fuelSystemStatus === false
          ? null
          : currentTelemetry.fuelSystemStatus,
      ltftPct:
        availability?.ltftPct === false ? null : currentTelemetry.ltftPct,
    });
    if (fuelAlertLevelRef.current === next) return;
    fuelAlertLevelRef.current = next;
    setFuelAlertLevel(next);
    const nextAlerts = computeSystemAlerts({
      isConnected: ecuConnectedRef.current,
      telemetry: currentTelemetry,
      engineHours: engineHoursRef.current,
      settings: settingsRef.current,
      fuelAlertLevel: next,
    });
    const nextPillAlert = selectPriorityPillAlert(nextAlerts, ecuConnectedRef.current);
    pillAlertRef.current = nextPillAlert;
    pushFloatingPillNow({ pillAlert: nextPillAlert });
  }, [pushFloatingPillNow]);

  useEffect(() => {
    const id = window.setInterval(evaluateFuelAlert, 1000);
    return () => window.clearInterval(id);
  }, [evaluateFuelAlert]);

  const warmupAutomatonRef = useRef(createWarmupAutomaton());
  const warmupBannerTimerRef = useRef<number | null>(null);
  const [warmupBannerText, setWarmupBannerText] = useState('');

  const triggerWarmupBanner = useCallback((tempC: number, forceSound = false) => {
    const rounded = Math.max(0, Math.round(tempC));
    if (forceSound || settingsRef.current.warmupSoundEnabled) {
      playAlertChime('ready');
    }
    const text = `ДВС прогрет · ${rounded} °C`;
    warmupBannerTextRef.current = text;
    setWarmupBannerText(text);
    pushFloatingPillNow({ warmupBannerText: text });
    if (warmupBannerTimerRef.current !== null) {
      window.clearTimeout(warmupBannerTimerRef.current);
    }
    warmupBannerTimerRef.current = window.setTimeout(() => {
      warmupBannerTimerRef.current = null;
      warmupBannerTextRef.current = '';
      setWarmupBannerText('');
      pushFloatingPillNow({ warmupBannerText: '' });
    }, WARMUP_BANNER_DURATION_MS);
  }, [pushFloatingPillNow]);

  const evaluateWarmup = useCallback(() => {
    const currentSettings = settingsRef.current;
    const currentTelemetry = telemetryRef.current;
    const outcome = warmupAutomatonRef.current.tick({
      nowMs: Date.now(),
      isEcuLive: ecuConnectedRef.current,
      rpm: currentTelemetry.rpm,
      coolantTempC: currentTelemetry.coolantTempC,
      targetTempC: currentSettings.warmupTargetTempC,
      enabled: currentSettings.warmupNotifyEnabled,
    });
    if (outcome.shouldNotify && outcome.tempC !== null) {
      triggerWarmupBanner(outcome.tempC);
    }
  }, [triggerWarmupBanner]);

  const handleTestWarmup = useCallback(() => {
    triggerWarmupBanner(settingsRef.current.warmupTargetTempC, true);
  }, [triggerWarmupBanner]);

  useEffect(() => {
    const id = window.setInterval(evaluateWarmup, 1000);
    return () => window.clearInterval(id);
  }, [evaluateWarmup]);

  useEffect(() => {
    if (settings.warmupNotifyEnabled) return;
    if (warmupBannerTimerRef.current !== null) {
      window.clearTimeout(warmupBannerTimerRef.current);
      warmupBannerTimerRef.current = null;
    }
    warmupBannerTextRef.current = '';
    setWarmupBannerText('');
    pushFloatingPillNow({ warmupBannerText: '' });
  }, [settings.warmupNotifyEnabled, pushFloatingPillNow]);

  useEffect(() => {
    return () => {
      if (warmupBannerTimerRef.current !== null) {
        window.clearTimeout(warmupBannerTimerRef.current);
        warmupBannerTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const openTab = (rawTabId: string) => {
      const tabId = typeof rawTabId === 'string' ? rawTabId.trim() : '';
      if (!isValidNavTabId(tabId)) return;
      pillAlertControllerRef.current.acknowledge();
      if (telemetryRef.current !== committedTelemetryRef.current) {
        commitTelemetryToRoot(telemetryRef.current);
      }
      startTransition(() => {
        setActiveTab(tabId);
      });
      setEcuMenuOpen(false);
      setGpsMenuOpen(false);
    };
    window.__SANTA_FE_OPEN_TAB__ = openTab;
    if (typeof window.__SANTA_FE_PENDING_TAB__ === 'string') {
      const pending = window.__SANTA_FE_PENDING_TAB__;
      delete window.__SANTA_FE_PENDING_TAB__;
      openTab(pending);
    }
    return () => {
      if (window.__SANTA_FE_OPEN_TAB__ === openTab) {
        delete window.__SANTA_FE_OPEN_TAB__;
      }
    };
  }, [commitTelemetryToRoot]);

  // Native background pump wakes the polling cycle when WebView timers are throttled
  useEffect(() => {
    return installBackgroundTickBridge();
  }, []);

  // Native long-press on the pill cycles the content mode; keep React settings in sync
  useEffect(() => {
    const applyPillMode = (rawMode: string) => {
      const mode = typeof rawMode === 'string' ? rawMode.trim() : '';
      if (!isValidFloatingPillContentMode(mode)) return;
      setSettings((prev) =>
        prev.floatingPillContentMode === mode
          ? prev
          : { ...prev, floatingPillContentMode: mode },
      );
    };
    window.__SANTA_FE_PILL_MODE_CHANGED__ = applyPillMode;
    if (typeof window.__SANTA_FE_PENDING_PILL_MODE__ === 'string') {
      const pending = window.__SANTA_FE_PENDING_PILL_MODE__;
      delete window.__SANTA_FE_PENDING_PILL_MODE__;
      applyPillMode(pending);
    }
    return () => {
      if (window.__SANTA_FE_PILL_MODE_CHANGED__ === applyPillMode) {
        delete window.__SANTA_FE_PILL_MODE_CHANGED__;
      }
    };
  }, []);

  // Native GPS + camera DB status pushes from CameraRuntime
  useEffect(() => {
    const applyGpsState = (rawJson: string) => {
      const parsed = parseGpsStatusJson(rawJson);
      if (parsed) {
        setGpsState(parsed);
      }
    };
    window.__SANTA_FE_GPS_STATE__ = applyGpsState;
    if (typeof window.__SANTA_FE_PENDING_GPS_STATE__ === 'string') {
      const pending = window.__SANTA_FE_PENDING_GPS_STATE__;
      delete window.__SANTA_FE_PENDING_GPS_STATE__;
      applyGpsState(pending);
    } else {
      const initial = readInitialGpsStatus();
      if (initial.status !== 'unavailable') {
        setGpsState(initial);
      }
    }
    return () => {
      if (window.__SANTA_FE_GPS_STATE__ === applyGpsState) {
        delete window.__SANTA_FE_GPS_STATE__;
      }
    };
  }, []);

  // Native camera zone state + settings pushes from CameraRuntime
  useEffect(() => {
    const applyCameraState = (rawJson: string) => {
      const parsed = parseCameraStateJson(rawJson);
      if (parsed) {
        setCameraState(parsed);
      }
    };
    window.__SANTA_FE_CAMERA_STATE__ = applyCameraState;
    if (typeof window.__SANTA_FE_PENDING_CAMERA_STATE__ === 'string') {
      const pending = window.__SANTA_FE_PENDING_CAMERA_STATE__;
      delete window.__SANTA_FE_PENDING_CAMERA_STATE__;
      applyCameraState(pending);
    } else {
      const initial = readInitialCameraState();
      setCameraState(initial);
    }
    return () => {
      if (window.__SANTA_FE_CAMERA_STATE__ === applyCameraState) {
        delete window.__SANTA_FE_CAMERA_STATE__;
      }
    };
  }, []);

  const flushEngineHoursStorage = useCallback((stateToSave?: EngineHoursState) => {
    const target = stateToSave ?? engineHoursRef.current;
    const result = saveEngineHours(target);
    const trackerOk = saveTrackerState(trackerRef.current);
    saveEngineHoursBackup(target);
    if (result.ok && trackerOk) {
      dirtyEngineHoursRef.current = false;
      lastEngineHoursSaveAtRef.current = Date.now();
    }
    return result;
  }, []);

  const resetBridgeLive = useCallback(() => {
    bridgeLiveRef.current.rpm = null;
    bridgeLiveRef.current.speedKmh = null;
    bridgeLiveRef.current.coolantTempC = null;
  }, []);

  const resetFuelHistory = useCallback(() => {
    lastFuelSampleAtRef.current = 0;
    const prev = fuelHistoryRef.current;
    if (prev.stft.length > 0 || prev.ltft.length > 0) {
      fuelHistoryRef.current = { stft: [], ltft: [] };
    }
  }, []);

  // Tell the Android service whether the engine runs so it can hold/release its wakelock
  const reportEngineActive = useCallback((active: boolean) => {
    if (lastReportedEngineActiveRef.current === active) return;
    lastReportedEngineActiveRef.current = active;
    try {
      getNativeBridgeApi()?.setEngineActive?.(active);
    } catch (error) {
      lastReportedEngineActiveRef.current = null;
      console.warn('Не удалось сообщить состояние двигателя нативному слою', error);
    }
  }, []);

  const handleConnectionChange = useCallback(
    (nextState: EcuConnectionState) => {
      const nextLive = nextState.status === 'connected' && !nextState.isAccStandby;
      ecuConnectedRef.current = nextLive;
      setEcuConnection(nextState);
      if (nextState.status === 'disconnected' || nextState.status === 'error') {
        reportEngineActive(false);
        resetBridgeLive();
        resetFuelHistory();
        fuelAlertTrackerRef.current.reset();
        if (fuelAlertLevelRef.current !== null) {
          fuelAlertLevelRef.current = null;
          setFuelAlertLevel(null);
        }
        if (dirtyEngineHoursRef.current) {
          flushEngineHoursStorage();
        }
        const empty = createEmptyTelemetry(trackerRef.current);
        commitTelemetryToRoot(empty);
        pillAlertRef.current = null;
        pushFloatingPillNow({
          telemetry: empty,
          isEcuLive: false,
          pillAlert: null,
        });
        return;
      }
      const nextAlerts = computeSystemAlerts({
        isConnected: nextLive,
        telemetry: telemetryRef.current,
        engineHours: engineHoursRef.current,
        settings: settingsRef.current,
        fuelAlertLevel: fuelAlertLevelRef.current,
      });
      const nextPillAlert = selectPriorityPillAlert(nextAlerts, nextLive);
      pillAlertRef.current = nextPillAlert;
      pushFloatingPillNow({
        isEcuLive: nextLive,
        pillAlert: nextPillAlert,
      });
    },
    [
      commitTelemetryToRoot,
      flushEngineHoursStorage,
      pushFloatingPillNow,
      reportEngineActive,
      resetBridgeLive,
      resetFuelHistory,
    ],
  );

  const mergeIncomingTelemetry = useCallback((patch: Partial<TelemetryData>) => {
    const next = mergeTelemetryPatch(telemetryRef.current, patch);
    telemetryRef.current = next;
    liveTelemetryStoreRef.current.publish(next);
    evaluateWarmup();

    const nextAlerts = computeSystemAlerts({
      isConnected: ecuConnectedRef.current,
      telemetry: next,
      engineHours: engineHoursRef.current,
      settings: settingsRef.current,
      fuelAlertLevel: fuelAlertLevelRef.current,
    });
    const nextPillAlert = selectPriorityPillAlert(nextAlerts, ecuConnectedRef.current);
    pillAlertRef.current = nextPillAlert;
    pushFloatingPillNow({
      telemetry: next,
      pillAlert: nextPillAlert,
    });

    const nowMs = getMonoMs();
    if (
      lastFuelSampleAtRef.current === 0 ||
      nowMs - lastFuelSampleAtRef.current >= FUEL_HISTORY_SAMPLE_MS
    ) {
      lastFuelSampleAtRef.current = nowMs;
      const stftSample =
        typeof next.stftPct === 'number' && Number.isFinite(next.stftPct)
          ? next.stftPct
          : null;
      const ltftSample =
        typeof next.ltftPct === 'number' && Number.isFinite(next.ltftPct)
          ? next.ltftPct
          : null;
      if (stftSample !== null || ltftSample !== null) {
        const prevHistory = fuelHistoryRef.current;
        const nextStft =
          stftSample !== null
            ? [...prevHistory.stft, stftSample].slice(-FUEL_HISTORY_MAX_POINTS)
            : prevHistory.stft;
        const nextLtft =
          ltftSample !== null
            ? [...prevHistory.ltft, ltftSample].slice(-FUEL_HISTORY_MAX_POINTS)
            : prevHistory.ltft;
        fuelHistoryRef.current = { stft: nextStft, ltft: nextLtft };
      }
    }
    const decision = shouldCommitRootTelemetry({
      activeTab: activeTabRef.current,
      prevCommitted: committedTelemetryRef.current,
      nextTelemetry: next,
      isConnected: ecuConnectedRef.current,
      engineHours: engineHoursRef.current,
      settings: settingsRef.current,
      fuelAlertLevel: fuelAlertLevelRef.current,
      prevAlertsSig: prevAlertsRef.current.sig,
      nowMs,
      lastRootCommitAtMs: lastRootTelemetryCommitAtRef.current,
    });

    if (decision.commit) {
      committedTelemetryRef.current = next;
      lastRootTelemetryCommitAtRef.current = nowMs;
      setTelemetry(next);
    }
  }, [evaluateWarmup, pushFloatingPillNow]);

  const handleHoursTick = useCallback(
    (tick: EngineHoursTick) => {
      reportEngineActive(tick.rpm !== null && tick.rpm >= 300);
      const prev = trackerRef.current;
      const next = applyEngineHoursTick(prev, tick);
      trackerRef.current = next;
      const changed =
        next.committedSeconds !== prev.committedSeconds ||
        next.currentTripMaxRunS !== prev.currentTripMaxRunS ||
        next.currentTripBaseRunS !== prev.currentTripBaseRunS ||
        next.idleSeconds !== prev.idleSeconds ||
        next.coldSeconds !== prev.coldSeconds ||
        next.estimatedKm !== prev.estimatedKm;
      if (!changed) return;
      dirtyEngineHoursRef.current = true;

      const mirrored = mirrorTrackerToUiHours(engineHoursRef.current, next);
      pushFloatingPillNow({ engineHours: mirrored });

      const now = Date.now();
      if (
        didTripClose(prev, next) ||
        now - lastHoursUiMirrorAtRef.current >= HOURS_UI_MIRROR_INTERVAL_MS
      ) {
        lastHoursUiMirrorAtRef.current = now;
        engineHoursRef.current = mirrored;
        setEngineHours(mirrored);
        const patchedTelemetry = {
          ...telemetryRef.current,
          ...buildTripPatchFromTracker(next),
        };
        commitTelemetryToRoot(patchedTelemetry);
      }

      if (now - lastEngineHoursSaveAtRef.current >= HOURS_SAVE_THROTTLE_MS) {
        flushEngineHoursStorage(mirrored);
      }
    },
    [
      commitTelemetryToRoot,
      flushEngineHoursStorage,
      pushFloatingPillNow,
      reportEngineActive,
    ],
  );

  // Initialize real ELM327 / OBD-II client and native Android head-unit bridge hook
  useEffect(() => {
    const client = new EcuObdClient({
      onTelemetry: mergeIncomingTelemetry,
      onConnectionChange: handleConnectionChange,
      onHoursTick: handleHoursTick,
    });
    ecuClientRef.current = client;

    // Native Android WebView / head-unit JS bridge for real CAN/ELM327 services.
    // Partial patches must not inject EMPTY zeros (speed=0 / coolant=0) into hour counters.
    const bridgeLive = bridgeLiveRef.current;

    const pushFromBridge = (
      patch: Partial<TelemetryData>,
      adapterName?: string,
    ) => {
      client.markBridgeActive(adapterName);
      const patchRpm = readFiniteNumber(patch.rpm);
      const patchSpeed = readFiniteNumber(patch.speedKmh);
      const patchCoolant = readFiniteNumber(patch.coolantTempC);
      if (patchRpm !== null) bridgeLive.rpm = patchRpm;
      if (patchSpeed !== null) bridgeLive.speedKmh = patchSpeed;
      if (patchCoolant !== null) bridgeLive.coolantTempC = patchCoolant;
      mergeIncomingTelemetry(patch);
      if (bridgeLive.rpm === null) {
        return;
      }
      handleHoursTick({
        rpm: bridgeLive.rpm,
        speedKmh: bridgeLive.speedKmh,
        coolantTempC: bridgeLive.coolantTempC,
        runTimeSec: null,
        nowMonoMs: getMonoMs(),
        nowWallMs: Date.now(),
      });
    };

    window.__SANTA_FE_ECU__ = {
      pushTelemetry: (patch, adapterName) => {
        pushFromBridge(patch, adapterName);
      },
      disconnect: () => {
        void client.disconnect();
        resetBridgeLive();
        resetFuelHistory();
        commitTelemetryToRoot(createEmptyTelemetry(trackerRef.current));
      },
    };

    const onCustomEcuEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<Partial<TelemetryData>>).detail;
      if (detail && typeof detail === 'object') {
        pushFromBridge(detail);
      }
    };
    window.addEventListener('santafe-ecu-data', onCustomEcuEvent);

    const resumeNativeUsb = () => {
      pushFloatingPillNow({ force: true });
      const activeClient = ecuClientRef.current;
      const nativeApi = getNativeBridgeApi();
      if (!activeClient || !nativeApi) {
        return;
      }
      const status = activeClient.getConnectionState().status;
      if (status === 'connecting' || status === 'connected') {
        // Native background speed polling changes the ELM327 header behind our back.
        activeClient.resetHeaderCache();
        return;
      }
      const hasAdapter = typeof nativeApi.hasAdapter === 'function' && nativeApi.hasAdapter();
      if (!hasAdapter) {
        return;
      }
      void activeClient.connectSerial(38400).catch((error: unknown) => {
        console.warn('Автоподключение к USB-адаптеру не удалось', error);
      });
    };
    window.__SANTA_FE_NATIVE_RESUME__ = resumeNativeUsb;
    if (getNativeBridgeApi()) {
      resumeNativeUsb();
    }

    return () => {
      window.removeEventListener('santafe-ecu-data', onCustomEcuEvent);
      delete window.__SANTA_FE_NATIVE_RESUME__;
      delete window.__SANTA_FE_ECU__;
      void client.disconnect();
      ecuClientRef.current = null;
    };
  }, [
    commitTelemetryToRoot,
    mergeIncomingTelemetry,
    handleConnectionChange,
    handleHoursTick,
    pushFloatingPillNow,
    resetBridgeLive,
    resetFuelHistory,
  ]);

  // Watchdog: detect silent telemetry stream stalls (> 5s without frames while visible)
  useEffect(() => {
    if (ecuConnection.status !== 'connected') return;
    const STALE_TIMEOUT_MS = 5_000;
    const id = window.setInterval(() => {
      const client = ecuClientRef.current;
      const clientState = client?.getConnectionState();
      if (!client || !clientState || clientState.status !== 'connected') return;
      if (
        shouldTriggerStreamStaleWatchdog({
          nowMs: Date.now(),
          lastFrameAtMs: client.getLastFrameAt(),
          isAccStandby: client.isAccStandby(),
          visibilityState: document.visibilityState,
          visibleSinceMs: visibleSinceRef.current,
          staleTimeoutMs: STALE_TIMEOUT_MS,
        })
      ) {
        resetBridgeLive();
        client.markStreamStale(
          'Потерян поток данных от ЭБУ (> 5 с). Показания сброшены.',
        );
      }
    }, 1_000);
    return () => window.clearInterval(id);
  }, [ecuConnection.status, resetBridgeLive]);

  // Flush dirty engine hours before page hide, WebView backgrounding or Android pause/stop
  useEffect(() => {
    const flushOnHide = () => {
      if (!dirtyEngineHoursRef.current) return;
      flushEngineHoursStorage();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushOnHide();
      } else if (document.visibilityState === 'visible') {
        visibleSinceRef.current = Date.now();
      }
    };
    window.__SANTA_FE_FLUSH_HOURS__ = flushOnHide;
    window.addEventListener('beforeunload', flushOnHide);
    window.addEventListener('pagehide', flushOnHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', flushOnHide);
      window.removeEventListener('pagehide', flushOnHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      delete window.__SANTA_FE_FLUSH_HOURS__;
      flushOnHide();
    };
  }, [flushEngineHoursStorage]);

  // Restore any built-in font families that may have been shadowed in document.fonts
  useEffect(() => {
    if (typeof document !== 'undefined' && document.fonts) {
      purgeShadowedBuiltInFonts(document.fonts);
    }
  }, []);

  // Register custom uploaded fonts under isolated family names (never shadowing built-ins)
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts) return;
    let cancelled = false;
    const activeIds = new Set(customFonts.map((f) => f.id));

    for (const [id, face] of loadedFontFacesRef.current.entries()) {
      if (!activeIds.has(id as CustomTelemetryFont['id'])) {
        document.fonts.delete(face);
        loadedFontFacesRef.current.delete(id);
      }
    }

    customFonts.forEach((font) => {
      if (loadedFontFacesRef.current.has(font.id)) return;
      const face = new FontFace(font.familyName, `url(${font.dataUrl})`, {
        weight: '100 900',
        style: 'normal',
      });
      face
        .load()
        .then((loaded) => {
          if (cancelled) return;
          document.fonts.add(loaded);
          loadedFontFacesRef.current.set(font.id, loaded);
        })
        .catch((error: unknown) => {
          console.warn(`Не удалось загрузить шрифт ${font.id}`, error);
        });
    });

    return () => {
      cancelled = true;
    };
  }, [customFonts]);

  // Listen for OS / Android head-unit system theme changes (headlights / auto mode)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  const activeCustomFont = useMemo(
    () => resolveActiveCustomFont(settings.telemetryFont, customFonts),
    [settings.telemetryFont, customFonts],
  );

  const customFontWrapperStyle = useMemo<CSSProperties | undefined>(
    () =>
      activeCustomFont
        ? ({
            '--font-telemetry': buildCustomFontCssFamily(activeCustomFont.familyName),
            '--telemetry-weight': '700',
          } as CSSProperties)
        : undefined,
    [activeCustomFont],
  );

  // Sync document root theme, typography (built-in or isolated custom font) & contrast
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.setAttribute('data-theme', resolvedTheme);
    root.setAttribute('data-font', settings.telemetryFont);
    root.setAttribute('data-accent', settings.accentTheme);
    root.setAttribute('data-contrast', settings.contrastMode);

    if (activeCustomFont) {
      root.style.setProperty(
        '--font-telemetry',
        buildCustomFontCssFamily(activeCustomFont.familyName),
      );
      root.style.setProperty('--telemetry-weight', '700');
    } else {
      root.style.removeProperty('--font-telemetry');
      root.style.removeProperty('--telemetry-weight');
    }

    if (typeof window !== 'undefined') {
      const styles = window.getComputedStyle(root);
      const fallbackAccent = resolvedTheme === 'light' ? '#0369A1' : '#38BDF8';
      const fallbackOnSolid = resolvedTheme === 'light' ? '#FFFFFF' : '#071520';
      pillAccentColorsRef.current = {
        accentHex: cssColorToHex(styles.getPropertyValue('--accent'), fallbackAccent),
        accentOnSolidHex: cssColorToHex(
          styles.getPropertyValue('--accent-on-solid'),
          fallbackOnSolid,
        ),
      };
      pushFloatingPillNow();
    }
  }, [
    resolvedTheme,
    settings.telemetryFont,
    settings.accentTheme,
    settings.contrastMode,
    activeCustomFont,
    pushFloatingPillNow,
  ]);

  // Sync selected accent theme to Android native splash preferences
  useEffect(() => {
    try {
      getNativeBridgeApi()?.setAccentTheme?.(settings.accentTheme);
    } catch (error) {
      console.warn('Не удалось синхронизировать акцентный цвет с нативным слоем', error);
    }
  }, [settings.accentTheme]);

  // Sync floating pill state for settings, manual oil resets, and initial mount.
  // Live telemetry/hours updates also dispatch directly from their callbacks without waiting for React.
  useEffect(() => {
    pushFloatingPillNow();
  }, [
    settings.floatingPillEnabled,
    settings.floatingPillVisibility,
    settings.floatingPillHazards,
    settings.floatingPillContentMode,
    settings.floatingPillSizeMode,
    settings.floatingPillLongPressCycle,
    settings.floatingPillTheme,
    settings.floatingPillAlertEscalation,
    settings.accentTheme,
    settings.contrastMode,
    resolvedTheme,
    engineHours.currentHours,
    engineHours.limitHours,
    isEcuLive,
    pillCoolantC,
    pillAtfC,
    pillAlert,
    warmupBannerText,
    pushFloatingPillNow,
  ]);

  // Signal native Android splash overlay (and browser preview splash) once fonts & first 2 frames paint
  useEffect(() => {
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    const fontTimeout = new Promise<void>((resolve) => {
      window.setTimeout(resolve, 400);
    });
    const fontsReady =
      typeof document !== 'undefined' && document.fonts?.ready
        ? document.fonts.ready.then(() => undefined).catch(() => undefined)
        : Promise.resolve();
    void Promise.race([fontsReady, fontTimeout]).then(() => {
      if (cancelled) return;
      raf1 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        raf2 = window.requestAnimationFrame(() => {
          if (cancelled) return;
          setAppReady(true);
          try {
            getNativeBridgeApi()?.notifyAppReady?.();
          } catch (error) {
            console.warn('Не удалось уведомить нативный слой о готовности UI', error);
          }
        });
      });
    });
    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, []);

  const handleSplashRevealStart = useCallback(() => {
    setCeremonyReady(true);
  }, []);

  // Listen for native Android splash fade-out so the dual-dial sweep launches right on reveal
  useEffect(() => {
    window.__SANTA_FE_SPLASH_DISMISSED__ = () => {
      setCeremonyReady(true);
    };
    return () => {
      delete window.__SANTA_FE_SPLASH_DISMISSED__;
    };
  }, []);

  // Failsafe in native WebView mode in case splash was already bypassed on a warm resume
  useEffect(() => {
    if (!appReady || ceremonyReady || !getNativeBridgeApi()) return;
    const id = window.setTimeout(() => {
      setCeremonyReady(true);
    }, 1800);
    return () => window.clearTimeout(id);
  }, [appReady, ceremonyReady]);

  // Persist user preferences & custom fonts (engine hours use throttled + explicit flush)

  useEffect(() => {
    saveCustomFonts(customFonts);
  }, [customFonts]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveChromeHidden(chromeHidden);
    if (chromeHidden) {
      setEcuMenuOpen(false);
      setGpsMenuOpen(false);
    }
  }, [chromeHidden]);

  useEffect(() => {
    return () => {
      if (swipeHudTimerRef.current !== null) {
        window.clearTimeout(swipeHudTimerRef.current);
      }
    };
  }, []);

  // Update clock every 15s
  useEffect(() => {
    const id = window.setInterval(() => setClock(formatNow()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Warm lazy screen chunks once the dashboard has settled so tab switches avoid first-load stalls
  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadHomeScreen();
      void loadEngineScreen();
      void loadTransmissionScreen();
      void loadEngineHoursScreen();
      void loadBatteryScreen();
      void loadChartsScreen();
      void loadFuelScreen();
      void loadSettingsScreen();
    }, 1500);
    return () => window.clearTimeout(id);
  }, []);

  // Close TopBar popovers on Escape
  useEffect(() => {
    if (!ecuMenuOpen && !gpsMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEcuMenuOpen(false);
        setGpsMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ecuMenuOpen, gpsMenuOpen]);

  const handleConnectSerial = useCallback(async (baudRate: number) => {
    await ecuClientRef.current?.connectSerial(baudRate);
  }, []);

  const handleSelectTab = useCallback(
    (tab: NavTabId) => {
      if (telemetryRef.current !== committedTelemetryRef.current) {
        commitTelemetryToRoot(telemetryRef.current);
      }
      startTransition(() => {
        setActiveTab(tab);
      });
      setEcuMenuOpen(false);
      setGpsMenuOpen(false);
    },
    [commitTelemetryToRoot],
  );

  const showSwipeHud = useCallback(() => {
    setSwipeHudVisible(true);
    if (swipeHudTimerRef.current !== null) {
      window.clearTimeout(swipeHudTimerRef.current);
    }
    swipeHudTimerRef.current = window.setTimeout(() => {
      setSwipeHudVisible(false);
      swipeHudTimerRef.current = null;
    }, 1350);
  }, []);

  const handleMainPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (pointerGestureRef.current !== null) {
      // Multi-touch gesture — cancel single-pointer swipe/tap tracking
      pointerGestureRef.current = null;
      return;
    }
    pointerGestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      maxMovePx: 0,
      startTimeMs: getMonoMs(),
      startedOnInteractive: isInteractiveTapTarget(e.target),
      startedOnSwipeBlocker: isSwipeBlockedTarget(e.target, e.currentTarget),
    };
  }, []);

  const handleMainPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const gesture = pointerGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY);
    if (dist > gesture.maxMovePx) {
      gesture.maxMovePx = dist;
    }
  }, []);

  const handleMainPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const gesture = pointerGestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId) return;
      pointerGestureRef.current = null;

      const dx = e.clientX - gesture.startX;
      const dy = e.clientY - gesture.startY;
      const maxMovePx = Math.max(gesture.maxMovePx, Math.hypot(dx, dy));
      const durationMs = Math.max(0, getMonoMs() - gesture.startTimeMs);

      const outcome = classifyScreenGesture({
        dx,
        dy,
        maxMovePx,
        durationMs,
        startedOnInteractive: gesture.startedOnInteractive,
        startedOnSwipeBlocker: gesture.startedOnSwipeBlocker,
      });

      if (outcome === 'swipe-next' || outcome === 'swipe-prev') {
        suppressClickUntilRef.current = getMonoMs() + 140;
        const nextTab = getAdjacentNavTab(
          activeTabRef.current,
          outcome === 'swipe-next' ? 'next' : 'prev',
        );
        handleSelectTab(nextTab);
        showSwipeHud();
      } else if (outcome === 'toggle-chrome') {
        if (ecuMenuOpenRef.current || gpsMenuOpenRef.current) {
          setEcuMenuOpen(false);
          setGpsMenuOpen(false);
        } else {
          setChromeHidden((prev) => !prev);
        }
      }
    },
    [handleSelectTab, showSwipeHud],
  );

  const handleMainPointerCancel = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (pointerGestureRef.current?.pointerId === e.pointerId) {
      pointerGestureRef.current = null;
    }
  }, []);

  const handleMainClickCapture = useCallback((e: ReactMouseEvent<HTMLElement>) => {
    if (getMonoMs() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  const handleToggleEcuMenu = useCallback(() => {
    setGpsMenuOpen(false);
    setEcuMenuOpen((prev) => !prev);
  }, []);

  const handleCloseEcuMenu = useCallback(() => {
    setEcuMenuOpen(false);
  }, []);

  const handleToggleGpsMenu = useCallback(() => {
    setEcuMenuOpen(false);
    setGpsMenuOpen((prev) => !prev);
  }, []);

  const handleCloseGpsMenu = useCallback(() => {
    setGpsMenuOpen(false);
  }, []);

  const handleRequestLocationPermission = useCallback(() => {
    requestNativeLocationPermission();
  }, []);

  const handleOpenLocationSettings = useCallback(() => {
    openNativeLocationSettings();
  }, []);

  const handleRefreshCameraDb = useCallback(() => {
    refreshNativeCameraDb();
  }, []);

  const handleCameraEnabledChange = useCallback((enabled: boolean) => {
    const applied = requestNativeCameraEnabled(enabled);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.enabled === enabled ? prev : { ...prev, enabled },
      );
    }
  }, []);

  const handleCameraToleranceChange = useCallback((toleranceKmh: number) => {
    const applied = requestNativeCameraTolerance(toleranceKmh);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.toleranceKmh === toleranceKmh ? prev : { ...prev, toleranceKmh },
      );
    }
  }, []);

  const handleCameraPillOverspeedChange = useCallback((enabled: boolean) => {
    const applied = requestNativeCameraPillOverspeed(enabled);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.floatingPillOverspeed === enabled
          ? prev
          : { ...prev, floatingPillOverspeed: enabled },
      );
    }
  }, []);

  const handleCameraSoundEnabledChange = useCallback((enabled: boolean) => {
    const applied = requestNativeCameraSoundEnabled(enabled);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.cameraSoundEnabled === enabled
          ? prev
          : { ...prev, cameraSoundEnabled: enabled },
      );
    }
  }, []);

  const handleCameraHazardSoundEnabledChange = useCallback((enabled: boolean) => {
    const applied = requestNativeCameraHazardSoundEnabled(enabled);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.hazardSoundEnabled === enabled
          ? prev
          : { ...prev, hazardSoundEnabled: enabled },
      );
    }
  }, []);

  const handleCameraSoundVolumeChange = useCallback((volumePercent: number) => {
    const applied = requestNativeCameraSoundVolume(volumePercent);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.soundVolumePercent === volumePercent
          ? prev
          : { ...prev, soundVolumePercent: volumePercent },
      );
    }
  }, []);

  const handleCameraSoundDuckMusicChange = useCallback((enabled: boolean) => {
    const applied = requestNativeCameraSoundDuckMusic(enabled);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.soundDuckMusic === enabled
          ? prev
          : { ...prev, soundDuckMusic: enabled },
      );
    }
  }, []);

  const handleCameraSoundChannelChange = useCallback((channel: CameraSoundChannel) => {
    const applied = requestNativeCameraSoundChannel(channel);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.soundChannel === channel
          ? prev
          : { ...prev, soundChannel: channel },
      );
    }
  }, []);

  const handleCameraWarnWithoutOverspeedChange = useCallback((enabled: boolean) => {
    const applied = requestNativeCameraWarnWithoutOverspeed(enabled);
    if (applied || !isNativeCameraBridgeAvailable()) {
      setCameraState((prev) =>
        prev.warnWithoutOverspeed === enabled
          ? prev
          : { ...prev, warnWithoutOverspeed: enabled },
      );
    }
  }, []);

  const handleCameraSoundTest = useCallback(
    (scenario: CameraSoundTestScenario) => {
      if (requestNativePlayCameraSoundTest(scenario)) return;
      playCameraSoundPreview(scenario, cameraState.soundVolumePercent);
    },
    [cameraState.soundVolumePercent],
  );

  const handleDisconnectEcu = useCallback(async () => {
    resetBridgeLive();
    resetFuelHistory();
    await ecuClientRef.current?.disconnect();
    commitTelemetryToRoot(createEmptyTelemetry(trackerRef.current));
  }, [commitTelemetryToRoot, resetBridgeLive, resetFuelHistory]);

  const handleUpdateSettings = useCallback((patch: Partial<DashboardSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleAddCustomFont = useCallback(
    (font: CustomTelemetryFont, loadedFace: FontFace) => {
      if (typeof document !== 'undefined' && document.fonts) {
        document.fonts.add(loadedFace);
      }
      loadedFontFacesRef.current.set(font.id, loadedFace);
      setCustomFonts((prev) => [...prev, font]);
      setSettings((prev) => ({ ...prev, telemetryFont: font.id }));
    },
    [],
  );

  const handleRemoveCustomFont = useCallback((idToRemove: string) => {
    setCustomFonts((prev) => {
      const { nextFonts } = removeCustomFontFromList(
        prev,
        idToRemove,
        'helios',
      );
      return nextFonts;
    });
    setSettings((prev) =>
      prev.telemetryFont === idToRemove
        ? { ...prev, telemetryFont: 'helios' }
        : prev,
    );
  }, []);

  const handleChangeLimit = useCallback(
    (limitHours: number) => {
      if (!isValidOilLimitHours(limitHours)) return;
      trackerRef.current = { ...trackerRef.current, targetHours: limitHours };
      const next = { ...engineHoursRef.current, limitHours };
      engineHoursRef.current = next;
      setEngineHours(next);
      flushEngineHoursStorage(next);
    },
    [flushEngineHoursStorage],
  );

  const handleAdjustHours = useCallback(
    (delta: number) => {
      const summary = summarizeEngineHours(trackerRef.current);
      const nextTotalHours = Math.max(0, summary.totalHours + delta);
      const appliedDeltaSec = (nextTotalHours - summary.totalHours) * 3600;
      trackerRef.current = {
        ...trackerRef.current,
        manualAdjustmentSeconds:
          trackerRef.current.manualAdjustmentSeconds + appliedDeltaSec,
      };
      const next = mirrorTrackerToUiHours(engineHoursRef.current, trackerRef.current);
      engineHoursRef.current = next;
      setEngineHours(next);
      flushEngineHoursStorage(next);
    },
    [flushEngineHoursStorage],
  );

  const handleResetOilChange = useCallback(() => {
    const today = formatNow().dateLabel;
    const prevUi = engineHoursRef.current;
    const prevTracker = trackerRef.current;
    const summary = summarizeEngineHours(prevTracker);
    const record: OilChangeRecord = {
      id: `oil-${Date.now()}`,
      date: today,
      hoursAtChange: Math.round(summary.totalHours * 10) / 10,
      limitHours: prevUi.limitHours,
      estimatedKm: Math.round(prevTracker.estimatedKm),
      coldHours: Math.round((prevTracker.coldSeconds / 3600) * 100) / 100,
      idleSharePct: Math.round(summary.idlePct),
    };
    const nextTracker = resetOilChangeInterval(prevTracker, {
      nowWallMs: Date.now(),
      currentRunTimeSec: ecuClientRef.current?.getLatestRunTimeSec() ?? null,
      odoKm: null,
      oilNote: '',
    });
    trackerRef.current = nextTracker;
    const baseUi: EngineHoursState = {
      ...prevUi,
      intervalStartDate: today,
      journal: [record, ...prevUi.journal].slice(0, 50),
    };
    const nextUi = mirrorTrackerToUiHours(baseUi, nextTracker);
    engineHoursRef.current = nextUi;
    setEngineHours(nextUi);
    commitTelemetryToRoot({
      ...telemetryRef.current,
      ...buildTripPatchFromTracker(nextTracker),
    });
    flushEngineHoursStorage(nextUi);
  }, [commitTelemetryToRoot, flushEngineHoursStorage]);

  const handleImportEngineHours = useCallback(
    (imported: EngineHoursState) => {
      const nextTracker = {
        ...createTrackerFromUiHours(imported),
        history: trackerRef.current.history,
      };
      trackerRef.current = nextTracker;
      const nextUi = mirrorTrackerToUiHours(imported, nextTracker);
      engineHoursRef.current = nextUi;
      setEngineHours(nextUi);
      commitTelemetryToRoot({
        ...telemetryRef.current,
        ...buildTripPatchFromTracker(nextTracker),
      });
      flushEngineHoursStorage(nextUi);
    },
    [commitTelemetryToRoot, flushEngineHoursStorage],
  );

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isBezel = settings.frameMode === 'bezel';
  const isDesktopBezel = isBezel && viewport.width >= 768;
  const bezelScale = isDesktopBezel
    ? computeHeadUnitScale(viewport.width, viewport.height, 32, 32)
    : 1;

  return (
    <div
      data-theme={resolvedTheme}
      data-font={settings.telemetryFont}
      data-accent={settings.accentTheme}
      data-contrast={settings.contrastMode}
      style={customFontWrapperStyle}
      className={`min-h-screen w-full bg-[var(--bg-backdrop)] text-[var(--text-primary)] transition-colors duration-200 ${
        isDesktopBezel ? 'flex flex-col items-center justify-center p-4' : ''
      }`}
    >
      <div
        style={
          isDesktopBezel
            ? {
                width: Math.round(HEAD_UNIT_WIDTH * bezelScale),
                height: Math.round(HEAD_UNIT_HEIGHT * bezelScale),
              }
            : undefined
        }
        className={isDesktopBezel ? 'relative shrink-0' : 'w-full'}
      >
        <div
          data-testid="head-unit-screen"
          data-chrome={chromeHidden ? 'hidden' : 'visible'}
          style={
            isDesktopBezel
              ? {
                  width: HEAD_UNIT_WIDTH,
                  height: HEAD_UNIT_HEIGHT,
                  transform: bezelScale < 1 ? `scale(${bezelScale})` : undefined,
                  transformOrigin: 'top left',
                  boxShadow: 'var(--shadow-bezel)',
                }
              : undefined
          }
          className={`relative flex overflow-hidden bg-[var(--bg-shell)] transition-colors duration-200 ${
            isDesktopBezel
              ? 'rounded-2xl border border-[var(--border-subtle)]'
              : 'min-h-dvh w-full md:h-dvh'
          }`}
        >
          {/* Left Navigation Sidebar */}
          {!chromeHidden && (
            <Sidebar
              activeTab={activeTab}
              onSelect={handleSelectTab}
              iconStyle={settings.iconStyle}
              tabAlerts={tabAlerts}
            />
          )}

          {/* Right Main Viewport */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {!chromeHidden && (
              <TopBar
                settings={settings}
                timeLabel={clock.timeLabel}
                ecuStatus={ecuConnection.status}
                ecuMenuOpen={ecuMenuOpen}
                onToggleEcuMenu={handleToggleEcuMenu}
                gpsState={gpsState}
                gpsMenuOpen={gpsMenuOpen}
                onToggleGpsMenu={handleToggleGpsMenu}
                alerts={activeAlerts}
                onSelectAlertTab={handleSelectTab}
                warmupBannerText={warmupBannerText}
              />
            )}

            {!chromeHidden && (
              <GpsStatusPopover
                open={gpsMenuOpen}
                onClose={handleCloseGpsMenu}
                gpsState={gpsState}
                onRequestPermission={handleRequestLocationPermission}
                onOpenLocationSettings={handleOpenLocationSettings}
                onRefreshCameraDb={handleRefreshCameraDb}
              />
            )}

            {!chromeHidden && (
              <EcuConnectionPopover
                open={ecuMenuOpen}
                onClose={handleCloseEcuMenu}
                connection={ecuConnection}
                onConnectSerial={handleConnectSerial}
                onDisconnect={handleDisconnectEcu}
              />
            )}

            <ImmersiveHudOverlay
              chromeHidden={chromeHidden}
              activeTab={activeTab}
              swipeHudVisible={swipeHudVisible}
              alerts={activeAlerts}
              onSelectAlertTab={handleSelectTab}
            />

            <EcuLiveDataContext.Provider value={isEcuLive}>
              <EcuAccStandbyContext.Provider value={isAccStandby}>
              <main
                data-screen={activeTab === 'custom' ? 'dashboard' : undefined}
                onPointerDown={handleMainPointerDown}
                onPointerMove={handleMainPointerMove}
                onPointerUp={handleMainPointerUp}
                onPointerCancel={handleMainPointerCancel}
                onClickCapture={handleMainClickCapture}
                style={{ touchAction: 'pan-y' }}
                className={
                  activeTab === 'custom'
                    ? chromeHidden
                      ? 'min-h-0 flex-1 overflow-y-auto select-none md:overflow-hidden'
                      : 'min-h-0 flex-1 overflow-y-auto pb-16 select-none md:overflow-hidden md:pb-0'
                    : activeTab === 'charts' || activeTab === 'fuel'
                      ? chromeHidden
                        ? 'min-h-0 flex-1 overflow-hidden select-none'
                        : 'min-h-0 flex-1 overflow-hidden pb-16 select-none md:pb-0'
                      : chromeHidden
                        ? 'flex-1 overflow-y-auto p-4 select-none'
                        : 'flex-1 overflow-y-auto p-4 pb-20 select-none md:p-4 md:pb-4'
                }
              >
                <Suspense fallback={null}>
                  {activeTab === 'home' && (
                    <LazyHomeScreen
                      telemetry={telemetry}
                      settings={settings}
                      cameraLevel={cameraState.level}
                      cameraExcessKmh={cameraState.excessKmh}
                    />
                  )}

                  {activeTab === 'custom' && (
                    <MemoFullscreenDashboardHost
                      telemetry={telemetry}
                      liveTelemetryStore={liveTelemetryStoreRef.current}
                      engineHours={engineHours}
                      settings={settings}
                      resolvedTheme={resolvedTheme}
                      ceremonyReady={ceremonyReady}
                      cameraLevel={cameraState.level}
                      cameraExcessKmh={cameraState.excessKmh}
                    />
                  )}

                  {activeTab === 'engine' && (
                    <LazyEngineScreen telemetry={telemetry} settings={settings} />
                  )}

                  {activeTab === 'transmission' && (
                    <LazyTransmissionScreen telemetry={telemetry} settings={settings} />
                  )}

                  {activeTab === 'hours' && (
                    <LazyEngineHoursScreen
                      telemetry={telemetry}
                      engineHours={engineHours}
                      settings={settings}
                      onAdjustHours={handleAdjustHours}
                      onResetOilChange={handleResetOilChange}
                      onImportState={handleImportEngineHours}
                    />
                  )}

                  {activeTab === 'battery' && (
                    <LazyBatteryScreen
                      telemetry={telemetry}
                      settings={settings}
                      resolvedTheme={resolvedTheme}
                    />
                  )}

                  {activeTab === 'charts' && (
                    <LazyChartsScreen
                      controller={tripRecorder}
                      settings={settings}
                      resolvedTheme={resolvedTheme}
                    />
                  )}

                  {activeTab === 'fuel' && (
                    <LazyFuelScreen
                      telemetry={telemetry}
                      settings={settings}
                      resolvedTheme={resolvedTheme}
                      stftHistory={fuelHistoryRef.current.stft}
                      ltftHistory={fuelHistoryRef.current.ltft}
                    />
                  )}

                  {activeTab === 'settings' && (
                    <LazySettingsScreen
                      settings={settings}
                      resolvedTheme={resolvedTheme}
                      onUpdateSettings={handleUpdateSettings}
                      customFonts={customFonts}
                      onAddCustomFont={handleAddCustomFont}
                      onRemoveCustomFont={handleRemoveCustomFont}
                      oilLimitHours={engineHours.limitHours}
                      currentHours={engineHours.currentHours}
                      isEcuLive={isEcuLive}
                      coolantTempC={pillCoolantC}
                      atfTempC={pillAtfC}
                      onSaveOilLimit={handleChangeLimit}
                      onTestWarmup={handleTestWarmup}
                      cameraState={cameraState}
                      cameraDb={gpsState.cameraDb}
                      onCameraEnabledChange={handleCameraEnabledChange}
                      onCameraToleranceChange={handleCameraToleranceChange}
                      onCameraPillOverspeedChange={handleCameraPillOverspeedChange}
                      onCameraSoundEnabledChange={handleCameraSoundEnabledChange}
                      onCameraHazardSoundEnabledChange={
                        handleCameraHazardSoundEnabledChange
                      }
                      onCameraSoundVolumeChange={handleCameraSoundVolumeChange}
                      onCameraSoundDuckMusicChange={handleCameraSoundDuckMusicChange}
                      onCameraSoundChannelChange={handleCameraSoundChannelChange}
                      onCameraWarnWithoutOverspeedChange={
                        handleCameraWarnWithoutOverspeedChange
                      }
                      onCameraSoundTest={handleCameraSoundTest}
                      onCameraRefreshDb={handleRefreshCameraDb}
                    />
                  )}
                </Suspense>
              </main>
              </EcuAccStandbyContext.Provider>
            </EcuLiveDataContext.Provider>
          </div>
        </div>
      </div>
      <StartupSplashOverlay
        accentTheme={settings.accentTheme}
        appReady={appReady}
        onRevealStart={handleSplashRevealStart}
      />
    </div>
  );
}
