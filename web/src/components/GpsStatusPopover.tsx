import { memo } from 'react';
import {
  Database,
  RefreshCw,
  Satellite,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  formatAccuracyLabel,
  formatCameraDbUpdatedAt,
  formatCourseLabel,
  formatFixAgeLabel,
  formatProviderLabel,
  type GpsUiState,
} from '../utils/gpsBridge';

interface GpsStatusPopoverProps {
  open: boolean;
  onClose: () => void;
  gpsState: GpsUiState;
  onRequestPermission: () => void;
  onOpenLocationSettings: () => void;
  onRefreshCameraDb: () => void;
}

function getHeadline(state: GpsUiState): string {
  switch (state.status) {
    case 'fixed':
      return 'Сигнал GPS активен';
    case 'searching':
      if (state.isPoorAccuracy) return 'Слабый сигнал GPS';
      if (state.isStale) return 'Сигнал GPS устарел';
      return 'Поиск спутников…';
    case 'disabled':
      return 'Геолокация выключена';
    case 'no_permission':
      return 'Нет доступа к геолокации';
    case 'unavailable':
      return 'GPS доступен на Android ГУ';
  }
}

function getDescription(state: GpsUiState): string {
  switch (state.status) {
    case 'fixed':
      return state.fineLocationGranted
        ? `Источник: ${formatProviderLabel(state.provider)} · монотонная метка активна.`
        : 'Выдан только приблизительный доступ — разрешите точный GPS для зон камер.';
    case 'searching':
      if (state.isPoorAccuracy && state.accuracyM !== null) {
        return `Точность ${formatAccuracyLabel(state.accuracyM)} хуже порога 80 м — ждём устойчивый фикс.`;
      }
      return 'Ожидаем устойчивые координаты от GPS-приёмника магнитолы.';
    case 'disabled':
      return 'Включите GPS в системных настройках Android, чтобы определять зоны камер.';
    case 'no_permission':
      return 'Разрешите доступ к геолокации для трекинга GPS и предупреждений о камерах.';
    case 'unavailable':
      return 'В браузерном предпросмотре нативный GPS-мост не подключён.';
  }
}

function formatSatellites(used: number | null, inView: number | null): string {
  if (used === null && inView === null) return '—';
  if (used !== null && inView !== null) return `${used} / ${inView}`;
  return String(used ?? inView);
}

