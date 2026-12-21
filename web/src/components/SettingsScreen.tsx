import { useEffect, useRef, useState } from 'react';
import type {
  ChangeEvent,
  ComponentType,
  CSSProperties,
  KeyboardEvent,
} from 'react';
import {
  Camera as CameraIcon,
  Check,
  Droplet,
  Info,
  Minus,
  Monitor,
  Moon,
  Palette,
  PictureInPicture2,
  Plus,
  RotateCcw,
  Snowflake,
  Sun,
  Type,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ContrastMode,
  CustomTelemetryFont,
  DashboardSettings,
  FrameMode,
  ScalePreset,
  ThemeMode,
} from '../types/dashboard';
import {
  buildCustomFontCssFamily,
  createCustomFontRecord,
} from '../utils/customFonts';
import { saveCustomFonts } from '../utils/storage';
import {
  ACCENT_THEME_OPTIONS,
  DEFAULT_SETTINGS,
  ICON_STYLE_OPTIONS,
  OIL_LIMIT_MAX_HOURS,
  OIL_LIMIT_MIN_HOURS,
  TELEMETRY_FONT_OPTIONS,
  isValidOilLimitHours,
} from '../utils/telemetry';
import { AutomotiveNavIcon } from './ui/NavIcons';
import { SupportModal } from './settings/SupportModal';
import { FloatingPillTab } from './settings/FloatingPillTab';
import { CameraTab } from './settings/CameraTab';
import type { CameraDbUiState } from '../utils/gpsBridge';
import type {
  CameraSoundChannel,
  CameraSoundTestScenario,
  CameraUiState,
} from '../utils/cameraBridge';
import { WARMUP_TARGET_OPTIONS } from '../utils/warmupAlert';
import './settings/settingsM3.css';

interface SettingsScreenProps {
  settings: DashboardSettings;
  resolvedTheme: 'dark' | 'light';
  onUpdateSettings: (patch: Partial<DashboardSettings>) => void;
  customFonts: CustomTelemetryFont[];
  onAddCustomFont: (font: CustomTelemetryFont, loadedFace: FontFace) => void;
  onRemoveCustomFont: (fontId: string) => void;
  oilLimitHours: number;
  onSaveOilLimit: (limitHours: number) => void;
  currentHours: number;
  isEcuLive: boolean;
  coolantTempC: number | null;
  atfTempC: number | null;
  onTestWarmup?: () => void;
  cameraState: CameraUiState;
  cameraDb: CameraDbUiState;
  onCameraEnabledChange: (enabled: boolean) => void;
  onCameraToleranceChange: (toleranceKmh: number) => void;
  onCameraPillOverspeedChange: (enabled: boolean) => void;
  onCameraSoundEnabledChange: (enabled: boolean) => void;
  onCameraHazardSoundEnabledChange: (enabled: boolean) => void;
  onCameraSoundVolumeChange: (volumePercent: number) => void;
  onCameraSoundDuckMusicChange: (enabled: boolean) => void;
  onCameraSoundChannelChange: (channel: CameraSoundChannel) => void;
  onCameraWarnWithoutOverspeedChange: (enabled: boolean) => void;
  onCameraSoundTest: (scenario: CameraSoundTestScenario) => void;
  onCameraRefreshDb: () => void;
}

type SettingsTab = 'appearance' | 'typography' | 'thresholds' | 'pill' | 'cameras';

const TAB_ORDER: SettingsTab[] = [
  'appearance',
  'typography',
  'thresholds',
  'pill',
  'cameras',
];

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  title: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { id: 'dark', label: 'Ночь', title: 'Тёмная тема · Ночной кокпит', icon: Moon },
  { id: 'light', label: 'День', title: 'Светлая тема · Дневной антиблик', icon: Sun },
  { id: 'auto', label: 'Авто', title: 'Авто по системной теме ГУ', icon: Monitor },
];

const SCALE_OPTIONS: Array<{ id: ScalePreset; label: string }> = [
  { id: 'compact', label: 'Компактный' },
  { id: 'standard', label: 'Стандарт' },
  { id: 'large', label: 'Крупный' },
];

const FRAME_OPTIONS: Array<{ id: FrameMode; label: string }> = [
  { id: 'bezel', label: 'Рамка' },
  { id: 'fullscreen', label: 'Весь экран' },
];

const CONTRAST_OPTIONS: Array<{ id: ContrastMode; label: string }> = [
  { id: 'standard', label: 'Базовый' },
  { id: 'high', label: 'Чёткие' },
];

const OIL_PRESETS = [200, 250, 300];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function rangeFillStyle(value: number, min: number, max: number): CSSProperties {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { '--sm3-fill': `${pct}%` } as CSSProperties;
}

