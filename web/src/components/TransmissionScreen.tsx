import { useContext } from 'react';
import type { DashboardSettings, TelemetryData } from '../types/dashboard';
import { EcuLiveDataContext } from './ui/ThermalGauge';
import { AtfTemperatureCard } from './transmission/AtfTemperatureCard';
import { GearWellCard } from './transmission/GearWellCard';
import { SelectorCard } from './transmission/SelectorCard';
import { TorqueConverterCard } from './transmission/TorqueConverterCard';
import {
  useResolvedIsDark,
  useTransmissionHistory,
} from './transmission/useTransmissionMotion';
import './transmission/transmission.css';

interface TransmissionScreenProps {
  telemetry: TelemetryData;
  settings: DashboardSettings;
}

export function TransmissionScreen({
  telemetry,
  settings,
}: TransmissionScreenProps) {
  const isDark = useResolvedIsDark(settings.themeMode);
  const isEcuLive = useContext(EcuLiveDataContext) ?? true;
  const availability = telemetry.availableFields;
  const hasAtfData =
    isEcuLive &&
    Number.isFinite(telemetry.atfTempC) &&
    (availability ? Boolean(availability.atfTempC) : true);
  const hasTccData =
    isEcuLive &&
    Number.isFinite(telemetry.tccSlipRpm) &&
    (availability ? Boolean(availability.tcc) : true);
  const hasRpmData =
    Number.isFinite(telemetry.rpm) &&
    (availability ? Boolean(availability.rpm) : true);
  const hasSelectorData = isEcuLive;

  const history = useTransmissionHistory(telemetry, hasAtfData, hasTccData);
  const pid = (code: string) => (settings.showPidCodes ? `(${code})` : '');

  return (
    <div
      data-testid="transmission-screen"
      className="flex h-full min-h-0 flex-col gap-3.5 [@media(max-height:640px)]:gap-2 [@media(max-height:640px)]:[&_.tx-card-header]:py-1.5"
    >
      {/* Row 1: Gear Well, 3D Selector Gate, Torque Converter (GDT) */}
      <div className="grid min-h-0 flex-[1.12] grid-cols-1 gap-3.5 lg:grid-cols-[0.86fr_1.06fr_1.16fr] [@media(max-height:640px)]:flex-[1.06] [@media(max-height:640px)]:gap-2">
        <GearWellCard
          selector={telemetry.selector}
          gear={telemetry.gear}
          hasData={hasSelectorData}
          isDark={isDark}
          glowEnabled={settings.rpmGlow}
        />

        <SelectorCard
          selector={telemetry.selector}
          pidSuffix={pid('21A0[22]')}
          hasData={hasSelectorData}
          isDark={isDark}
          glowEnabled={settings.rpmGlow}
        />

        <TorqueConverterCard
          tccSlipRpm={telemetry.tccSlipRpm}
          tccLocked={telemetry.tccLocked}
          rpm={telemetry.rpm}
          slipHistory={history.slipPoints}
          hasData={hasTccData}
          hasRpmData={hasRpmData}
          isDark={isDark}
          glowEnabled={settings.rpmGlow}
        />
      </div>

      {/* Row 2: Full-Width ATF Temperature with Curved Arc, 15m Trend & Cutaway Schematic */}
      <AtfTemperatureCard
        atfTempC={telemetry.atfTempC}
        atfWarnC={settings.atfWarnC}
        tccLocked={telemetry.tccLocked}
        atfHistory={history.atfPoints}
        atfMinC={history.atfMinC}
        atfMaxC={history.atfMaxC}
        hasData={hasAtfData}
        pidSuffix={pid('7E1 · 21A0[15]')}
        isDark={isDark}
        glowEnabled={settings.rpmGlow}
      />
    </div>
  );
}
