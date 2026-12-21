import { useEffect, useMemo, useState } from 'react';
import { Eye, Info, PictureInPicture2 } from 'lucide-react';
import type {
  DashboardSettings,
  FloatingPillTheme,
} from '../../types/dashboard';
import {
  hasOverlayPermission,
  isNativeFloatingPillSupported,
  playAlertChime,
  requestOverlayPermission,
} from '../../utils/floatingPillBridge';
import {
  FLOATING_PILL_CONTENT_MODE_LABELS,
  FLOATING_PILL_CONTENT_MODE_ORDER,
} from '../../utils/pillContentModes';
import {
  FLOATING_PILL_SIZE_MODE_LABELS,
  FLOATING_PILL_SIZE_MODE_ORDER,
} from '../../utils/pillSizeModes';
import './floatingPillTab.css';

const THEME_ORDER: FloatingPillTheme[] = [
  'auto',
  'dark',
  'light',
  'glass',
  'accent',
];

const FLOATING_PILL_THEME_LABELS: Record<FloatingPillTheme, string> = {
  auto: 'Авто',
  dark: 'Ночной',
  light: 'Дневной',
  glass: 'Стекло',
  accent: 'Акцент',
};

type ResolvedPillStyle = 'dark' | 'light' | 'glass' | 'accent';

function formatPillTemp(value: number | null): string {
  if (value === null) return '—';
  const rounded = Math.round(value);
  return rounded < 0 ? `\u2212${Math.abs(rounded)}°` : `${rounded}°`;
}

function pillTempColor(
  value: number | null,
  kind: 'coolant' | 'atf',
  style: ResolvedPillStyle,
): string | undefined {
  const light = style === 'light';
  if (value === null) {
    if (style === 'accent') return undefined;
    return light ? '#64748B' : '#94A3B8';
  }
  if (style === 'accent') return undefined;
  if (value < 45) return light ? '#0284C7' : '#38BDF8';
  const hotThreshold = kind === 'atf' ? 96 : 98;
  if (value >= hotThreshold) return light ? '#C2410C' : '#FB923C';
  return light ? '#059669' : '#34D399';
}

function pillTempBarPct(value: number | null): number {
  if (value === null) return 0;
  return Math.min(100, Math.max(4, ((value - 20) / 100) * 100));
}

interface FloatingPillTabProps {
  settings: DashboardSettings;
  resolvedTheme: 'dark' | 'light';
  currentHours: number;
  limitHours: number;
  isEcuLive: boolean;
  coolantTempC: number | null;
  atfTempC: number | null;
  onUpdateSettings: (patch: Partial<DashboardSettings>) => void;
}

