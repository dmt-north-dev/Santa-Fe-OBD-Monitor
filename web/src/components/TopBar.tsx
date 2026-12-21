import { memo, type CSSProperties } from 'react';
import { AlertTriangle, Check, Satellite } from 'lucide-react';
import type {
  DashboardSettings,
  EcuConnectionStatus,
  NavTabId,
} from '../types/dashboard';
import {
  DEFAULT_GPS_UI_STATE,
  formatGpsPillLabel,
  type GpsUiState,
} from '../utils/gpsBridge';
import { TELEMETRY_FONT_OPTIONS, type SystemAlert } from '../utils/telemetry';

const TT_FORS_CSS_FAMILY =
  TELEMETRY_FONT_OPTIONS.find((f) => f.id === 'tt-fors')?.cssFamily ??
  "'TT Fors', 'TT Fors Variable', 'Poppins', sans-serif";

interface TopBarProps {
  settings: DashboardSettings;
  timeLabel: string;
  ecuStatus: EcuConnectionStatus;
  ecuMenuOpen: boolean;
  onToggleEcuMenu: () => void;
  gpsState?: GpsUiState;
  gpsMenuOpen?: boolean;
  onToggleGpsMenu?: () => void;
  alerts?: SystemAlert[];
  onSelectAlertTab?: (tab: NavTabId) => void;
  warmupBannerText?: string;
}

const ECU_STATUS_LABEL: Record<EcuConnectionStatus, string> = {
  connected: 'ЭБУ подключён',
  connecting: 'Подключение...',
  disconnected: 'Нет связи с ЭБУ',
  error: 'Ошибка ЭБУ',
};

