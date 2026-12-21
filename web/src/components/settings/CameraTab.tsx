import type { CSSProperties } from 'react';
import {
  Camera as CameraIcon,
  Check,
  Database,
  PictureInPicture2,
  RefreshCw,
  ShieldAlert,
  Volume2,
} from 'lucide-react';
import type { CameraDbUiState } from '../../utils/gpsBridge';
import { formatCameraDbUpdatedAt } from '../../utils/gpsBridge';
import {
  CAMERA_SOUND_CHANNEL_OPTIONS,
  CAMERA_TOLERANCE_OPTIONS,
  cameraDistanceBarFraction,
  formatCameraDistanceLabel,
  formatCameraToleranceLabel,
  type CameraSoundChannel,
  type CameraSoundTestScenario,
  type CameraUiState,
} from '../../utils/cameraBridge';
import type { FloatingPillSizeMode } from '../../types/dashboard';

interface CameraTabProps {
  cameraState: CameraUiState;
  cameraDb: CameraDbUiState;
  currentHours: number;
  limitHours: number;
  sizeMode: FloatingPillSizeMode;
  hazardsEnabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onToleranceChange: (toleranceKmh: number) => void;
  onPillOverspeedChange: (enabled: boolean) => void;
  onSoundEnabledChange: (enabled: boolean) => void;
  onHazardSoundEnabledChange: (enabled: boolean) => void;
  onSoundVolumeChange: (volumePercent: number) => void;
  onSoundDuckMusicChange: (enabled: boolean) => void;
  onSoundChannelChange: (channel: CameraSoundChannel) => void;
  onWarnWithoutOverspeedChange: (enabled: boolean) => void;
  onSoundTest: (scenario: CameraSoundTestScenario) => void;
  onHazardsChange: (enabled: boolean) => void;
  onRefreshDb: () => void;
}

function volumeFillStyle(volumePercent: number): CSSProperties {
  const clamped = Math.min(100, Math.max(0, volumePercent));
  return { '--sm3-fill': `${clamped}%` } as CSSProperties;
}

function cameraDbStatusHeadline(cameraDb: CameraDbUiState): string {
  if (cameraDb.state === 'updating' || cameraDb.state === 'loading') {
    return 'Загрузка базы камер…';
  }
  if (cameraDb.cameraCount > 0) {
    return `База камер: ${cameraDb.cameraCount.toLocaleString('ru-RU')}`;
  }
  return 'База камер не загружена';
}

function cameraDbStatusMeta(cameraDb: CameraDbUiState): string {
  const parts: string[] = [];
  if (cameraDb.lastSuccessWallMs > 0) {
    parts.push(
      `Обновлена: ${formatCameraDbUpdatedAt(cameraDb.lastSuccessWallMs)}`,
    );
  } else if (
    cameraDb.state !== 'updating' &&
    cameraDb.state !== 'loading'
  ) {
    parts.push('Автообновление раз в сутки при появлении сети');
  }
  if (cameraDb.build > 0) {
    parts.push(`сборка ${cameraDb.build}`);
  }
  return parts.join(' · ');
}

function cameraPreviewNote(
  enabled: boolean,
  pillOverspeed: boolean,
): string {
  if (!enabled) {
    return 'Зоны камер выключены — предупреждения на пилюле не показываются.';
  }
  if (pillOverspeed) {
    return 'В зоне камеры при превышении пилюля становится красной и показывает запас сверх ограничения.';
  }
  return 'Тумблер выключен: вместо сигнала камеры пилюля показывает моточасы.';
}

