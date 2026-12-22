import { useContext } from 'react';
import {
  Activity,
  Cog,
  Gauge,
  SlidersHorizontal,
  Thermometer,
} from 'lucide-react';
import type { DashboardSettings, TelemetryData } from '../types/dashboard';
import {
  getAtfStatus,
  getCoolantStatus,
  getGearModeTone,
  toAlertLevel,
} from '../utils/telemetry';
import type { CameraAlertLevel } from '../utils/cameraBridge';
import { DashboardCard } from './ui/DashboardCard';
import { GearIndicator } from './ui/GearIndicator';
import { OverspeedCardFill } from './ui/OverspeedCardFill';
import { RpmTachometer } from './ui/RpmTachometer';
import { SpeedometerCard } from './ui/SpeedometerCard';
import { StatusTag } from './ui/StatusTag';
import { EcuAccStandbyContext, EcuLiveDataContext, ThermalGauge } from './ui/ThermalGauge';

interface HomeScreenProps {
  telemetry: TelemetryData;
  settings: DashboardSettings;
  cameraLevel?: CameraAlertLevel;
  cameraExcessKmh?: number;
}

export function HomeScreen({
  telemetry,
  settings,
  cameraLevel = 'none',
  cameraExcessKmh = 0,
}: HomeScreenProps) {
  const isEcuLive = useContext(EcuLiveDataContext) ?? true;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;
  const emptyLabel = isAccStandby ? '—' : 'Нет данных';
  const hasCoolantData = isEcuLive && Number.isFinite(telemetry.coolantTempC);
  const hasAtfData = isEcuLive && Number.isFinite(telemetry.atfTempC);
  const hasSelectorData = isEcuLive;
  const coolantStatus = hasCoolantData
    ? getCoolantStatus(telemetry.coolantTempC, settings.coolantWarnC)
    : { level: 'normal' as const, label: emptyLabel };
  const atfStatus = hasAtfData
    ? getAtfStatus(telemetry.atfTempC, settings.atfWarnC)
    : { level: 'normal' as const, label: emptyLabel };
  const gearTone = hasSelectorData ? getGearModeTone(telemetry.selector) : null;

  const speedNumClass =
    settings.scalePreset === 'large'
      ? 'text-[clamp(6.8rem,12vw,9.8rem)]'
      : settings.scalePreset === 'compact'
        ? 'text-[clamp(5.4rem,9.5vw,7.8rem)]'
        : 'text-[clamp(6.4rem,11.2vw,9.2rem)]';

  const bigNumClass =
    settings.scalePreset === 'large'
      ? 'text-[clamp(3.6rem,5.6vw,5.4rem)]'
      : settings.scalePreset === 'compact'
        ? 'text-[clamp(2.75rem,4.2vw,4rem)]'
        : 'text-[clamp(3.25rem,5vw,4.75rem)]';

  return (
    <div className="flex h-full flex-col gap-4 [@media(max-height:640px)]:gap-2.5">
      {/* Row 1: Speed, RPM + Tachometer, Gear */}
      <div className="grid flex-[1.15] grid-cols-1 gap-4 [@media(max-height:640px)]:gap-2.5 lg:grid-cols-[1.1fr_1.5fr_0.86fr]">
        <DashboardCard
          icon={<Gauge className="h-4 w-4" />}
          title="СКОРОСТЬ"
          backdrop={
            <OverspeedCardFill level={cameraLevel} excessKmh={cameraExcessKmh} />
          }
          headerRight={
            <span className="font-ui text-xs font-normal text-[var(--text-secondary)] opacity-85">
              км/ч
            </span>
          }
          bodyClassName="pt-2 pb-2"
        >
          <SpeedometerCard
            speedKmh={telemetry.speedKmh}
            glow={settings.rpmGlow}
            numberClassName={speedNumClass}
          />
        </DashboardCard>

        <DashboardCard
          icon={<Activity className="h-4 w-4" />}
          title="ОБОРОТЫ ДВИГАТЕЛЯ"
          headerRight={
            <span className="font-ui text-xs font-normal text-[var(--text-secondary)] opacity-85">
              об/мин
            </span>
          }
          bodyClassName="pt-3 pb-2 [@media(max-height:640px)]:pt-2"
        >
          <RpmTachometer
            rpm={telemetry.rpm}
            glow={settings.rpmGlow}
            numberClassName={bigNumClass}
          />
        </DashboardCard>

        <DashboardCard
          icon={<SlidersHorizontal className="h-4 w-4" />}
          title="ПЕРЕДАЧА"
          alertLevel={hasSelectorData && telemetry.selector === 'R' ? 'critical' : undefined}
          headerRight={
            <span
              className="font-telemetry inline-flex h-5 min-w-[22px] items-center justify-center rounded-md border px-1.5 text-[11px] font-bold leading-none transition-colors"
              style={
                gearTone
                  ? {
                      borderColor: gearTone.borderColor,
                      backgroundColor: gearTone.softBg,
                      color: gearTone.colorVar,
                    }
                  : {
                      borderColor: 'var(--border-divider)',
                      backgroundColor: 'var(--bg-card-recessed)',
                      color: 'var(--text-muted)',
                    }
              }
            >
              {hasSelectorData ? telemetry.selector : '—'}
            </span>
          }
          bodyClassName="pt-2 pb-2"
        >
          <GearIndicator
            selector={telemetry.selector}
            gear={telemetry.gear}
            hasData={hasSelectorData}
            glow={settings.rpmGlow}
            numberClassName={speedNumClass}
          />
        </DashboardCard>
      </div>

      {/* Row 2: Coolant & ATF temperatures */}
      <div className="grid flex-1 grid-cols-1 gap-4 [@media(max-height:640px)]:gap-2.5 md:grid-cols-2">
        <DashboardCard
          icon={<Thermometer className="h-4 w-4" />}
          title="ТЕМПЕРАТУРА ОЖ"
          alertLevel={hasCoolantData ? toAlertLevel(coolantStatus.level) : undefined}
          headerRight={
            <StatusTag
              level={coolantStatus.level}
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
            styleVariant="column-trend"
            glow={settings.rpmGlow}
            numberClassName={speedNumClass}
            scalePreset={settings.scalePreset}
          />
        </DashboardCard>

        <DashboardCard
          icon={<Cog className="h-4 w-4" />}
          title="ТЕМПЕРАТУРА АКПП"
          alertLevel={hasAtfData ? toAlertLevel(atfStatus.level) : undefined}
          headerRight={
            <StatusTag
              level={atfStatus.level}
              label={atfStatus.label}
              icon={hasAtfData ? 'auto' : 'none'}
              variant="capsule"
            />
          }
          bodyClassName="pt-3 pb-2 [@media(max-height:640px)]:pt-2 [@media(max-height:640px)]:pb-1.5"
        >
          <ThermalGauge
            kind="atf"
            tempC={telemetry.atfTempC}
            warnC={settings.atfWarnC}
            level={atfStatus.level}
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