export function SettingsScreen({
  settings,
  resolvedTheme,
  onUpdateSettings,
  customFonts,
  onAddCustomFont,
  onRemoveCustomFont,
  oilLimitHours,
  onSaveOilLimit,
  currentHours,
  isEcuLive,
  coolantTempC,
  atfTempC,
  onTestWarmup,
  cameraState,
  cameraDb,
  onCameraEnabledChange,
  onCameraToleranceChange,
  onCameraPillOverspeedChange,
  onCameraSoundEnabledChange,
  onCameraHazardSoundEnabledChange,
  onCameraSoundVolumeChange,
  onCameraSoundDuckMusicChange,
  onCameraSoundChannelChange,
  onCameraWarnWithoutOverspeedChange,
  onCameraSoundTest,
  onCameraRefreshDb,
}: SettingsScreenProps) {
  const fontFileInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
  const [fontUploadError, setFontUploadError] = useState<string | null>(null);
  const [confirmingSettingsReset, setConfirmingSettingsReset] = useState(false);
  const [confirmingFontDeleteId, setConfirmingFontDeleteId] = useState<string | null>(
    null,
  );
  const [draftOilLimit, setDraftOilLimit] = useState(oilLimitHours);
  const [justSaved, setJustSaved] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const justSavedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDraftOilLimit(oilLimitHours);
  }, [oilLimitHours]);

  useEffect(
    () => () => {
      if (justSavedTimerRef.current !== null) {
        window.clearTimeout(justSavedTimerRef.current);
        justSavedTimerRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    if (!confirmingSettingsReset) return;
    const timer = window.setTimeout(() => setConfirmingSettingsReset(false), 5_000);
    return () => window.clearTimeout(timer);
  }, [confirmingSettingsReset]);

  useEffect(() => {
    if (!confirmingFontDeleteId) return;
    const timer = window.setTimeout(() => setConfirmingFontDeleteId(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [confirmingFontDeleteId]);

  const handleTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const currentIndex = TAB_ORDER.indexOf(activeTab);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % TAB_ORDER.length;
    if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    }
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = TAB_ORDER.length - 1;
    const nextTab = TAB_ORDER[nextIndex];
    setActiveTab(nextTab);
    document.getElementById(`sm3-tab-${nextTab}`)?.focus();
  };

  const handleLoadLocalFont = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFontUploadError(null);
    try {
      const [buffer, dataUrl] = await Promise.all([
        file.arrayBuffer(),
        readFileAsDataUrl(file),
      ]);
      const record = createCustomFontRecord(file.name, dataUrl);
      const face = new FontFace(record.familyName, buffer, {
        weight: '100 900',
        style: 'normal',
      });
      const loaded = await face.load();
      const writeResult = saveCustomFonts([...customFonts, record]);
      if (!writeResult.ok) {
        setFontUploadError(
          writeResult.quotaExceeded
            ? 'Недостаточно места в памяти браузера для сохранения шрифта — удалите лишние шрифты или выберите файл поменьше.'
            : 'Не удалось сохранить шрифт в локальную память браузера.',
        );
        return;
      }
      onAddCustomFont(record, loaded);
    } catch {
      setFontUploadError(
        'Не удалось загрузить файл шрифта. Используйте .ttf, .otf или .woff2.',
      );
    } finally {
      e.target.value = '';
    }
  };

  const stepCoolant = (delta: number) => {
    const next = Math.min(110, Math.max(95, settings.coolantWarnC + delta));
    onUpdateSettings({ coolantWarnC: next });
  };

  const stepAtf = (delta: number) => {
    const next = Math.min(110, Math.max(85, settings.atfWarnC + delta));
    onUpdateSettings({ atfWarnC: next });
  };

  const stepLowVoltage = (delta: number) => {
    const next = Number(
      Math.min(12.6, Math.max(11.5, settings.lowVoltageWarnV + delta)).toFixed(1),
    );
    onUpdateSettings({ lowVoltageWarnV: next });
  };

  const setDraftOilLimitClamped = (value: number) => {
    const clamped = Math.max(
      OIL_LIMIT_MIN_HOURS,
      Math.min(OIL_LIMIT_MAX_HOURS, Math.round(value)),
    );
    if (!isValidOilLimitHours(clamped)) return;
    if (clamped !== oilLimitHours) {
      if (justSavedTimerRef.current !== null) {
        window.clearTimeout(justSavedTimerRef.current);
        justSavedTimerRef.current = null;
      }
      setJustSaved(false);
    }
    setDraftOilLimit(clamped);
  };

  const isOilDirty = draftOilLimit !== oilLimitHours;

  const handleApplyOilLimit = () => {
    if (!isOilDirty) return;
    onSaveOilLimit(draftOilLimit);
    setJustSaved(true);
    if (justSavedTimerRef.current !== null) {
      window.clearTimeout(justSavedTimerRef.current);
    }
    justSavedTimerRef.current = window.setTimeout(() => {
      setJustSaved(false);
      justSavedTimerRef.current = null;
    }, 1_800);
  };

  const activeScaleLabel =
    SCALE_OPTIONS.find((o) => o.id === settings.scalePreset)?.label ?? 'Стандарт';

  return (
    <div className="sm3-root" data-testid="settings-screen">
      {/* Top pill tabs + tonal Reset */}
      <div className="sm3-topbar">
        <div
          className="sm3-tabs"
          role="tablist"
          aria-label="Разделы настроек"
          onKeyDown={handleTabListKeyDown}
        >
          <button
            type="button"
            role="tab"
            id="sm3-tab-appearance"
            data-testid="settings-tab-appearance"
            aria-selected={activeTab === 'appearance'}
            aria-controls="sm3-panel-appearance"
            tabIndex={activeTab === 'appearance' ? 0 : -1}
            className="sm3-tab"
            onClick={() => setActiveTab('appearance')}
          >
            <Palette aria-hidden="true" />
            <span>Оформление</span>
          </button>
          <button
            type="button"
            role="tab"
            id="sm3-tab-typography"
            data-testid="settings-tab-typography"
            aria-selected={activeTab === 'typography'}
            aria-controls="sm3-panel-typography"
            tabIndex={activeTab === 'typography' ? 0 : -1}
            className="sm3-tab"
            onClick={() => setActiveTab('typography')}
          >
            <Type aria-hidden="true" />
            <span>Шрифты и масштаб</span>
          </button>
          <button
            type="button"
            role="tab"
            id="sm3-tab-thresholds"
            data-testid="settings-tab-thresholds"
            aria-selected={activeTab === 'thresholds'}
            aria-controls="sm3-panel-thresholds"
            tabIndex={activeTab === 'thresholds' ? 0 : -1}
            className="sm3-tab"
            onClick={() => setActiveTab('thresholds')}
          >
            <Wrench aria-hidden="true" />
            <span>Пороги и ТО</span>
          </button>
          <button
            type="button"
            role="tab"
            id="sm3-tab-pill"
            data-testid="settings-tab-pill"
            aria-selected={activeTab === 'pill'}
            aria-controls="sm3-panel-pill"
            tabIndex={activeTab === 'pill' ? 0 : -1}
            className="sm3-tab"
            onClick={() => setActiveTab('pill')}
          >
            <PictureInPicture2 aria-hidden="true" />
            <span>Плавающая панель</span>
          </button>
          <button
            type="button"
            role="tab"
            id="sm3-tab-cameras"
            data-testid="settings-tab-cameras"
            aria-selected={activeTab === 'cameras'}
            aria-controls="sm3-panel-cameras"
            tabIndex={activeTab === 'cameras' ? 0 : -1}
            className="sm3-tab"
            onClick={() => setActiveTab('cameras')}
          >
            <CameraIcon aria-hidden="true" />
            <span>Камеры</span>
          </button>
        </div>

        <div className="sm3-topbar-actions">
          <button
            type="button"
            data-testid="settings-support"
            onClick={() => setSupportOpen(true)}
            className="sm3-support-btn"
          >
            <Info aria-hidden="true" />
            <span>О приложении</span>
          </button>

          {confirmingSettingsReset ? (
            <div
              role="group"
              aria-label="Подтверждение сброса настроек"
              className="sm3-reset-group"
            >
              <button
                type="button"
                data-testid="settings-reset-confirm"
                onClick={() => {
                  setConfirmingSettingsReset(false);
                  onUpdateSettings(DEFAULT_SETTINGS);
                }}
                className="sm3-tonal-btn sm3-tonal-btn--danger"
              >
                <Check aria-hidden="true" />
                <span>Подтвердить сброс</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmingSettingsReset(false)}
                className="sm3-tonal-btn"
              >
                <X aria-hidden="true" />
                <span>Отмена</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="settings-reset"
              onClick={() => setConfirmingSettingsReset(true)}
              className="sm3-tonal-btn"
            >
              <RotateCcw aria-hidden="true" />
              <span>Сбросить</span>
            </button>
          )}
        </div>
      </div>

      <div className="sm3-panels">
        {activeTab === 'appearance' && (
          <div
            className="sm3-panel sm3-panel--appearance"
            id="sm3-panel-appearance"
            role="tabpanel"
            aria-labelledby="sm3-tab-appearance"
          >
            {/* Theme, accent palette & sidebar icon style */}
            <section className="sm3-card">
              <header className="sm3-card-header">
                <h2 className="sm3-card-title">
                  <Palette aria-hidden="true" />
                  <span>Тема и палитра салона</span>
                </h2>
              </header>
              <div className="sm3-card-body sm3-card-body--between">
                <div className="sm3-field">
                  <p className="sm3-field-label" id="sm3-theme-label">
                    Цветовая схема
                  </p>
                  <div
                    className="sm3-seg"
                    role="group"
                    aria-labelledby="sm3-theme-label"
                  >
                    {THEME_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const isActive = settings.themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.title}
                          onClick={() => onUpdateSettings({ themeMode: opt.id })}
                          aria-pressed={isActive}
                          className="sm3-seg-btn"
                        >
                          <Icon aria-hidden="true" />
                          <span className="sm3-seg-label">{opt.label}</span>
                          {isActive && (
                            <Check className="sm3-check" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="sm3-field">
                  <p className="sm3-field-label" id="sm3-accent-label">
                    Акцентный цвет интерфейса
                  </p>
                  <div
                    className="sm3-accent-grid"
                    role="group"
                    aria-labelledby="sm3-accent-label"
                  >
                    {ACCENT_THEME_OPTIONS.map((opt) => {
                      const isActive = settings.accentTheme === opt.id;
                      const swatch =
                        resolvedTheme === 'light' ? opt.swatchLight : opt.swatchDark;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`accent-${opt.id}`}
                          onClick={() => onUpdateSettings({ accentTheme: opt.id })}
                          aria-pressed={isActive}
                          className="sm3-accent-chip"
                        >
                          <span
                            className="sm3-accent-dot"
                            style={{ backgroundColor: swatch }}
                            aria-hidden="true"
                          />
                          <span className="sm3-accent-label">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="sm3-field">
                  <p className="sm3-field-label" id="sm3-icon-label">
                    Стиль иконок бокового меню
                  </p>
                  <div
                    className="sm3-seg"
                    role="group"
                    aria-labelledby="sm3-icon-label"
                  >
                    {ICON_STYLE_OPTIONS.map((opt) => {
                      const isActive = settings.iconStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.label}
                          onClick={() => onUpdateSettings({ iconStyle: opt.id })}
                          aria-pressed={isActive}
                          className="sm3-seg-btn"
                        >
                          {opt.id === 'cockpit-badge' ? (
                            <span
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                              style={
                                isActive
                                  ? {
                                      backgroundColor: 'var(--accent)',
                                      color: 'var(--accent-on-solid)',
                                    }
                                  : {
                                      backgroundColor: 'var(--sm3-card)',
                                      border: '1px solid var(--sm3-outline-strong)',
                                    }
                              }
                            >
                              <AutomotiveNavIcon
                                tab="engine"
                                styleVariant={opt.id}
                                isActive={isActive}
                                className="h-3.5 w-3.5"
                              />
                            </span>
                          ) : (
                            <AutomotiveNavIcon
                              tab="engine"
                              styleVariant={opt.id}
                              isActive={isActive}
                              className="h-4 w-4 shrink-0"
                            />
                          )}
                          <span className="sm3-seg-label">{opt.shortLabel}</span>
                          {isActive && (
                            <Check className="sm3-check" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Screen format, contrast & switches */}
            <section className="sm3-card">
              <header className="sm3-card-header">
                <h2 className="sm3-card-title">
                  <Monitor aria-hidden="true" />
                  <span>Экран и отображение</span>
                </h2>
              </header>
              <div className="sm3-card-body sm3-card-body--between">
                <div className="sm3-pair">
                  <div className="sm3-field">
                    <p className="sm3-field-label" id="sm3-frame-label">
                      Формат ГУ
                    </p>
                    <div
                      className="sm3-seg"
                      role="group"
                      aria-labelledby="sm3-frame-label"
                    >
                      {FRAME_OPTIONS.map((opt) => {
                        const isActive = settings.frameMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onUpdateSettings({ frameMode: opt.id })}
                            aria-pressed={isActive}
                            className="sm3-seg-btn"
                          >
                            <span className="sm3-seg-label">{opt.label}</span>
                            {isActive && (
                              <Check className="sm3-check" aria-hidden="true" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="sm3-field">
                    <p className="sm3-field-label" id="sm3-contrast-label">
                      Контраст граней
                    </p>
                    <div
                      className="sm3-seg"
                      role="group"
                      aria-labelledby="sm3-contrast-label"
                    >
                      {CONTRAST_OPTIONS.map((opt) => {
                        const isActive = settings.contrastMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({ contrastMode: opt.id })
                            }
                            aria-pressed={isActive}
                            className="sm3-seg-btn"
                          >
                            <span className="sm3-seg-label">{opt.label}</span>
                            {isActive && (
                              <Check className="sm3-check" aria-hidden="true" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="sm3-switch-list">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.rpmGlow}
                    onClick={() => onUpdateSettings({ rpmGlow: !settings.rpmGlow })}
                    className="sm3-switch-row"
                  >
                    <span className="sm3-switch-copy">
                      <span className="sm3-switch-title">
                        Свечение шкал и ореолы
                      </span>
                      <span className="sm3-switch-sub">
                        LED-подсветка активных делений
                      </span>
                    </span>
                    <span className="sm3-switch" aria-hidden="true">
                      <span className="sm3-switch-thumb">
                        <Check />
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.showPidCodes}
                    onClick={() =>
                      onUpdateSettings({ showPidCodes: !settings.showPidCodes })
                    }
                    className="sm3-switch-row"
                  >
                    <span className="sm3-switch-copy">
                      <span className="sm3-switch-title">
                        PID-коды в заголовках
                      </span>
                      <span className="sm3-switch-sub">
                        0105, 2101[36], 0142
                      </span>
                    </span>
                    <span className="sm3-switch" aria-hidden="true">
                      <span className="sm3-switch-thumb">
                        <Check />
                      </span>
                    </span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'typography' && (
          <div
            className="sm3-panel sm3-panel--typography"
            id="sm3-panel-typography"
            role="tabpanel"
            aria-labelledby="sm3-tab-typography"
          >
            {/* Font library & scale */}
            <section className="sm3-card">
              <header className="sm3-card-header">
                <h2 className="sm3-card-title">
                  <Type aria-hidden="true" />
                  <span>Шрифт цифр приборки</span>
                </h2>
                <button
                  type="button"
                  data-testid="font-add-button"
                  onClick={() => fontFileInputRef.current?.click()}
                  title="Добавить свой файл шрифта (.ttf/.otf/.woff2) в список, не затирая встроенные"
                  className="sm3-add-font-btn"
                >
                  <Plus aria-hidden="true" />
                  <span>Добавить шрифт</span>
                </button>
                <input
                  ref={fontFileInputRef}
                  type="file"
                  data-testid="font-file-input"
                  accept=".ttf,.otf,.woff,.woff2"
                  onChange={handleLoadLocalFont}
                  className="hidden"
                  aria-label="Добавить свой файл шрифта"
                />
              </header>

              <div className="sm3-card-body">
                {fontUploadError && (
                  <p className="sm3-upload-error" role="alert">
                    {fontUploadError}
                  </p>
                )}

                <div className="sm3-font-scroll">
                  <div
                    className="sm3-font-grid"
                    role="group"
                    aria-label="Выбор шрифта цифр"
                  >
                    {TELEMETRY_FONT_OPTIONS.map((opt) => {
                      const isActive = settings.telemetryFont === opt.id;
                      return (
                        <div
                          key={opt.id}
                          className="sm3-font-card"
                          data-active={isActive}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({ telemetryFont: opt.id })
                            }
                            aria-pressed={isActive}
                            className="sm3-font-pick"
                          >
                            <span
                              className="sm3-font-sample"
                              style={{
                                fontFamily: opt.cssFamily,
                                fontWeight: opt.weight,
                              }}
                            >
                              110
                            </span>
                            <span className="sm3-font-name">{opt.shortName}</span>
                            <span className="sm3-font-meta">{opt.character}</span>
                          </button>
                        </div>
                      );
                    })}

                    {customFonts.map((font) => {
                      const isActive = settings.telemetryFont === font.id;
                      const isConfirmingDelete = confirmingFontDeleteId === font.id;
                      return (
                        <div
                          key={font.id}
                          className={`sm3-font-card sm3-font-card--custom${
                            isConfirmingDelete ? ' sm3-font-card--confirm' : ''
                          }`}
                          data-active={!isConfirmingDelete && isActive}
                        >
                          {isConfirmingDelete ? (
                            <div
                              role="group"
                              aria-label={`Подтвердить удаление шрифта ${font.name}`}
                              className="sm3-font-confirm"
                            >
                              <span className="sm3-font-confirm-title">
                                Удалить?
                              </span>
                              <div className="sm3-font-confirm-actions">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmingFontDeleteId(null);
                                    onRemoveCustomFont(font.id);
                                  }}
                                  aria-label={`Подтвердить удаление шрифта ${font.name}`}
                                  className="sm3-font-confirm-btn sm3-font-confirm-btn--yes"
                                >
                                  Да
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmingFontDeleteId(null)}
                                  aria-label={`Отменить удаление шрифта ${font.name}`}
                                  className="sm3-font-confirm-btn"
                                >
                                  Нет
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({ telemetryFont: font.id })
                                }
                                aria-pressed={isActive}
                                className="sm3-font-pick"
                              >
                                <span
                                  className="sm3-font-sample"
                                  style={{
                                    fontFamily: buildCustomFontCssFamily(
                                      font.familyName,
                                    ),
                                    fontWeight: 700,
                                  }}
                                >
                                  110
                                </span>
                                <span className="sm3-font-name">{font.name}</span>
                                <span className="sm3-font-meta">
                                  Свой шрифт
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmingFontDeleteId(font.id)}
                                aria-label={`Удалить шрифт ${font.name}`}
                                title={`Удалить шрифт ${font.name}`}
                                className="sm3-font-del"
                              >
                                <X aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="sm3-field shrink-0">
                  <p className="sm3-field-label" id="sm3-scale-label">
                    Масштаб цифр телеметрии
                  </p>
                  <div
                    className="sm3-seg"
                    role="group"
                    aria-labelledby="sm3-scale-label"
                  >
                    {SCALE_OPTIONS.map((opt) => {
                      const isActive = settings.scalePreset === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ scalePreset: opt.id })
                          }
                          aria-pressed={isActive}
                          className="sm3-seg-btn"
                        >
                          <span className="sm3-seg-label">{opt.label}</span>
                          {isActive && (
                            <Check className="sm3-check" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Live font preview */}
            <section className="sm3-card">
              <header className="sm3-card-header">
                <h2 className="sm3-card-title">
                  <Type aria-hidden="true" />
                  <span>Живое превью шрифта</span>
                </h2>
                <span className="sm3-preview-badge">
                  {resolvedTheme === 'dark' ? 'Ночь' : 'День'} ·{' '}
                  {activeScaleLabel}
                </span>
              </header>
              <div className="sm3-card-body">
                <div
                  className={`sm3-preview-stage${settings.rpmGlow ? ' sm3-glow' : ''}`}
                  data-scale={settings.scalePreset}
                  data-testid="font-live-preview"
                  aria-label="Живое превью выбранного шрифта и масштаба"
                >
                  <div className="sm3-preview-grid">
                    <div className="sm3-preview-cell sm3-preview-cell--speed">
                      <div className="sm3-preview-readout">
                        <span className="sm3-preview-value sm3-preview-value--speed">
                          118
                        </span>
                        <span className="sm3-preview-unit">км/ч</span>
                      </div>
                      <div className="sm3-preview-label">Скорость</div>
                    </div>
                    <div className="sm3-preview-cell">
                      <div className="sm3-preview-readout">
                        <span className="sm3-preview-value sm3-preview-value--cell">
                          92
                        </span>
                        <span className="sm3-preview-unit">°</span>
                      </div>
                      <div className="sm3-preview-label">ОЖ</div>
                    </div>
                    <div className="sm3-preview-cell sm3-preview-cell--accent">
                      <div className="sm3-preview-readout">
                        <span className="sm3-preview-value sm3-preview-value--cell">
                          14.25
                        </span>
                        <span className="sm3-preview-unit">В</span>
                      </div>
                      <div className="sm3-preview-label">ЭБУ · Вольт</div>
                    </div>
                    <div className="sm3-preview-cell">
                      <div className="sm3-preview-readout">
                        <span className="sm3-preview-value sm3-preview-value--cell">
                          84
                        </span>
                        <span className="sm3-preview-unit">°</span>
                      </div>
                      <div className="sm3-preview-label">АКПП ATF</div>
                    </div>
                  </div>
                </div>
                <p className="sm3-preview-note">
                  Шрифт и масштаб применяются одинаково в тёмной и светлой темах
                </p>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'thresholds' && (
          <div
            className="sm3-panel sm3-panel--thresholds"
            id="sm3-panel-thresholds"
            role="tabpanel"
            aria-labelledby="sm3-tab-thresholds"
          >
            {/* Warning thresholds */}
            <section className="sm3-card">
              <header className="sm3-card-header">
                <h2 className="sm3-card-title">
                  <Wrench aria-hidden="true" />
                  <span>Пороги предупреждений</span>
                </h2>
              </header>
              <div className="sm3-card-body">
                <div className="sm3-thresholds">
                  <div className="sm3-threshold">
                    <div className="sm3-threshold-head">
                      <label
                        htmlFor="threshold-coolant"
                        className="sm3-threshold-label"
                      >
                        Порог нагрева ОЖ · шаг 1 °C
                      </label>
                      <span className="sm3-threshold-value">
                        {settings.coolantWarnC}
                        <span className="sm3-threshold-unit">°C</span>
                      </span>
                    </div>
                    <div className="sm3-threshold-control">
                      <button
                        type="button"
                        onClick={() => stepCoolant(-1)}
                        disabled={settings.coolantWarnC <= 95}
                        aria-label="Уменьшить порог нагрева ОЖ на 1 °C"
                        className="sm3-step-btn"
                      >
                        <Minus aria-hidden="true" />
                      </button>
                      <input
                        id="threshold-coolant"
                        type="range"
                        min={95}
                        max={110}
                        step={1}
                        value={settings.coolantWarnC}
                        onChange={(e) =>
                          onUpdateSettings({
                            coolantWarnC: Number(e.target.value),
                          })
                        }
                        className="sm3-slider"
                        style={rangeFillStyle(
                          settings.coolantWarnC,
                          95,
                          110,
                        )}
                      />
                      <button
                        type="button"
                        onClick={() => stepCoolant(1)}
                        disabled={settings.coolantWarnC >= 110}
                        aria-label="Увеличить порог нагрева ОЖ на 1 °C"
                        className="sm3-step-btn"
                      >
                        <Plus aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="sm3-threshold">
                    <div className="sm3-threshold-head">
                      <label
                        htmlFor="threshold-atf"
                        className="sm3-threshold-label"
                      >
                        Порог нагрева АКПП (ATF) · шаг 1 °C
                      </label>
                      <span className="sm3-threshold-value">
                        {settings.atfWarnC}
                        <span className="sm3-threshold-unit">°C</span>
                      </span>
                    </div>
                    <div className="sm3-threshold-control">
                      <button
                        type="button"
                        onClick={() => stepAtf(-1)}
                        disabled={settings.atfWarnC <= 85}
                        aria-label="Уменьшить порог нагрева АКПП на 1 °C"
                        className="sm3-step-btn"
                      >
                        <Minus aria-hidden="true" />
                      </button>
                      <input
                        id="threshold-atf"
                        type="range"
                        min={85}
                        max={110}
                        step={1}
                        value={settings.atfWarnC}
                        onChange={(e) =>
                          onUpdateSettings({ atfWarnC: Number(e.target.value) })
                        }
                        className="sm3-slider"
                        style={rangeFillStyle(settings.atfWarnC, 85, 110)}
                      />
                      <button
                        type="button"
                        onClick={() => stepAtf(1)}
                        disabled={settings.atfWarnC >= 110}
                        aria-label="Увеличить порог нагрева АКПП на 1 °C"
                        className="sm3-step-btn"
                      >
                        <Plus aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="sm3-threshold">
                    <div className="sm3-threshold-head">
                      <label
                        htmlFor="threshold-voltage"
                        className="sm3-threshold-label"
                      >
                        Нижний порог АКБ (ЭБУ) · шаг 0.1 В
                      </label>
                      <span className="sm3-threshold-value">
                        {settings.lowVoltageWarnV.toFixed(1)}
                        <span className="sm3-threshold-unit">В</span>
                      </span>
                    </div>
                    <div className="sm3-threshold-control">
                      <button
                        type="button"
                        onClick={() => stepLowVoltage(-0.1)}
                        disabled={settings.lowVoltageWarnV <= 11.5}
                        aria-label="Уменьшить нижний порог АКБ на 0.1 В"
                        className="sm3-step-btn"
                      >
                        <Minus aria-hidden="true" />
                      </button>
                      <input
                        id="threshold-voltage"
                        type="range"
                        min={11.5}
                        max={12.6}
                        step={0.1}
                        value={settings.lowVoltageWarnV}
                        onChange={(e) =>
                          onUpdateSettings({
                            lowVoltageWarnV: Number(e.target.value),
                          })
                        }
                        className="sm3-slider"
                        style={rangeFillStyle(
                          settings.lowVoltageWarnV,
                          11.5,
                          12.6,
                        )}
                      />
                      <button
                        type="button"
                        onClick={() => stepLowVoltage(0.1)}
                        disabled={settings.lowVoltageWarnV >= 12.6}
                        aria-label="Увеличить нижний порог АКБ на 0.1 В"
                        className="sm3-step-btn"
                      >
                        <Plus aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Oil change interval + winter warm-up signal */}
            <div className="sm3-thresholds-side">
              <section className="sm3-card sm3-oil-card">
                <header className="sm3-card-header">
                  <h2 className="sm3-card-title">
                    <Droplet aria-hidden="true" />
                    <span>Интервал замены масла</span>
                  </h2>
                </header>
                <div className="sm3-oil-body">
                <div className="sm3-oil-center">
                  <div className="sm3-oil-panel">
                    <p className="sm3-oil-caption">Быстрый выбор, моточасы</p>
                    <div
                      className="sm3-chip-row"
                      role="group"
                      aria-label="Пресеты интервала замены масла"
                    >
                      {OIL_PRESETS.map((preset) => {
                        const isActive = draftOilLimit === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            data-testid={`oil-limit-preset-${preset}`}
                            onClick={() => setDraftOilLimitClamped(preset)}
                            aria-pressed={isActive}
                            className="sm3-filter-chip"
                          >
                            {preset} ч
                          </button>
                        );
                      })}
                    </div>

                    <div
                      className="sm3-oil-stepper"
                      role="group"
                      aria-label="Точная настройка интервала замены масла"
                    >
                      <button
                        type="button"
                        data-testid="oil-limit-minus"
                        onClick={() => setDraftOilLimitClamped(draftOilLimit - 10)}
                        disabled={draftOilLimit <= OIL_LIMIT_MIN_HOURS}
                        aria-label="Уменьшить лимит замены масла на 10 моточасов"
                        className="sm3-oil-step-btn"
                      >
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>10 ч</span>
                      </button>
                      <span className="sm3-oil-value-wrap">
                        <span
                          className="sm3-oil-value"
                          data-testid="oil-limit-value"
                        >
                          {draftOilLimit}
                        </span>
                        <span className="sm3-oil-unit">ч</span>
                      </span>
                      <button
                        type="button"
                        data-testid="oil-limit-plus"
                        onClick={() => setDraftOilLimitClamped(draftOilLimit + 10)}
                        disabled={draftOilLimit >= OIL_LIMIT_MAX_HOURS}
                        aria-label="Увеличить лимит замены масла на 10 моточасов"
                        className="sm3-oil-step-btn"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>10 ч</span>
                      </button>
                    </div>

                    <p className="sm3-oil-hint">
                      Диапазон: {OIL_LIMIT_MIN_HOURS}–{OIL_LIMIT_MAX_HOURS} ч ·
                      шаг 10 ч
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="oil-limit-apply"
                  onClick={handleApplyOilLimit}
                  disabled={!isOilDirty}
                  className={`sm3-oil-apply ${
                    isOilDirty
                      ? 'sm3-oil-apply--dirty'
                      : `sm3-oil-apply--saved${
                          justSaved ? ' sm3-oil-apply--just-saved' : ''
                        }`
                  }`}
                >
                  {isOilDirty ? (
                    <span>
                      Применить ·{' '}
                      <span className="sm3-oil-apply-num">{draftOilLimit}</span> ч
                    </span>
                  ) : (
                    <>
                      <Check aria-hidden="true" />
                      <span>
                        Сохранено ·{' '}
                        <span className="sm3-oil-apply-num">{oilLimitHours}</span>{' '}
                        ч
                      </span>
                    </>
                  )}
                </button>

                <div className="sm3-info-plaque">
                  <Info aria-hidden="true" />
                  <span>
                    Активный лимит: <strong>{oilLimitHours} ч</strong> ·
                    предупреждение за 15% до конца ресурса
                  </span>
                </div>
              </div>
            </section>

            <section
              className="sm3-card sm3-warmup-card"
              data-testid="warmup-card"
              aria-label="Зимний сигнал ДВС прогрет"
            >
              <header className="sm3-card-header sm3-warmup-header">
                <h2 className="sm3-card-title sm3-warmup-title">
                  <Snowflake aria-hidden="true" />
                  <span>Зимний сигнал «ДВС прогрет»</span>
                </h2>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.warmupNotifyEnabled}
                  aria-label="Зимний сигнал «ДВС прогрет»"
                  data-testid="warmup-enabled-toggle"
                  onClick={() =>
                    onUpdateSettings({
                      warmupNotifyEnabled: !settings.warmupNotifyEnabled,
                    })
                  }
                  className="sm3-warmup-switch"
                >
                  <span className="sm3-warmup-switch-thumb" aria-hidden="true" />
                </button>
              </header>

              <div className="sm3-warmup-body">
                <div
                  className={`sm3-warmup-controls${
                    settings.warmupNotifyEnabled ? '' : ' sm3-warmup-controls--off'
                  }`}
                >
                  <div
                    className="sm3-warmup-chips"
                    role="group"
                    aria-label="Порог температуры ОЖ"
                  >
                    <span className="sm3-warmup-prefix">Порог ОЖ:</span>
                    {WARMUP_TARGET_OPTIONS.map((temp) => {
                      const isActive = settings.warmupTargetTempC === temp;
                      return (
                        <button
                          key={temp}
                          type="button"
                          data-testid={`warmup-target-${temp}`}
                          aria-pressed={isActive}
                          disabled={!settings.warmupNotifyEnabled}
                          onClick={() =>
                            onUpdateSettings({ warmupTargetTempC: temp })
                          }
                          className="sm3-warmup-chip sm3-warmup-chip--tab"
                        >
                          {temp} °C
                        </button>
                      );
                    })}
                  </div>

                  <div className="sm3-warmup-actions">
                    <button
                      type="button"
                      data-testid="warmup-sound-toggle"
                      aria-pressed={settings.warmupSoundEnabled}
                      disabled={!settings.warmupNotifyEnabled}
                      onClick={() =>
                        onUpdateSettings({
                          warmupSoundEnabled: !settings.warmupSoundEnabled,
                        })
                      }
                      className="sm3-warmup-chip"
                    >
                      <span aria-hidden="true">
                        {settings.warmupSoundEnabled ? '🔊' : '🔇'}
                      </span>
                      <span>
                        {settings.warmupSoundEnabled ? 'Звук' : 'Без звука'}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="warmup-test-btn"
                      onClick={() => onTestWarmup?.()}
                      className="sm3-warmup-chip sm3-warmup-test-btn"
                    >
                      <span aria-hidden="true">🔔</span>
                      <span>Тест</span>
                    </button>
                  </div>
                </div>

                <p className="sm3-warmup-note">
                  Срабатывает <strong>1 раз</strong> после холодного пуска (ОЖ ≤ 25 °C) ·
                  на пилюле поверх Навигатора и в TopBar.
                </p>
              </div>
            </section>
            </div>
          </div>
        )}

        {activeTab === 'pill' && (
          <div
            className="sm3-panel sm3-panel--pill"
            id="sm3-panel-pill"
            role="tabpanel"
            aria-labelledby="sm3-tab-pill"
          >
            <FloatingPillTab
              settings={settings}
              resolvedTheme={resolvedTheme}
              currentHours={currentHours}
              limitHours={oilLimitHours}
              isEcuLive={isEcuLive}
              coolantTempC={coolantTempC}
              atfTempC={atfTempC}
              onUpdateSettings={onUpdateSettings}
            />
          </div>
        )}

        {activeTab === 'cameras' && (
          <div
            className="sm3-panel sm3-panel--cameras"
            id="sm3-panel-cameras"
            role="tabpanel"
            aria-labelledby="sm3-tab-cameras"
          >
            <CameraTab
              cameraState={cameraState}
              cameraDb={cameraDb}
              currentHours={currentHours}
              limitHours={oilLimitHours}
              sizeMode={settings.floatingPillSizeMode}
              hazardsEnabled={settings.floatingPillHazards}
              onEnabledChange={onCameraEnabledChange}
              onToleranceChange={onCameraToleranceChange}
              onPillOverspeedChange={onCameraPillOverspeedChange}
              onSoundEnabledChange={onCameraSoundEnabledChange}
              onHazardSoundEnabledChange={onCameraHazardSoundEnabledChange}
              onSoundVolumeChange={onCameraSoundVolumeChange}
              onSoundDuckMusicChange={onCameraSoundDuckMusicChange}
              onSoundChannelChange={onCameraSoundChannelChange}
              onWarnWithoutOverspeedChange={onCameraWarnWithoutOverspeedChange}
              onSoundTest={onCameraSoundTest}
              onHazardsChange={(enabled) =>
                onUpdateSettings({ floatingPillHazards: enabled })
              }
              onRefreshDb={onCameraRefreshDb}
            />
          </div>
        )}
      </div>

      <SupportModal
        isOpen={supportOpen}
        onClose={() => setSupportOpen(false)}
      />
    </div>
  );
}