export function FloatingPillTab({
  settings,
  resolvedTheme,
  currentHours,
  limitHours,
  isEcuLive,
  coolantTempC,
  atfTempC,
  onUpdateSettings,
}: FloatingPillTabProps) {
  const [previewDay, setPreviewDay] = useState(false);
  const nativeSupported = useMemo(() => isNativeFloatingPillSupported(), []);
  const [overlayGranted, setOverlayGranted] = useState(() =>
    hasOverlayPermission(),
  );

  useEffect(() => {
    const refreshPermission = () => {
      setOverlayGranted(hasOverlayPermission());
    };
    refreshPermission();
    window.addEventListener('focus', refreshPermission);
    document.addEventListener('visibilitychange', refreshPermission);
    return () => {
      window.removeEventListener('focus', refreshPermission);
      document.removeEventListener('visibilitychange', refreshPermission);
    };
  }, []);

  const contentMode = settings.floatingPillContentMode;
  const sizeMode = settings.floatingPillSizeMode;
  const isEnlarged = sizeMode === 'enlarged';
  const resolvedPillStyle: ResolvedPillStyle =
    settings.floatingPillTheme === 'auto'
      ? resolvedTheme === 'light'
        ? 'light'
        : 'dark'
      : settings.floatingPillTheme;

  const safeLimit = limitHours > 0 ? limitHours : 1;
  const pct = Math.min(100, Math.max(0, (currentHours / safeLimit) * 100));
  const resourceStatus = pct >= 100 ? 'crit' : pct >= 85 ? 'warn' : 'ok';
  const dotStatus = resourceStatus === 'ok' ? 'recording' : resourceStatus;

  const effectiveCoolant = isEcuLive ? coolantTempC : null;
  const effectiveAtf = isEcuLive ? atfTempC : null;
  const hasAnyTemp = effectiveCoolant !== null || effectiveAtf !== null;
  const liveDotClass =
    !isEcuLive || !hasAnyTemp
      ? 'paused'
      : effectiveCoolant !== null && effectiveCoolant < 45
        ? 'cold'
        : (effectiveCoolant !== null && effectiveCoolant >= 98) ||
            (effectiveAtf !== null && effectiveAtf >= 96)
          ? 'warn'
          : 'recording';
  const previewDotClass = contentMode === 'hours' ? dotStatus : liveDotClass;

  const coolantText = formatPillTemp(effectiveCoolant);
  const atfText = formatPillTemp(effectiveAtf);
  const coolantBarPct = pillTempBarPct(effectiveCoolant);
  const atfBarPct = pillTempBarPct(effectiveAtf);
  const previewAriaLabel =
    contentMode === 'temps'
      ? `Пилюля ОЖ + АКПП: ОЖ ${coolantText}, АКПП ${atfText}`
      : contentMode === 'mix'
        ? `Пилюля микс: ${currentHours.toFixed(1)} ч, ОЖ ${coolantText}, АКПП ${atfText}`
        : `Пилюля моточасов: ${currentHours.toFixed(1)} из ${limitHours} ч`;

  const progressTrack = (
    <span className="fp-progress-track">
      <span
        className={`fp-progress-fill fp-progress-fill--${resourceStatus}`}
        style={{ width: `${pct.toFixed(1)}%` }}
      />
    </span>
  );

  return (
    <>
      <section
        className="sm3-card fp-settings-card"
        aria-label="Настройки плавающей панели"
      >
        <header className="sm3-card-header fp-card-header">
          <h2 className="sm3-card-title">
            <PictureInPicture2 aria-hidden="true" />
            <span>Плавающая панель</span>
          </h2>
          <button
            type="button"
            role="switch"
            aria-checked={settings.floatingPillEnabled}
            aria-label="Плавающая панель"
            data-testid="floating-pill-toggle"
            onClick={() =>
              onUpdateSettings({
                floatingPillEnabled: !settings.floatingPillEnabled,
              })
            }
            className="fp-master-switch"
          >
            <span className="fp-master-switch-thumb" aria-hidden="true" />
          </button>
        </header>

        <div className="sm3-card-body fp-card-body">
          <div className="fp-quick-rows">
            <div className="fp-setting-row">
              <span className="fp-setting-label" id="fp-mode-label">
                Что показывать
              </span>
              <div
                className="fp-segmented fp-segmented--3"
                role="group"
                aria-labelledby="fp-mode-label"
              >
                {FLOATING_PILL_CONTENT_MODE_ORDER.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`pill-content-${mode}`}
                    className="fp-seg-btn"
                    aria-pressed={contentMode === mode}
                    onClick={() =>
                      onUpdateSettings({ floatingPillContentMode: mode })
                    }
                  >
                    {FLOATING_PILL_CONTENT_MODE_LABELS[mode]}
                  </button>
                ))}
              </div>
            </div>

            <div className="fp-setting-row">
              <span className="fp-setting-label" id="fp-vis-label">
                Когда показывать
              </span>
              <div
                className="fp-segmented"
                role="group"
                aria-labelledby="fp-vis-label"
              >
                <button
                  type="button"
                  data-testid="pill-vis-background"
                  className="fp-seg-btn"
                  title="Поверх других окон, когда приложение свёрнуто"
                  aria-pressed={
                    settings.floatingPillVisibility === 'background'
                  }
                  onClick={() =>
                    onUpdateSettings({
                      floatingPillVisibility: 'background',
                    })
                  }
                >
                  Только в фоне
                </button>
                <button
                  type="button"
                  data-testid="pill-vis-always"
                  className="fp-seg-btn"
                  title="И внутри приложения, и поверх других окон"
                  aria-pressed={settings.floatingPillVisibility === 'always'}
                  onClick={() =>
                    onUpdateSettings({ floatingPillVisibility: 'always' })
                  }
                >
                  Всегда
                </button>
              </div>
            </div>

            <div className="fp-setting-row">
              <span className="fp-setting-label" id="fp-theme-label">
                Тема пилюли
              </span>
              <div
                className="fp-themes-grid"
                role="group"
                aria-labelledby="fp-theme-label"
              >
                {THEME_ORDER.map((themeId) => {
                  const isActive = settings.floatingPillTheme === themeId;
                  return (
                    <button
                      key={themeId}
                      type="button"
                      data-testid={`pill-theme-${themeId}`}
                      className="fp-theme-chip"
                      aria-pressed={isActive}
                      onClick={() =>
                        onUpdateSettings({ floatingPillTheme: themeId })
                      }
                    >
                      <span
                        className={`fp-swatch fp-swatch--${themeId}`}
                        aria-hidden="true"
                      />
                      <span>{FLOATING_PILL_THEME_LABELS[themeId]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="fp-toggle-list">
            <button
              type="button"
              role="switch"
              aria-checked={settings.floatingPillAlertEscalation}
              data-testid="pill-alert-escalation-toggle"
              className="fp-toggle-row"
              onClick={() =>
                onUpdateSettings({
                  floatingPillAlertEscalation:
                    !settings.floatingPillAlertEscalation,
                })
              }
            >
              <span className="fp-toggle-copy">
                <span className="fp-toggle-title">
                  Аварийный перехват пилюли
                </span>
                <span className="fp-toggle-sub">
                  Поверх Навигатора: перегрев, АКБ или LTFT
                </span>
              </span>
              <span className="fp-switch" aria-hidden="true">
                <span className="fp-switch-thumb" />
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={settings.floatingPillAlertSound}
              data-testid="pill-alert-sound-toggle"
              className="fp-toggle-row"
              onClick={() =>
                onUpdateSettings({
                  floatingPillAlertSound: !settings.floatingPillAlertSound,
                })
              }
            >
              <span className="fp-toggle-copy">
                <span className="fp-toggle-title">Мягкий OEM-сигнал</span>
                <span className="fp-toggle-sub">
                  Короткий тон с приглушением музыки, 1 раз при срабатывании
                </span>
              </span>
              <span className="fp-switch" aria-hidden="true">
                <span className="fp-switch-thumb" />
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={settings.floatingPillFuelAlertSound}
              data-testid="pill-fuel-sound-toggle"
              className={`fp-toggle-row${
                settings.floatingPillAlertSound ? '' : ' fp-toggle-row--muted'
              }`}
              onClick={() =>
                onUpdateSettings({
                  floatingPillFuelAlertSound:
                    !settings.floatingPillFuelAlertSound,
                })
              }
            >
              <span className="fp-toggle-copy">
                <span className="fp-toggle-title">Звук по топливу</span>
                <span className="fp-toggle-sub">
                  Один тон при устойчивом отклонении LTFT, без повторов
                </span>
              </span>
              <span className="fp-switch" aria-hidden="true">
                <span className="fp-switch-thumb" />
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={settings.floatingPillLongPressCycle}
              data-testid="pill-longpress-toggle"
              className="fp-toggle-row"
              onClick={() =>
                onUpdateSettings({
                  floatingPillLongPressCycle:
                    !settings.floatingPillLongPressCycle,
                })
              }
            >
              <span className="fp-toggle-copy">
                <span className="fp-toggle-title">
                  Смена режима удержанием
                </span>
                <span className="fp-toggle-sub">
                  Долгий тап (0.5 с) по пилюле листает режимы поверх Навигатора
                </span>
              </span>
              <span className="fp-switch" aria-hidden="true">
                <span className="fp-switch-thumb" />
              </span>
            </button>
          </div>

          <div className="fp-setting-row fp-chime-row">
            <span className="fp-setting-label" id="fp-chime-label">
              Проверка звучания
            </span>
            <div
              className="fp-chime-grid"
              role="group"
              aria-labelledby="fp-chime-label"
            >
              <button
                type="button"
                className="fp-chime-btn"
                data-testid="pill-test-chime-warn"
                onClick={() => playAlertChime('warn')}
              >
                <span className="fp-chime-emoji" aria-hidden="true">
                  🔔
                </span>
                <span>Тест (Предупр.)</span>
              </button>
              <button
                type="button"
                className="fp-chime-btn"
                data-testid="pill-test-chime-crit"
                onClick={() => playAlertChime('crit')}
              >
                <span className="fp-chime-emoji" aria-hidden="true">
                  🔊
                </span>
                <span>Тест (Критично)</span>
              </button>
            </div>
          </div>

          {nativeSupported && !overlayGranted ? (
            <div
              className="fp-perm-row fp-perm-row--needs"
              data-testid="pill-permission-needs"
            >
              <div className="fp-perm-copy">
                <div className="fp-perm-title">
                  Разрешение Android «Поверх других окон»
                </div>
                <div className="fp-perm-sub">
                  Выдаётся один раз в настройках ГУ для показа пилюли поверх
                  Навигатора
                </div>
              </div>
              <button
                type="button"
                className="fp-perm-btn"
                data-testid="pill-permission-request"
                onClick={() => requestOverlayPermission()}
              >
                Разрешить
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <section
        className="sm3-card fp-preview-card"
        aria-label="Предпросмотр плавающей панели"
      >
        <header className="sm3-card-header fp-card-header">
          <h2 className="sm3-card-title">
            <Eye aria-hidden="true" />
            <span>Предпросмотр</span>
          </h2>
        </header>

        <div className="sm3-card-body fp-preview-body">
          {!nativeSupported && (
            <div
              className="fp-preview-note fp-preview-note--top"
              data-testid="pill-permission-info"
            >
              <Info className="fp-preview-note-icon" aria-hidden="true" />
              <div className="fp-perm-copy">
                <div className="fp-perm-title">Веб-предпросмотр</div>
                <div className="fp-perm-sub">
                  Поверх всех окон пилюля работает в Android APK
                </div>
              </div>
            </div>
          )}
          <div
            className={`fp-preview-stage${previewDay ? ' day-map' : ''}`}
            data-testid="pill-preview-stage"
          >
            <button
              type="button"
              className="fp-preview-toggle"
              data-testid="pill-preview-map-toggle"
              onClick={() => setPreviewDay((prev) => !prev)}
            >
              {previewDay ? 'Фон: Дневная карта' : 'Фон: Ночная карта'}
            </button>
            <div
              className="fp-pill"
              data-testid="pill-tab-preview"
              data-pill-style={resolvedPillStyle}
              data-content-mode={contentMode}
              data-size-mode={sizeMode}
              role="img"
              aria-label={previewAriaLabel}
            >
              {contentMode === 'hours' && (
                <>
                  <span className="fp-pill-row">
                    <span className={`fp-dot fp-dot--${dotStatus}`} />
                    <svg
                      className="fp-oil-ic"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 14h12l4-4-2-2-3 2H7l-1-3H3v7z" />
                      <path d="M21 16.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 1 1 3 0" />
                    </svg>
                    <span className="fp-pill-hours">
                      {currentHours.toFixed(1)}
                      <span className="fp-pill-unit">ч</span>
                    </span>
                    <span className="fp-pill-limit">/{limitHours}</span>
                  </span>
                  {sizeMode === 'compact' && progressTrack}
                </>
              )}
              {contentMode === 'temps' && (
                <span className="fp-pill-row">
                  <span className={`fp-dot fp-dot--${previewDotClass}`} />
                  <span className="fp-pill-pair">
                    <span className="fp-pill-label">ОЖ</span>
                    <span
                      className="fp-pill-temp"
                      style={{
                        color: pillTempColor(
                          effectiveCoolant,
                          'coolant',
                          resolvedPillStyle,
                        ),
                      }}
                    >
                      {coolantText}
                    </span>
                  </span>
                  <span className="fp-pill-divider" aria-hidden="true" />
                  <span className="fp-pill-pair">
                    <span className="fp-pill-label">АКПП</span>
                    <span
                      className="fp-pill-temp"
                      style={{
                        color: pillTempColor(
                          effectiveAtf,
                          'atf',
                          resolvedPillStyle,
                        ),
                      }}
                    >
                      {atfText}
                    </span>
                  </span>
                </span>
              )}
              {contentMode === 'mix' && (
                <>
                  <span className="fp-pill-row">
                    <span className={`fp-dot fp-dot--${previewDotClass}`} />
                    <span className="fp-pill-temp fp-pill-temp--mix">
                      {currentHours.toFixed(1)}
                      <span className="fp-pill-mix-unit">ч</span>
                    </span>
                    <span className="fp-pill-divider" aria-hidden="true" />
                    <span
                      className="fp-pill-temp fp-pill-temp--mix"
                      style={{
                        color: pillTempColor(
                          effectiveCoolant,
                          'coolant',
                          resolvedPillStyle,
                        ),
                      }}
                    >
                      {coolantText}
                    </span>
                    <span className="fp-pill-slash">/</span>
                    <span
                      className="fp-pill-temp fp-pill-temp--mix"
                      style={{
                        color: pillTempColor(
                          effectiveAtf,
                          'atf',
                          resolvedPillStyle,
                        ),
                      }}
                    >
                      {atfText}
                    </span>
                  </span>
                  {sizeMode === 'compact' && progressTrack}
                </>
              )}
              {isEnlarged && (
                <div className="fp-large-bars" aria-hidden="true">
                  {(contentMode === 'hours' || contentMode === 'mix') && (
                    <span className="fp-large-bar fp-large-bar--resource">
                      <span
                        className={`fp-progress-fill fp-progress-fill--${resourceStatus}`}
                        style={{ width: `${pct.toFixed(1)}%` }}
                      />
                    </span>
                  )}
                  {(contentMode === 'temps' || contentMode === 'mix') && (
                    <span className="fp-large-bar-pair">
                      <span className="fp-large-bar">
                        <span
                          className="fp-progress-fill"
                          style={{
                            width: `${coolantBarPct.toFixed(1)}%`,
                            background:
                              pillTempColor(effectiveCoolant, 'coolant', resolvedPillStyle) ??
                              'currentColor',
                          }}
                        />
                      </span>
                      <span className="fp-large-bar">
                        <span
                          className="fp-progress-fill"
                          style={{
                            width: `${atfBarPct.toFixed(1)}%`,
                            background:
                              pillTempColor(effectiveAtf, 'atf', resolvedPillStyle) ??
                              'currentColor',
                          }}
                        />
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>
            <span className="fp-preview-caption">
              Живое превью поверх Навигатора
            </span>
          </div>

          <div
            className="fp-segmented fp-size-seg"
            role="group"
            aria-label="Вид плавающей панели"
          >
            {FLOATING_PILL_SIZE_MODE_ORDER.map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`pill-size-${mode}`}
                className="fp-seg-btn"
                aria-pressed={sizeMode === mode}
                onClick={() =>
                  onUpdateSettings({ floatingPillSizeMode: mode })
                }
              >
                {FLOATING_PILL_SIZE_MODE_LABELS[mode]}
              </button>
            ))}
          </div>

          <div className="fp-preview-footer">
            <p className="fp-preview-hint">
              {isEnlarged
                ? 'Щипок двумя пальцами по горизонтали меняет ширину, по вертикали — высоту (не меньше 80%) · перетаскивается пальцем · удержание меняет режим'
                : 'Перетаскивается пальцем · тап возвращает в приложение · удержание меняет режим · щипок меняет размер'}
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