export const TopBar = memo(function TopBar({
  settings,
  timeLabel,
  ecuStatus,
  ecuMenuOpen,
  onToggleEcuMenu,
  gpsState = DEFAULT_GPS_UI_STATE,
  gpsMenuOpen = false,
  onToggleGpsMenu,
  alerts = [],
  onSelectAlertTab,
  warmupBannerText = '',
}: TopBarProps) {
  const isConnected = ecuStatus === 'connected';
  const isConnecting = ecuStatus === 'connecting';
  const isError = ecuStatus === 'error';
  const isGpsFixed = gpsState.status === 'fixed';
  const isGpsSearching = gpsState.status === 'searching';
  const isGpsNoPermission = gpsState.status === 'no_permission';
  const gpsDotColor = isGpsFixed
    ? 'var(--obd-ok-dot)'
    : isGpsSearching || isGpsNoPermission
      ? 'var(--status-warn)'
      : 'var(--text-muted)';
  const gpsLabel = formatGpsPillLabel(gpsState);
  const customFontFallbackStyle: CSSProperties | undefined =
    settings.telemetryFont.startsWith('custom-')
      ? ({
          fontFamily: TT_FORS_CSS_FAMILY,
          '--font-telemetry': TT_FORS_CSS_FAMILY,
          '--telemetry-weight': '700',
        } as CSSProperties)
      : undefined;

  const primaryAlert = alerts.length > 0 ? alerts[0] : null;
  const extraAlertsCount = alerts.length > 1 ? alerts.length - 1 : 0;

  const dotColor = isConnected
    ? 'var(--obd-ok-dot)'
    : isConnecting
      ? 'var(--status-warn)'
      : isError
        ? 'var(--status-crit)'
        : 'var(--text-muted)';

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-topbar)] px-4 transition-colors duration-150 sm:px-6">
      {/* Left: Vehicle Brand Indicator */}
      <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
        <span
          className="h-4 w-[3px] rounded-full"
          style={{ backgroundColor: 'var(--accent)' }}
          aria-hidden="true"
        />
        <span className="text-[15px] font-bold tracking-[0.14em] text-[var(--text-primary)] uppercase sm:text-[18px]">
          {!settings.vehicleName || settings.vehicleName === 'SANTA FE'
            ? 'SANTA FE OBD MONITOR'
            : settings.vehicleName}
        </span>
      </div>

      {/* Right: Priority Alert Capsule (only when active), Clock & ECU Connection Capsule */}
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-4">
        {primaryAlert && (
          <button
            type="button"
            data-testid="topbar-alert-capsule"
            data-alert-severity={primaryAlert.severity}
            onClick={() => onSelectAlertTab?.(primaryAlert.tab)}
            aria-label={`Тревога: ${primaryAlert.detail}. Перейти к разделу`}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-3.5 text-xs font-bold tracking-[0.01em] whitespace-nowrap transition-all duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            style={
              primaryAlert.severity === 'critical'
                ? {
                    borderColor: 'var(--status-crit-badge-border)',
                    backgroundColor: 'var(--status-crit-badge-bg)',
                    color: 'var(--status-crit-badge-text)',
                    boxShadow:
                      '0 0 14px color-mix(in srgb, var(--status-crit) 24%, transparent)',
                  }
                : {
                    borderColor: 'var(--status-warn-badge-border)',
                    backgroundColor: 'var(--status-warn-badge-bg)',
                    color: 'var(--status-warn-badge-text)',
                  }
            }
          >
            <span
              className="relative flex h-2 w-2 shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              {primaryAlert.severity === 'critical' && (
                <span
                  className="absolute -inset-[3px] rounded-full opacity-30"
                  style={{ backgroundColor: 'var(--status-crit)' }}
                />
              )}
              <span
                className="relative h-2 w-2 rounded-full"
                style={{
                  backgroundColor:
                    primaryAlert.severity === 'critical'
                      ? 'var(--status-crit)'
                      : 'var(--status-warn)',
                }}
              />
            </span>
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="font-telemetry tabular-nums">{primaryAlert.shortLabel}</span>
            {extraAlertsCount > 0 && (
              <span className="font-telemetry tabular-nums rounded-full bg-black/20 px-1.5 py-0.5 text-[10px] leading-none">
                +{extraAlertsCount}
              </span>
            )}
          </button>
        )}

        {warmupBannerText && !primaryAlert && (
          <div
            data-testid="topbar-warmup-pill"
            role="status"
            aria-live="polite"
            className="topbar-ready-pill"
          >
            <Check className="h-4 w-4 shrink-0" strokeWidth={3} aria-hidden="true" />
            <span className="font-telemetry tabular-nums">{warmupBannerText}</span>
          </div>
        )}

        <div className="flex items-baseline gap-2.5 sm:gap-3">
          <span
            className="font-telemetry tabular-nums text-[32px] font-bold leading-none tracking-tight text-[var(--text-primary)] sm:text-[42px]"
            style={customFontFallbackStyle}
          >
            {timeLabel}
          </span>
        </div>

        <button
          type="button"
          data-testid="topbar-gps-pill"
          data-gps-status={gpsState.status}
          onClick={onToggleGpsMenu}
          aria-expanded={gpsMenuOpen}
          aria-controls={gpsMenuOpen ? 'gps-status-popover' : undefined}
          className="group relative inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[12px] font-semibold tracking-[0.01em] whitespace-nowrap transition-all duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          style={
            isGpsFixed
              ? {
                  borderColor: gpsMenuOpen
                    ? 'var(--obd-ok-dot)'
                    : 'color-mix(in srgb, var(--obd-ok-dot) 34%, var(--obd-ok-border))',
                  background:
                    'linear-gradient(180deg, color-mix(in srgb, var(--obd-ok-bg) 82%, var(--obd-ok-dot) 18%) 0%, var(--obd-ok-bg) 100%)',
                  color:
                    'color-mix(in srgb, var(--obd-ok-text) 78%, var(--text-primary) 22%)',
                  boxShadow: gpsMenuOpen
                    ? 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 0 0 1px color-mix(in srgb, var(--obd-ok-dot) 38%, transparent), 0 4px 12px color-mix(in srgb, var(--obd-ok-dot) 18%, transparent)'
                    : 'inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px rgba(0, 0, 0, 0.18)',
                }
              : isGpsNoPermission
                ? {
                    borderColor: gpsMenuOpen
                      ? 'var(--status-warn)'
                      : 'var(--status-warn-badge-border)',
                    background: 'var(--status-warn-badge-bg)',
                    color: 'var(--status-warn-badge-text)',
                  }
                : {
                    borderColor: gpsMenuOpen
                      ? 'var(--accent)'
                      : 'var(--border-subtle)',
                    background:
                      'linear-gradient(180deg, var(--bg-card) 0%, var(--bg-card-recessed) 100%)',
                    color: 'var(--text-secondary)',
                    boxShadow:
                      'inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 2px 6px rgba(0, 0, 0, 0.14)',
                  }
          }
        >
          <span
            className="relative flex h-2 w-2 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            {(isGpsFixed || isGpsSearching) && (
              <span
                className="absolute -inset-[3px] rounded-full"
                style={{
                  backgroundColor: gpsDotColor,
                  opacity: isGpsSearching ? 0.32 : 0.22,
                }}
              />
            )}
            <span
              className="relative h-2 w-2 rounded-full"
              style={{
                backgroundColor: gpsDotColor,
                boxShadow: isGpsFixed
                  ? '0 0 6px color-mix(in srgb, var(--obd-ok-dot) 80%, transparent)'
                  : undefined,
              }}
            />
          </span>
          <Satellite className="h-3.5 w-3.5 shrink-0 opacity-85" aria-hidden="true" />
          <span className="font-telemetry tabular-nums">{gpsLabel}</span>
        </button>

        <button
          type="button"
          onClick={onToggleEcuMenu}
          aria-expanded={ecuMenuOpen}
          aria-controls="ecu-connection-popover"
          className="group relative inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-4 text-[12px] font-semibold tracking-[0.01em] whitespace-nowrap transition-all duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          style={
            isConnected
              ? {
                  borderColor: ecuMenuOpen
                    ? 'var(--obd-ok-dot)'
                    : 'color-mix(in srgb, var(--obd-ok-dot) 34%, var(--obd-ok-border))',
                  background:
                    'linear-gradient(180deg, color-mix(in srgb, var(--obd-ok-bg) 82%, var(--obd-ok-dot) 18%) 0%, var(--obd-ok-bg) 100%)',
                  color:
                    'color-mix(in srgb, var(--obd-ok-text) 78%, var(--text-primary) 22%)',
                  boxShadow: ecuMenuOpen
                    ? 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 0 0 1px color-mix(in srgb, var(--obd-ok-dot) 38%, transparent), 0 4px 12px color-mix(in srgb, var(--obd-ok-dot) 18%, transparent)'
                    : 'inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px rgba(0, 0, 0, 0.18)',
                }
              : isError
                ? {
                    borderColor: 'var(--status-crit-badge-border)',
                    background: 'var(--status-crit-badge-bg)',
                    color: 'var(--status-crit-badge-text)',
                  }
                : {
                    borderColor: ecuMenuOpen
                      ? 'var(--accent)'
                      : 'var(--border-subtle)',
                    background:
                      'linear-gradient(180deg, var(--bg-card) 0%, var(--bg-card-recessed) 100%)',
                    color: 'var(--text-secondary)',
                    boxShadow:
                      'inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 2px 6px rgba(0, 0, 0, 0.14)',
                  }
          }
        >
          <span
            className="relative flex h-2 w-2 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            {(isConnected || isConnecting) && (
              <span
                className="absolute -inset-[3px] rounded-full"
                style={{
                  backgroundColor: dotColor,
                  opacity: isConnecting ? 0.32 : 0.22,
                }}
              />
            )}
            <span
              className="relative h-2 w-2 rounded-full"
              style={{
                backgroundColor: dotColor,
                boxShadow: isConnected
                  ? '0 0 6px color-mix(in srgb, var(--obd-ok-dot) 80%, transparent)'
                  : undefined,
              }}
            />
          </span>
          <span>{ECU_STATUS_LABEL[ecuStatus]}</span>
        </button>
      </div>
    </header>
  );
});
