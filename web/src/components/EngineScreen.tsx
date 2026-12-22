import { useContext } from 'react';
import { Activity, Droplets, Gauge, Leaf, Thermometer, Wind } from 'lucide-react';
import type { DashboardSettings, TelemetryData } from '../types/dashboard';
import {
  getCoolantStatus,
  getOilStatus,
  toAlertLevel,
} from '../utils/telemetry';
import { DashboardCard } from './ui/DashboardCard';
import { RpmTachometer } from './ui/RpmTachometer';
import { StatusTag } from './ui/StatusTag';
import { EcuAccStandbyContext, EcuLiveDataContext, ThermalGauge } from './ui/ThermalGauge';

interface EngineScreenProps {
  telemetry: TelemetryData;
  settings: DashboardSettings;
}

interface RealisticBarProps {
  ariaLabel: string;
  pct: number;
  activeColor: string;
  glow: boolean;
  tickCount: number;
  majorEvery: number;
  warnStartPct: number;
  critStartPct?: number;
}

function RealisticHorizontalGauge({
  ariaLabel,
  pct,
  activeColor,
  glow,
  tickCount,
  majorEvery,
  warnStartPct,
  critStartPct,
}: RealisticBarProps) {
  const clampedPct = Math.max(0, Math.min(100, pct));

  return (
    <div
      className="relative mt-2 h-[34px] w-full overflow-hidden rounded-xl border border-[var(--border-subtle)]"
      style={{
        background: 'var(--hud-drum-bg)',
        boxShadow: 'var(--hud-drum-shadow)',
      }}
      aria-label={ariaLabel}
    >
      {/* Painted caution & redline zones along upper/lower precision rails */}
      <div
        className="pointer-events-none absolute inset-y-0"
        style={{
          left: `${warnStartPct}%`,
          width: `${(critStartPct ?? 100) - warnStartPct}%`,
          backgroundColor: 'var(--status-warn)',
          opacity: 0.14,
        }}
      />
      <div
        className="pointer-events-none absolute top-0 h-[2.5px]"
        style={{
          left: `${warnStartPct}%`,
          width: `${(critStartPct ?? 100) - warnStartPct}%`,
          backgroundColor: 'var(--status-warn)',
          opacity: 0.72,
        }}
      />
      {critStartPct !== undefined && (
        <>
          <div
            className="pointer-events-none absolute inset-y-0 right-0"
            style={{
              left: `${critStartPct}%`,
              backgroundColor: 'var(--status-crit)',
              opacity: 0.2,
            }}
          />
          <div
            className="pointer-events-none absolute top-0 right-0 h-[2.5px]"
            style={{
              left: `${critStartPct}%`,
              backgroundColor: 'var(--status-crit)',
              opacity: 0.88,
            }}
          />
        </>
      )}

      {/* Ambient trough backlight bloom behind active value */}
      {glow && clampedPct > 1 && (
        <div
          className="pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-200"
          style={{
            width: `${clampedPct}%`,
            background: `linear-gradient(90deg, transparent 0%, color-mix(in srgb, ${activeColor} 16%, transparent) 65%, color-mix(in srgb, ${activeColor} 32%, transparent) 100%)`,
          }}
        />
      )}

      {/* Recessed inner channel containing 3D backlit prism bar */}
      <div className="pointer-events-none absolute inset-x-[3px] top-[7px] bottom-[7px] overflow-hidden rounded-md bg-[var(--rpm-track)]/45">
        {/* 3D illuminated fluid-light bar with vertical cylindrical highlight */}
        <div
          className="relative h-full overflow-hidden rounded-[5px] transition-[width] duration-200"
          style={{
            width: `${clampedPct}%`,
            background: `linear-gradient(180deg, color-mix(in srgb, ${activeColor} 68%, #ffffff) 0%, ${activeColor} 42%, color-mix(in srgb, ${activeColor} 78%, #000000) 100%)`,
            boxShadow: glow
              ? `inset 0 1px 0 rgba(255, 255, 255, 0.42), 0 0 12px color-mix(in srgb, ${activeColor} 55%, transparent)`
              : 'inset 0 1px 0 rgba(255, 255, 255, 0.32)',
          }}
        >
          {/* Fine micro-prism optical grooves across illuminated bar */}
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                'repeating-linear-gradient(90deg, transparent 0px, transparent 8px, rgba(0, 0, 0, 0.22) 8px, rgba(0, 0, 0, 0.22) 9.5px)',
            }}
          />
        </div>
      </div>

      {/* Engraved vernier graduation ticks along top & bottom instrument rails */}
      <div className="pointer-events-none absolute inset-0 z-[8]">
        {Array.from({ length: tickCount - 1 }, (_, i) => {
          const idx = i + 1;
          const posPct = (idx / tickCount) * 100;
          const isMajor = idx % majorEvery === 0;
          const inCrit = critStartPct !== undefined && posPct >= critStartPct;
          const inWarn = !inCrit && posPct >= warnStartPct;
          const tickColor = inCrit
            ? 'var(--status-crit)'
            : inWarn
              ? 'var(--status-warn)'
              : 'var(--text-primary)';

          return (
            <div
              key={idx}
              className="absolute inset-y-0 -translate-x-1/2"
              style={{ left: `${posPct}%` }}
            >
              {/* Top rail notch */}
              <span
                className="block rounded-b-full"
                style={{
                  width: isMajor ? '1.5px' : '1px',
                  height: isMajor ? '7px' : '4px',
                  backgroundColor: tickColor,
                  opacity: isMajor ? 0.55 : 0.25,
                }}
              />
              {/* Bottom rail notch */}
              <span
                className="absolute bottom-0 left-0 block rounded-t-full"
                style={{
                  width: isMajor ? '1.5px' : '1px',
                  height: isMajor ? '7px' : '4px',
                  backgroundColor: tickColor,
                  opacity: isMajor ? 0.55 : 0.25,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Anti-reflective upper instrument glass specular reflection */}
      <div
        className="pointer-events-none absolute inset-0 z-[12]"
        style={{ background: 'var(--hud-glass-sheen)' }}
      />

      {/* Precision dual-layer optical needle assembly */}
      <div
        className="pointer-events-none absolute inset-y-0 z-20 -translate-x-1/2 transition-[left] duration-200"
        style={{ left: `${clampedPct}%` }}
        aria-hidden="true"
      >
        {/* Top beveled micro-chevron */}
        <svg
          viewBox="0 0 12 6"
          className="absolute top-0 left-1/2 h-[6px] w-[12px] -translate-x-1/2"
        >
          <polygon points="1,0 11,0 6,5.8" fill={activeColor} />
          <polygon points="3,0 9,0 6,3.6" fill="#ffffff" fillOpacity="0.48" />
        </svg>

        {/* Outer glowing needle casing */}
        <div
          className="absolute top-[3px] bottom-[3px] left-1/2 w-[3px] -translate-x-1/2 rounded-full"
          style={{
            backgroundColor: activeColor,
            boxShadow: glow
              ? `0 0 2px rgba(15, 23, 42, 0.55), 0 0 9px 1px color-mix(in srgb, ${activeColor} 80%, transparent)`
              : '0 0 2px rgba(15, 23, 42, 0.5)',
          }}
        />

        {/* Razor-sharp luminous white inner filament */}
        <div
          className="absolute top-[4px] bottom-[4px] left-1/2 w-[1px] -translate-x-1/2 rounded-full bg-white/90"
        />

        {/* Bottom micro-pointer anchored to lower bezel */}
        <svg
          viewBox="0 0 10 5"
          className="absolute bottom-0 left-1/2 h-[5px] w-[10px] -translate-x-1/2"
        >
          <polygon points="5,0 9.5,5 0.5,5" fill={activeColor} fillOpacity="0.92" />
        </svg>
      </div>
    </div>
  );
}

export function EngineScreen({ telemetry, settings }: EngineScreenProps) {
  const isEcuLive = useContext(EcuLiveDataContext) ?? true;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;
  const availability = telemetry.availableFields;
  const hasCoolantData =
    isEcuLive &&
    Number.isFinite(telemetry.coolantTempC) &&
    (availability ? Boolean(availability.coolantTempC) : true);
  const hasOilData =
    isEcuLive &&
    Number.isFinite(telemetry.oilTempC) &&
    (availability ? Boolean(availability.oilTempC) : true);
  const hasEcoData =
    isEcuLive &&
    typeof telemetry.ecoActive === 'boolean' &&
    (availability ? Boolean(availability.ecoActive) : true);
  const coolantStatus = hasCoolantData
    ? getCoolantStatus(telemetry.coolantTempC, settings.coolantWarnC)
    : { level: 'normal' as const, label: isAccStandby ? '—' : 'Нет данных' };
  const oilStatus = hasOilData
    ? getOilStatus(telemetry.oilTempC)
    : {
        level: 'normal' as const,
        label: isAccStandby ? '—' : isEcuLive ? 'Нет данных ЭБУ' : 'Нет данных',
      };

  const pid = (code: string) => (settings.showPidCodes ? ` (${code})` : '');

  const speedNumClass =
    settings.scalePreset === 'large'
      ? 'text-[clamp(6.8rem,12vw,9.8rem)]'
      : settings.scalePreset === 'compact'
        ? 'text-[clamp(5.4rem,9.5vw,7.8rem)]'
        : 'text-[clamp(6.4rem,11.2vw,9.2rem)]';

  const mapMax = 105;
  const hasRpm = Number.isFinite(telemetry.rpm);
  const safeRpm = hasRpm ? telemetry.rpm : 0;

  const hasMap =
    isEcuLive &&
    Number.isFinite(telemetry.mapKpa) &&
    (availability ? Boolean(availability.mapKpa) : true);
  const safeMapKpa = hasMap ? telemetry.mapKpa : 0;
  const mapPct = hasMap ? Math.max(0, Math.min(100, (safeMapKpa / mapMax) * 100)) : 0;
  const mapColor = !hasMap
    ? 'var(--text-muted)'
    : safeMapKpa >= 92
      ? 'var(--status-warn)'
      : 'var(--accent)';
  const displayMap = hasMap ? Math.round(safeMapKpa) : '—';

  const hasLoad =
    isEcuLive &&
    Number.isFinite(telemetry.engineLoadPct) &&
    (availability ? Boolean(availability.engineLoadPct) : true);
  const safeLoadPct = hasLoad ? telemetry.engineLoadPct : 0;
  const loadPct = hasLoad ? Math.max(0, Math.min(100, safeLoadPct)) : 0;
  const loadColor = !hasLoad
    ? 'var(--text-muted)'
    : loadPct >= 90
      ? 'var(--status-crit)'
      : loadPct >= 80
        ? 'var(--status-warn)'
        : 'var(--status-ok)';
  const displayLoad = hasLoad ? Math.round(safeLoadPct) : '—';

  return (
    <div className="flex h-full flex-col gap-4 [@media(max-height:640px)]:gap-2.5">
      {/* Row 1: RPM + Tachometer & ECO / MAP / LOAD */}
      <div className="grid flex-[1.15] grid-cols-1 gap-4 [@media(max-height:640px)]:gap-2.5 lg:grid-cols-[1.34fr_1fr]">
        <DashboardCard
          icon={<Gauge className="h-4 w-4" />}
          title="ОБОРОТЫ ДВИГАТЕЛЯ"
          headerRight={
            <span className="font-ui text-xs font-normal text-[var(--text-secondary)] opacity-85">
              об/мин
            </span>
          }
          bodyClassName="pt-2 pb-2"
        >
          <RpmTachometer
            rpm={safeRpm}
            glow={settings.rpmGlow}
            numberClassName={`${speedNumClass} leading-[0.88] tracking-[-0.03em]`}
          />
        </DashboardCard>

        <DashboardCard
          icon={<Leaf className="h-4 w-4" />}
          title="ЭКО · MAP / НАГРУЗКА"
          headerRight={
            <StatusTag
              level={hasEcoData && telemetry.ecoActive ? 'normal' : 'neutral'}
              label={
                !hasEcoData
                  ? isAccStandby
                    ? '—'
                    : 'Нет данных'
                  : telemetry.ecoActive
                    ? 'ВКЛ'
                    : 'ВЫКЛ'
              }
              icon="none"
              variant="capsule"
            />
          }
          bodyClassName="justify-center pt-2.5 pb-1.5 [@media(max-height:640px)]:pt-2"
        >
          <div className="flex flex-1 flex-col justify-evenly gap-3">
            {/* Realistic horizontal indicator 1: Intake MAP */}
            <div className="flex flex-col">
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.04em] text-[var(--text-secondary)]">
                  <Wind
                    className="h-4 w-4 shrink-0 transition-colors"
                    style={{ color: mapColor }}
                    aria-hidden="true"
                  />
                  <span className="truncate">ВПУСК MAP{pid('010B')}</span>
                </div>
                <div className="flex items-baseline">
                  <span
                    data-testid="engine-map-value"
                    className="font-telemetry text-[clamp(2.35rem,3.4vw,3.05rem)] font-semibold leading-[0.9] tracking-[-0.02em] transition-colors duration-200"
                    style={{
                      color: !hasMap
                        ? 'var(--text-muted)'
                        : safeMapKpa >= 92
                          ? mapColor
                          : 'var(--text-primary)',
                    }}
                  >
                    {displayMap}
                  </span>
                  <span className="font-ui w-9 shrink-0 text-right text-sm font-normal text-[var(--text-secondary)] opacity-85">
                    кПа
                  </span>
                </div>
              </div>

              <RealisticHorizontalGauge
                ariaLabel={
                  hasMap
                    ? `Впуск MAP: ${displayMap} кПа`
                    : isAccStandby
                      ? 'Впуск MAP: —'
                      : 'Впуск MAP: нет данных'
                }
                pct={mapPct}
                activeColor={mapColor}
                glow={settings.rpmGlow}
                tickCount={15}
                majorEvery={5}
                warnStartPct={(90 / mapMax) * 100}
              />

              {/* Scale ticks aligned with engraved major notches */}
              <div className="mt-1 flex items-center justify-between text-[10px] font-medium leading-none text-[var(--text-muted)]">
                <span className="font-telemetry">0</span>
                <span className="font-telemetry">35</span>
                <span className="font-telemetry">70</span>
                <span className="font-telemetry text-[var(--status-warn)]">105</span>
              </div>
            </div>

            {/* Realistic horizontal indicator 2: Engine Load */}
            <div className="flex flex-col">
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.04em] text-[var(--text-secondary)]">
                  <Activity
                    className="h-4 w-4 shrink-0 transition-colors"
                    style={{ color: loadColor }}
                    aria-hidden="true"
                  />
                  <span className="truncate">НАГРУЗКА{pid('0104')}</span>
                </div>
                <div className="flex items-baseline">
                  <span
                    data-testid="engine-load-value"
                    className="font-telemetry text-[clamp(2.35rem,3.4vw,3.05rem)] font-semibold leading-[0.9] tracking-[-0.02em] transition-colors duration-200"
                    style={{
                      color: !hasLoad
                        ? 'var(--text-muted)'
                        : loadPct >= 80
                          ? loadColor
                          : 'var(--text-primary)',
                    }}
                  >
                    {displayLoad}
                  </span>
                  <span className="font-ui w-9 shrink-0 text-right text-sm font-normal text-[var(--text-secondary)] opacity-85">
                    %
                  </span>
                </div>
              </div>

              <RealisticHorizontalGauge
                ariaLabel={
                  hasLoad
                    ? `Нагрузка двигателя: ${displayLoad}%`
                    : isAccStandby
                      ? 'Нагрузка двигателя: —'
                      : 'Нагрузка двигателя: нет данных'
                }
                pct={loadPct}
                activeColor={loadColor}
                glow={settings.rpmGlow}
                tickCount={20}
                majorEvery={5}
                warnStartPct={80}
                critStartPct={90}
              />

              {/* Scale ticks aligned with engraved major notches */}
              <div className="mt-1 flex items-center justify-between text-[10px] font-medium leading-none text-[var(--text-muted)]">
                <span className="font-telemetry">0</span>
                <span className="font-telemetry">25</span>
                <span className="font-telemetry">50</span>
                <span className="font-telemetry">75</span>
                <span className="font-telemetry text-[var(--status-crit)]">100</span>
              </div>
            </div>
          </div>
        </DashboardCard>
      </div>

      {/* Row 2: Coolant & Engine Oil CVVT in Trend style matching Home */}
      <div className="grid flex-1 grid-cols-1 gap-4 [@media(max-height:640px)]:gap-2.5 md:grid-cols-2">
        <DashboardCard
          icon={<Thermometer className="h-4 w-4" />}
          title={`ТЕМПЕРАТУРА ОЖ${pid('0105')}`}
          alertLevel={hasCoolantData ? toAlertLevel(coolantStatus.level) : undefined}
          headerRight={
            <StatusTag
              level={hasCoolantData ? coolantStatus.level : 'neutral'}
              label={coolantStatus.label}
              icon={hasCoolantData ? 'auto' : 'none'}
              variant="capsule"
            />
          }
          bodyClassName="pt-3 pb-2 [@media(max-height:640px)]:pt-2 [@media(max-height:640px)]:pb-1.5"
        >
          <ThermalGauge
            kind="coolant"
            tempC={telemetry.coolantTempC}
            warnC={settings.coolantWarnC}
            level={coolantStatus.level}
            hasData={hasCoolantData}
            styleVariant="column-trend"
            glow={settings.rpmGlow}
            numberClassName={speedNumClass}
            scalePreset={settings.scalePreset}
          />
        </DashboardCard>

        <DashboardCard
          icon={<Droplets className="h-4 w-4" />}
          title={`ТЕМПЕРАТУРА МАСЛА ДВС${pid('2101[36]')}`}
          alertLevel={hasOilData ? toAlertLevel(oilStatus.level) : undefined}
          headerRight={
            <StatusTag
              level={hasOilData ? oilStatus.level : 'neutral'}
              label={oilStatus.label}
              icon={hasOilData ? 'auto' : 'none'}
              variant="capsule"
            />
          }
          bodyClassName="pt-3 pb-2 [@media(max-height:640px)]:pt-2 [@media(max-height:640px)]:pb-1.5"
        >
          <ThermalGauge
            kind="oil"
            tempC={telemetry.oilTempC}
            warnC={112}
            level={oilStatus.level}
            hasData={hasOilData}
            styleVariant="column-trend"
            glow={settings.rpmGlow}
            numberClassName={speedNumClass}
            scalePreset={settings.scalePreset}
          />
        </DashboardCard>
      </div>
    </div>
  );
}