export function CameraTab({
  cameraState,
  cameraDb,
  currentHours,
  limitHours,
  sizeMode,
  hazardsEnabled,
  onEnabledChange,
  onToleranceChange,
  onPillOverspeedChange,
  onSoundEnabledChange,
  onHazardSoundEnabledChange,
  onSoundVolumeChange,
  onSoundDuckMusicChange,
  onSoundChannelChange,
  onWarnWithoutOverspeedChange,
  onSoundTest,
  onHazardsChange,
  onRefreshDb,
}: CameraTabProps) {
  const isUpdatingDb = cameraDb.state === 'updating' || cameraDb.state === 'loading';
  const canRefreshDb = cameraDb.hasFeedUrl && !isUpdatingDb;

  const showOverspeedPill =
    cameraState.enabled && cameraState.floatingPillOverspeed;
  const isEnlarged = sizeMode === 'enlarged';
  const previewDistanceM = 210;
  const previewZoneDistanceM = 450;
  const overspeedBarPct = cameraDistanceBarFraction(previewDistanceM, previewZoneDistanceM) * 100;
  const previewDistanceLabel = formatCameraDistanceLabel(previewDistanceM, false);
  const overspeedPillAriaLabel = isEnlarged
    ? `Плавающая панель: скорость 82 км/ч, ограничение 60, превышение 22 км/ч, ${previewDistanceLabel}`
    : 'Плавающая панель: скорость 82 км/ч, ограничение 60, превышение 22 км/ч';
  const safeLimit = limitHours > 0 ? limitHours : 1;
  const progressPct = Math.min(
    100,
    Math.max(0, (currentHours / safeLimit) * 100),
  );
  const resourceStatus =
    progressPct >= 100 ? 'crit' : progressPct >= 85 ? 'warn' : 'ok';

  return (
    <>
      <section className="sm3-card sm3-cam-settings-card">
        <header className="sm3-card-header">
          <h2 className="sm3-card-title">
            <CameraIcon aria-hidden="true" />
            <span>Зоны камер и превышение</span>
          </h2>
        </header>
        <div className="sm3-card-body sm3-cam-settings-body">
          <div className="sm3-switch-list">
            <button
              type="button"
              role="switch"
              aria-checked={cameraState.enabled}
              data-testid="camera-enabled-toggle"
              onClick={() => onEnabledChange(!cameraState.enabled)}
              className="sm3-switch-row"
            >
              <span className="sm3-switch-copy">
                <span className="sm3-switch-title">Зоны камер и контроль превышения</span>
                <span className="sm3-switch-sub">
                  Колодцы пульсируют в зоне камеры при превышении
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
              aria-checked={cameraState.floatingPillOverspeed}
              data-testid="camera-pill-toggle"
              onClick={() => onPillOverspeedChange(!cameraState.floatingPillOverspeed)}
              className="sm3-switch-row"
            >
              <span className="sm3-switch-copy">
                <span className="sm3-switch-title">
                  Показывать превышение на плавающей панели
                </span>
                <span className="sm3-switch-sub">
                  Индикатор камеры поверх окон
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
              aria-checked={hazardsEnabled}
              data-testid="camera-hazards-toggle"
              onClick={() => onHazardsChange(!hazardsEnabled)}
              className="sm3-switch-row"
            >
              <span className="sm3-switch-copy">
                <span className="sm3-switch-title">
                  Опасности в плавающей панели
                </span>
                <span className="sm3-switch-sub">
                  Засады, стоп-линии, переходы и другие — показываются в плавающей панели
                </span>
              </span>
              <span className="sm3-switch" aria-hidden="true">
                <span className="sm3-switch-thumb">
                  <Check />
                </span>
              </span>
            </button>
          </div>

          <div className="sm3-field">
            <p className="sm3-field-label" id="sm3-camera-tolerance-label">
              Запас превышения скорости
            </p>
            <div
              className="sm3-seg sm3-cam-tolerance-seg"
              role="group"
              aria-labelledby="sm3-camera-tolerance-label"
            >
              {CAMERA_TOLERANCE_OPTIONS.map((value) => {
                const isActive = cameraState.toleranceKmh === value;
                return (
                  <button
                    key={value}
                    type="button"
                    data-testid={`camera-tolerance-${value}`}
                    aria-pressed={isActive}
                    onClick={() => onToleranceChange(value)}
                    className="sm3-seg-btn"
                  >
                    <span className="sm3-seg-label">
                      {formatCameraToleranceLabel(value)} км/ч
                    </span>
                    {isActive && <Check className="sm3-check" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <p className="sm3-cam-hint">
              Сигнал включается, когда скорость по ЭБУ выше ограничения на выбранный
              запас, и гаснет при возврате к ограничению с этим запасом.
            </p>
          </div>

          <section
            className="sm3-cam-audio-panel"
            aria-label="Звуковые оповещения"
          >
            <header className="sm3-cam-audio-head">
              <Volume2 aria-hidden="true" />
              <span>Звуковые оповещения</span>
            </header>
            <div className="sm3-cam-audio-body">
              <div className="sm3-cam-audio-switches">
                <button
                  type="button"
                  role="switch"
                  aria-checked={cameraState.cameraSoundEnabled}
                  data-testid="camera-sound-toggle"
                  onClick={() => onSoundEnabledChange(!cameraState.cameraSoundEnabled)}
                  className="sm3-switch-row sm3-cam-audio-switch"
                >
                  <span className="sm3-switch-title">Звук камер</span>
                  <span className="sm3-switch" aria-hidden="true">
                    <span className="sm3-switch-thumb">
                      <Check />
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={cameraState.hazardSoundEnabled}
                  data-testid="camera-hazard-sound-toggle"
                  onClick={() =>
                    onHazardSoundEnabledChange(!cameraState.hazardSoundEnabled)
                  }
                  className="sm3-switch-row sm3-cam-audio-switch"
                >
                  <span className="sm3-switch-title">Звук опасностей</span>
                  <span className="sm3-switch" aria-hidden="true">
                    <span className="sm3-switch-thumb">
                      <Check />
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={cameraState.warnWithoutOverspeed}
                  data-testid="camera-warn-without-overspeed-toggle"
                  onClick={() =>
                    onWarnWithoutOverspeedChange(!cameraState.warnWithoutOverspeed)
                  }
                  className="sm3-switch-row sm3-cam-audio-switch"
                >
                  <span className="sm3-switch-title">
                    Предупреждать без превышения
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
                  aria-checked={cameraState.soundDuckMusic}
                  data-testid="camera-duck-music-toggle"
                  onClick={() => onSoundDuckMusicChange(!cameraState.soundDuckMusic)}
                  className="sm3-switch-row sm3-cam-audio-switch"
                >
                  <span className="sm3-switch-title">Приглушать музыку</span>
                  <span className="sm3-switch" aria-hidden="true">
                    <span className="sm3-switch-thumb">
                      <Check />
                    </span>
                  </span>
                </button>
              </div>

              <div className="sm3-cam-tests">
                <span
                  className="sm3-field-label"
                  id="sm3-camera-sound-test-label"
                >
                  Проверка звука
                </span>
                <div
                  className="sm3-cam-test-grid"
                  role="group"
                  aria-labelledby="sm3-camera-sound-test-label"
                >
                  <button
                    type="button"
                    data-testid="camera-sound-test-btn"
                    onClick={() => onSoundTest('test')}
                    className="sm3-cam-test-btn sm3-cam-test-btn--primary"
                  >
                    Проверить звук
                  </button>
                  <button
                    type="button"
                    data-testid="camera-sound-test-camera_in_zone"
                    onClick={() => onSoundTest('camera_in_zone')}
                    className="sm3-cam-test-btn"
                  >
                    Камера в зоне
                  </button>
                  <button
                    type="button"
                    data-testid="camera-sound-test-overspeed"
                    onClick={() => onSoundTest('overspeed')}
                    className="sm3-cam-test-btn"
                  >
                    Превышение
                  </button>
                  <button
                    type="button"
                    data-testid="camera-sound-test-hazard"
                    onClick={() => onSoundTest('hazard')}
                    className="sm3-cam-test-btn"
                  >
                    Опасность
                  </button>
                </div>
              </div>

              <div className="sm3-cam-channel">
                <span
                  className="sm3-field-label"
                  id="sm3-camera-sound-channel-label"
                >
                  Канал вывода
                </span>
                <div
                  className="sm3-seg sm3-cam-audio-seg"
                  role="group"
                  aria-labelledby="sm3-camera-sound-channel-label"
                >
                  {CAMERA_SOUND_CHANNEL_OPTIONS.map((option) => {
                    const isActive = cameraState.soundChannel === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`camera-sound-channel-${option.value}`}
                        aria-pressed={isActive}
                        onClick={() => onSoundChannelChange(option.value)}
                        className="sm3-seg-btn"
                      >
                        <span className="sm3-seg-label">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="sm3-cam-volume">
                <div className="sm3-cam-volume-head">
                  <label
                    htmlFor="sm3-camera-sound-volume"
                    className="sm3-field-label"
                  >
                    Громкость
                  </label>
                  <span className="sm3-cam-volume-value">
                    {cameraState.soundVolumePercent}%
                  </span>
                </div>
                <input
                  id="sm3-camera-sound-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={cameraState.soundVolumePercent}
                  data-testid="camera-sound-volume"
                  aria-label="Громкость звуковых оповещений"
                  onChange={(e) => onSoundVolumeChange(Number(e.target.value))}
                  className="sm3-slider sm3-cam-volume-slider"
                  style={volumeFillStyle(cameraState.soundVolumePercent)}
                />
              </div>
            </div>
          </section>
        </div>
      </section>

      <div className="sm3-cam-side">
        <section
          className="sm3-card sm3-cam-preview-card"
          aria-label="Предпросмотр плавающей панели"
        >
        <header className="sm3-card-header">
          <h2 className="sm3-card-title">
            <PictureInPicture2 aria-hidden="true" />
            <span>Плавающая панель</span>
          </h2>
        </header>
        <div className="sm3-card-body sm3-cam-preview-body">
          <div
            className={`sm3-cam-preview-stage${
              showOverspeedPill ? ' sm3-cam-preview-stage--overspeed' : ''
            }`}
            data-testid="camera-pill-preview-stage"
          >
            {showOverspeedPill ? (
              <div
                className={`sm3-cam-pill sm3-cam-pill--overspeed${
                  isEnlarged ? ' sm3-cam-pill--enlarged' : ''
                }`}
                data-testid="camera-pill-preview"
                data-state="overspeed"
                data-size-mode={sizeMode}
                role="img"
                aria-label={overspeedPillAriaLabel}
              >
                <span className="sm3-cam-sign" aria-hidden="true">
                  60
                </span>
                <span className="sm3-cam-pill-speed">82</span>
                <span className="sm3-cam-pill-speed-unit">км/ч</span>
                <span className="sm3-cam-pill-excess">+22</span>
                {isEnlarged && (
                  <>
                    <span
                      className="sm3-cam-pill-distance"
                      data-testid="camera-pill-preview-distance"
                    >
                      {previewDistanceLabel}
                    </span>
                    <span className="sm3-cam-pill-large-bar" aria-hidden="true">
                      <span
                        className="sm3-cam-pill-large-fill"
                        style={{ width: `${overspeedBarPct.toFixed(1)}%` }}
                      />
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div
                className={`sm3-cam-pill sm3-cam-pill--normal${
                  isEnlarged ? ' sm3-cam-pill--enlarged' : ''
                }`}
                data-testid="camera-pill-preview"
                data-state="normal"
                data-size-mode={sizeMode}
                role="img"
                aria-label={`Плавающая панель моточасов: ${currentHours.toFixed(1)} из ${limitHours} ч`}
              >
                <span className="sm3-cam-pill-row">
                  <span
                    className={`sm3-cam-pill-dot sm3-cam-pill-dot--${resourceStatus}`}
                  />
                  <svg
                    className="sm3-cam-pill-oil"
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
                  <span className="sm3-cam-pill-hours">
                    {currentHours.toFixed(1)}
                    <span className="sm3-cam-pill-hours-unit">ч</span>
                  </span>
                  <span className="sm3-cam-pill-limit">/{limitHours}</span>
                </span>
                <span className="sm3-cam-pill-track">
                  <span
                    className={`sm3-cam-pill-fill sm3-cam-pill-fill--${resourceStatus}`}
                    style={{ width: `${progressPct.toFixed(1)}%` }}
                  />
                </span>
              </div>
            )}
            <span className="sm3-cam-preview-caption">
              Поверх Навигатора
            </span>
          </div>
          <p className="sm3-cam-preview-note">
            {cameraPreviewNote(
              cameraState.enabled,
              cameraState.floatingPillOverspeed,
            )}
          </p>
          <div className="sm3-cam-db-row">
            <div className="sm3-cam-db-copy">
              <span className="sm3-cam-db-title-row">
                <Database aria-hidden="true" />
                <span className="sm3-cam-status-title">
                  {cameraDbStatusHeadline(cameraDb)}
                </span>
              </span>
              <span className="sm3-cam-status-sub">
                {cameraDbStatusMeta(cameraDb)}
              </span>
              {cameraDb.errorMessage && (
                <p role="alert" className="sm3-upload-error">
                  <ShieldAlert aria-hidden="true" />
                  <span>{cameraDb.errorMessage}</span>
                </p>
              )}
            </div>
            <button
              type="button"
              data-testid="camera-refresh-db-btn"
              disabled={!canRefreshDb}
              onClick={onRefreshDb}
              className="sm3-tonal-btn sm3-cam-refresh-btn"
            >
              <RefreshCw
                className={isUpdatingDb ? 'sm3-cam-spin' : undefined}
                aria-hidden="true"
              />
              <span>Обновить сейчас</span>
            </button>
          </div>
        </div>
      </section>

      </div>
    </>
  );
}