export const GpsStatusPopover = memo(
  function GpsStatusPopover({
    open,
    onClose,
    gpsState,
    onRequestPermission,
    onOpenLocationSettings,
    onRefreshCameraDb,
  }: GpsStatusPopoverProps) {
    if (!open) return null;

    const { cameraDb } = gpsState;
    const isUpdatingDb = cameraDb.state === 'updating' || cameraDb.state === 'loading';
    const canRefreshDb = gpsState.status !== 'unavailable' && cameraDb.hasFeedUrl && !isUpdatingDb;
    const needsPermission = gpsState.status === 'no_permission';
    const needsFineUpgrade =
      gpsState.permissionGranted && !gpsState.fineLocationGranted && gpsState.status !== 'unavailable';
    const needsEnableGps = gpsState.status === 'disabled';

    return (
      <>
        <div
          data-testid="gps-popover-backdrop"
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/45"
        />
        <div
          id="gps-status-popover"
          data-testid="gps-status-popover"
          role="dialog"
          aria-label="Статус GPS и базы камер"
          style={{ boxShadow: 'var(--shadow-popover)' }}
          className="absolute top-16 right-4 z-50 max-h-[calc(100%-5rem)] w-[min(390px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 [@media(max-height:640px)]:top-14 [@media(max-height:640px)]:max-h-[calc(100%-4rem)] [@media(max-height:640px)]:p-3"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-divider)] pb-2.5 [@media(max-height:640px)]:pb-1.5">
            <div className="flex items-center gap-2">
              <Satellite className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                GPS и база камер
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть окно статуса GPS"
              className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Live GPS state card */}
          <div className="mt-3 rounded-xl border border-[var(--border-divider)] bg-[var(--bg-card-recessed)] p-3 [@media(max-height:640px)]:mt-2 [@media(max-height:640px)]:p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-[var(--text-primary)]">
                  {getHeadline(gpsState)}
                </span>
                <p className="mt-1 text-[11px] leading-snug text-[var(--text-muted)]">
                  {getDescription(gpsState)}
                </p>
              </div>
              {(needsPermission || needsFineUpgrade) && (
                <button
                  type="button"
                  data-testid="gps-request-permission-btn"
                  onClick={onRequestPermission}
                  className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors hover:brightness-110"
                  style={{
                    borderColor: 'var(--accent-border)',
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent-bright)',
                  }}
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{needsFineUpgrade ? 'Точный GPS' : 'Разрешить'}</span>
                </button>
              )}
              {needsEnableGps && (
                <button
                  type="button"
                  data-testid="gps-open-settings-btn"
                  onClick={onOpenLocationSettings}
                  className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors hover:brightness-110"
                  style={{
                    borderColor: 'var(--accent-border)',
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent-bright)',
                  }}
                >
                  <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Настройки</span>
                </button>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--border-divider)] pt-2.5 [@media(max-height:640px)]:mt-2 [@media(max-height:640px)]:pt-2">
              <div className="rounded-lg border border-[var(--border-divider)] bg-[var(--bg-card)] px-2.5 py-2">
                <span className="block text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Точность
                </span>
                <span className="mt-0.5 block font-telemetry tabular-nums text-sm font-bold text-[var(--text-primary)]">
                  {formatAccuracyLabel(gpsState.accuracyM)}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-divider)] bg-[var(--bg-card)] px-2.5 py-2">
                <span className="block text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Спутники
                </span>
                <span className="mt-0.5 block font-telemetry tabular-nums text-sm font-bold text-[var(--text-primary)]">
                  {formatSatellites(gpsState.satellitesUsed, gpsState.satellitesInView)}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-divider)] bg-[var(--bg-card)] px-2.5 py-2">
                <span className="block text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Курс
                </span>
                <span className="mt-0.5 block font-telemetry tabular-nums text-sm font-bold text-[var(--text-primary)]">
                  {formatCourseLabel(gpsState.courseDeg)}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-divider)] bg-[var(--bg-card)] px-2.5 py-2">
                <span className="block text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Фикс
                </span>
                <span className="mt-0.5 block font-telemetry tabular-nums text-sm font-bold text-[var(--text-primary)]">
                  {formatFixAgeLabel(gpsState.fixAgeMs, gpsState.isStale)}
                </span>
              </div>
            </div>
          </div>

          {/* Camera DB status card */}
          <div className="mt-2.5 rounded-xl border border-[var(--border-divider)] bg-[var(--bg-card-recessed)] p-3 [@media(max-height:640px)]:mt-2 [@media(max-height:640px)]:p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Database className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-[var(--text-primary)]">
                    {cameraDb.cameraCount > 0
                      ? `База камер: ${cameraDb.cameraCount.toLocaleString('ru-RU')}`
                      : isUpdatingDb
                        ? 'Загрузка базы камер…'
                        : 'База камер не загружена'}
                  </span>
                  <span className="block text-[10.5px] text-[var(--text-muted)]">
                    {cameraDb.lastSuccessWallMs > 0
                      ? `Обновлена: ${formatCameraDbUpdatedAt(cameraDb.lastSuccessWallMs)}`
                      : cameraDb.hasFeedUrl
                        ? 'Автообновление при появлении сети (TTL 24 ч)'
                        : 'URL фида не задан — укажите в настройках или импортируйте файл'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                data-testid="gps-refresh-camera-db-btn"
                disabled={!canRefreshDb}
                onClick={onRefreshCameraDb}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-bright)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 ${isUpdatingDb ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Обновить</span>
              </button>
            </div>
            {cameraDb.errorMessage && (
              <p
                role="alert"
                className="mt-2 rounded-lg border border-[var(--status-crit-badge-border)] bg-[var(--status-crit-badge-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-crit-badge-text)]"
              >
                {cameraDb.errorMessage}
              </p>
            )}
          </div>
        </div>
      </>
    );
  },
  (prev, next) => {
    if (!prev.open && !next.open) return true;
    return (
      prev.open === next.open &&
      prev.gpsState === next.gpsState &&
      prev.onClose === next.onClose &&
      prev.onRequestPermission === next.onRequestPermission &&
      prev.onOpenLocationSettings === next.onOpenLocationSettings &&
      prev.onRefreshCameraDb === next.onRefreshCameraDb
    );
  },
);
