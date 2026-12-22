import { memo, useContext, type CSSProperties, type ReactNode } from 'react';
import type { DashboardSettings, TelemetryData } from '../types/dashboard';
import { EcuAccStandbyContext, EcuLiveDataContext } from './ui/ThermalGauge';
import {
  getFuelTrimStatus,
  getMixtureDiagnosis,
  isClosedLoopStatus,
  isOpenLoopStatus,
} from '../utils/fuelDiagnostics';
import {
  FuelTrimGraph,
  getTrimGraphYMax,
  type TrimGraphAccentLevel,
} from './fuel/FuelTrimGraph';
import './fuel/fuelScreen.css';

export interface FuelScreenProps {
  telemetry: TelemetryData;
  settings: DashboardSettings;
  resolvedTheme?: 'dark' | 'light';
  stftHistory?: readonly number[];
  ltftHistory?: readonly number[];
}

type ColorLevel = 'ok' | 'warn' | 'crit' | 'cyan' | 'neutral';

const EMPTY_HISTORY: readonly number[] = [];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatSigned(value: number): string {
  const sign = value > 0.05 ? '+' : value < -0.05 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(1)}`;
}

function levelToColorVar(level: ColorLevel): string {
  if (level === 'crit') return 'var(--fuel-ruby)';
  if (level === 'warn') return 'var(--fuel-amber)';
  if (level === 'ok') return 'var(--fuel-emerald)';
  if (level === 'cyan') return 'var(--fuel-cyan)';
  return 'var(--fuel-muted)';
}

function bipolarFillStyle(val: number | null): CSSProperties {
  if (val === null || !Number.isFinite(val)) {
    return { left: '50%', width: '0%' };
  }
  const col = levelToColorVar(getFuelTrimStatus(val).level);
  const clamped = clamp(val, -25, 25);
  const pct = ((clamped + 25) / 50) * 100;
  if (clamped >= 0) {
    return {
      left: '50%',
      width: `${Math.max(0, pct - 50).toFixed(1)}%`,
      background: `linear-gradient(90deg, color-mix(in srgb, ${col} 45%, transparent) 0%, ${col} 100%)`,
    };
  }
  return {
    left: `${pct.toFixed(1)}%`,
    width: `${Math.max(0, 50 - pct).toFixed(1)}%`,
    background: `linear-gradient(270deg, color-mix(in srgb, ${col} 45%, transparent) 0%, ${col} 100%)`,
  };
}

function bipolarPinStyle(val: number | null): CSSProperties {
  if (val === null || !Number.isFinite(val)) {
    return { opacity: 0 };
  }
  const clamped = clamp(val, -25, 25);
  const pct = ((clamped + 25) / 50) * 100;
  return { opacity: 1, left: `${pct.toFixed(1)}%` };
}

function HeroValue({ value, color }: { value: number | null; color: string }): ReactNode {
  return (
    <div className="fuel-hero-val fuel-tabular" style={{ color }}>
      {value === null ? (
        '—'
      ) : (
        <>
          {formatSigned(value)}
          <span className="fuel-hero-unit">%</span>
        </>
      )}
    </div>
  );
}

export const FuelScreen = memo(function FuelScreen({
  telemetry,
  settings,
  resolvedTheme,
  stftHistory = EMPTY_HISTORY,
  ltftHistory = EMPTY_HISTORY,
}: FuelScreenProps) {
  const liveContext = useContext(EcuLiveDataContext);
  const isEcuLive = liveContext ?? false;
  const isAccStandby = useContext(EcuAccStandbyContext) === true;
  const emptyLabel = isAccStandby ? '—' : 'Нет данных';
  const isLight = resolvedTheme === 'light';
  const glowEnabled = settings?.rpmGlow ?? true;
  const showPid = Boolean(settings?.showPidCodes);
  const availability = telemetry.availableFields;
  const fieldAvailable = (key: keyof NonNullable<typeof availability>): boolean =>
    availability ? Boolean(availability[key]) : true;

  const hasStft =
    isEcuLive && isFiniteNumber(telemetry.stftPct) && fieldAvailable('stftPct');
  const hasLtft =
    isEcuLive && isFiniteNumber(telemetry.ltftPct) && fieldAvailable('ltftPct');
  const hasIat =
    isEcuLive &&
    isFiniteNumber(telemetry.intakeAirTempC) &&
    fieldAvailable('intakeAirTempC');
  const hasMap =
    isEcuLive && isFiniteNumber(telemetry.mapKpa) && fieldAvailable('mapKpa');
  const hasRpm =
    isFiniteNumber(telemetry.rpm) && fieldAvailable('rpm');
  const hasFuelStatus =
    isEcuLive &&
    telemetry.fuelSystemStatus !== null &&
    fieldAvailable('fuelSystemStatus');

  const stft: number | null = hasStft ? telemetry.stftPct : null;
  const ltft: number | null = hasLtft ? telemetry.ltftPct : null;
  const map: number | null = hasMap && telemetry.mapKpa !== null
    ? Math.round(telemetry.mapKpa)
    : null;
  const iat: number | null = hasIat && telemetry.intakeAirTempC !== null
    ? Math.round(telemetry.intakeAirTempC)
    : null;

  const loopMode: 'none' | 'unknown' | 'open' | 'closed' = !isEcuLive
    ? 'none'
    : !hasFuelStatus
      ? 'unknown'
      : isOpenLoopStatus(telemetry.fuelSystemStatus)
        ? 'open'
        : isClosedLoopStatus(telemetry.fuelSystemStatus)
          ? 'closed'
          : 'unknown';
  const isOpenLoop = loopMode === 'open';

  const stftStatus = getFuelTrimStatus(stft);
  const ltftStatus = getFuelTrimStatus(ltft);
  const stftLevel: ColorLevel =
    stft === null ? 'neutral' : isOpenLoop ? 'cyan' : stftStatus.level;
  const ltftLevel: ColorLevel = ltft === null ? 'neutral' : ltftStatus.level;

  const stftColor = stftLevel === 'neutral' ? 'var(--fuel-muted)' : levelToColorVar(stftLevel);
  const ltftColor = ltftLevel === 'neutral' ? 'var(--fuel-muted)' : levelToColorVar(ltftLevel);

  const stftBadgeText = stft === null
    ? emptyLabel
    : isOpenLoop
      ? 'Open Loop'
      : 'Лямбда активна';
  const stftBadgeClass = stft === null ? 'neutral' : stftLevel;

  const ltftBadgeText = ltft === null ? emptyLabel : ltftStatus.label;
  const ltftBadgeClass = ltft === null ? 'neutral' : ltftStatus.level;

  const stftMinMax = stftHistory.length
    ? `min ${formatSigned(Math.min(...stftHistory))} · max ${formatSigned(Math.max(...stftHistory))}`
    : 'min — · max —';

  const diag = getMixtureDiagnosis({
    stftPct: stft,
    ltftPct: ltft,
    fuelSystemStatus: isEcuLive && hasFuelStatus ? telemetry.fuelSystemStatus : null,
    rpm: hasRpm ? telemetry.rpm : null,
    mapKpa: hasMap ? telemetry.mapKpa : null,
    isLive: isEcuLive,
  });

  const diagBadge = isAccStandby ? '—' : diag.badge;
  const diagTitle = isAccStandby ? '—' : diag.title;
  const diagDesc = isAccStandby ? '' : diag.desc;

  const sum =
    stft !== null && ltft !== null ? Number((stft + ltft).toFixed(1)) : null;
  const sumColor =
    sum === null
      ? 'var(--fuel-muted)'
      : diag.level === 'cyan'
        ? 'var(--fuel-cyan)'
        : levelToColorVar(diag.level);

  const stftGraphAccent: TrimGraphAccentLevel =
    stftLevel === 'cyan' ? 'ok' : stftLevel;
  const ltftGraphAccent: TrimGraphAccentLevel = ltftLevel;
  const stftYMax = getTrimGraphYMax(stftHistory);
  const ltftYMax = getTrimGraphYMax(ltftHistory);

  const rpmText = hasRpm && telemetry.rpm !== null
    ? `${Math.round(telemetry.rpm).toLocaleString('ru-RU')} об/мин`
    : '— об/мин';

  let loopBadgeClass: ColorLevel = 'neutral';
  let loopBadgeText = isAccStandby ? '—' : 'Нет данных';
  let loopDotClass = 'offline';
  let loopTitle = isAccStandby ? '—' : 'Статус контура недоступен';
  let loopSub = isAccStandby ? '' : 'Подключите адаптер ELM327';
  if (isEcuLive && loopMode === 'open') {
    loopBadgeClass = 'cyan';
    loopBadgeText = 'Open Loop';
    loopDotClass = 'open-loop';
    loopTitle = 'Разомкнутый контур (Open Loop)';
    loopSub = 'Прогрев ДВС или полная нагрузка · STFT на паузе';
  } else if (isEcuLive && loopMode === 'closed') {
    const closedFault = telemetry.fuelSystemStatus === 'closed_fault';
    loopBadgeClass = closedFault ? 'warn' : 'ok';
    loopBadgeText = closedFault ? 'Closed · сбой' : 'Closed Loop';
    loopDotClass = closedFault ? 'warn' : '';
    loopTitle = closedFault
      ? 'Замкнутый контур со сбоем (Closed Loop)'
      : 'Замкнутый контур (Closed Loop)';
    loopSub = closedFault
      ? 'ЭБУ видит неисправность цепи регулирования смеси'
      : 'Смесь регулируется по 1-му датчику кислорода';
  } else if (isEcuLive) {
    loopTitle = 'Статус контура неизвестен';
    loopSub = 'Ожидание PID 0103 от ЭБУ';
  }

  const mapNote = map === null
    ? emptyLabel
    : map > 70
      ? 'Нагрузка'
      : map < 40
        ? 'Разрежение ОК'
        : 'Среднее';
  const mapCol = map !== null && map > 75 ? 'var(--fuel-amber)' : 'var(--accent)';
  const mapWidth = map === null
    ? '0%'
    : `${clamp(((map - 15) / 90) * 100, 6, 100).toFixed(0)}%`;
  const mapBarBackground = map === null
    ? undefined
    : `linear-gradient(90deg, color-mix(in srgb, ${mapCol} 50%, transparent) 0%, ${mapCol} 100%)`;

  const iatText = iat === null ? null : iat < 0 ? `−${Math.abs(iat)}` : String(iat);
  const iatNote = iat === null
    ? emptyLabel
    : iat < 0
      ? 'Мороз'
      : iat >= 45
        ? 'Жаркий впуск'
        : 'Норма впуска';
  const iatCol = iat === null
    ? 'var(--accent)'
    : iat < 0
      ? 'var(--fuel-cyan)'
      : iat >= 45
        ? 'var(--fuel-amber)'
        : 'var(--fuel-emerald)';
  const iatWidth = iat === null
    ? '0%'
    : `${clamp(((iat + 25) / 95) * 100, 6, 100).toFixed(0)}%`;
  const iatBarBackground = iat === null
    ? undefined
    : `linear-gradient(90deg, color-mix(in srgb, ${iatCol} 50%, transparent) 0%, ${iatCol} 100%)`;

  return (
    <div
      className="fuel-screen"
      data-glow={glowEnabled ? 'true' : 'false'}
      aria-label="Топливные коррекции и впуск"
    >
      <section className="fuel-top-row">
        <article className="fuel-card">
          <header className="fuel-card-header">
            <div className="fuel-card-title-wrap">
              <svg
                className="fuel-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
              </svg>
              <h2 className="fuel-card-title">STFT · Краткосрочная</h2>
              {showPid && <span className="fuel-pid-tag fuel-tabular">(0106)</span>}
            </div>
            <span className={`fuel-status-pill ${stftBadgeClass}`}>{stftBadgeText}</span>
          </header>

          <div className="fuel-trim-body">
            <div className="fuel-trim-upper">
              <div className="fuel-hero-col">
                <HeroValue value={stft} color={stftColor} />
                <div className="fuel-hero-sub">Мгновенная коррекция по 1-му ДК</div>
                <div className="fuel-minmax-row fuel-tabular">{stftMinMax}</div>
              </div>

              <div className="fuel-graph-recess">
                <div className="fuel-graph-head">
                  <span className="fuel-graph-title">Осциллограмма 60 с · O₂</span>
                  <span className="fuel-graph-chip fuel-tabular">
                    ±{stftYMax} % · норма ±5 %
                  </span>
                </div>
                <FuelTrimGraph
                  history={stftHistory}
                  accentLevel={stftGraphAccent}
                  isLight={isLight}
                  glowEnabled={glowEnabled}
                  ariaLabel="График STFT за 60 секунд"
                  emptyLabel={isAccStandby ? '—' : 'Нет данных ЭБУ'}
                />
              </div>
            </div>

            <div className="fuel-bipolar-block">
              <div className="fuel-bar-shell">
                <div className="fuel-bar-inner">
                  <div className="fuel-bipolar-safe" />
                  <div className="fuel-bipolar-fill" style={bipolarFillStyle(stft)} />
                  <div className="fuel-bar-segments" />
                </div>
                <div className="fuel-bipolar-zero" />
                <div className="fuel-bipolar-pin" style={bipolarPinStyle(stft)} />
              </div>
              <div className="fuel-bipolar-labels fuel-tabular">
                <span className="fuel-l">−25% (Богатая)</span>
                <span style={{ left: '40%' }}>−5%</span>
                <span style={{ left: '50%' }}>0%</span>
                <span style={{ left: '60%' }}>+5%</span>
                <span className="fuel-r">+25% (Бедная)</span>
              </div>
            </div>
          </div>
        </article>

        <article className="fuel-card">
          <header className="fuel-card-header">
            <div className="fuel-card-title-wrap">
              <svg
                className="fuel-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
              </svg>
              <h2 className="fuel-card-title">LTFT · Долговременная</h2>
              {showPid && <span className="fuel-pid-tag fuel-tabular">(0107)</span>}
            </div>
            <span className={`fuel-status-pill ${ltftBadgeClass}`}>{ltftBadgeText}</span>
          </header>

          <div className="fuel-trim-body">
            <div className="fuel-trim-upper">
              <div className="fuel-hero-col">
                <HeroValue value={ltft} color={ltftColor} />
                <div className="fuel-hero-sub">Накопленная адаптация топливной карты</div>
                <div className="fuel-minmax-row fuel-tabular">Коридор нормы: ±5 %</div>
              </div>

              <div className="fuel-graph-recess">
                <div className="fuel-graph-head">
                  <span className="fuel-graph-title">Тренд адаптации 60 с</span>
                  <span className="fuel-graph-chip fuel-tabular">
                    ±{ltftYMax} % · норма ±5 %
                  </span>
                </div>
                <FuelTrimGraph
                  history={ltftHistory}
                  accentLevel={ltftGraphAccent}
                  isLight={isLight}
                  glowEnabled={glowEnabled}
                  ariaLabel="График LTFT за 60 секунд"
                  emptyLabel={isAccStandby ? '—' : 'Нет данных ЭБУ'}
                />
              </div>
            </div>

            <div className="fuel-bipolar-block">
              <div className="fuel-bar-shell">
                <div className="fuel-bar-inner">
                  <div className="fuel-bipolar-safe" />
                  <div className="fuel-bipolar-fill" style={bipolarFillStyle(ltft)} />
                  <div className="fuel-bar-segments" />
                </div>
                <div className="fuel-bipolar-zero" />
                <div className="fuel-bipolar-pin" style={bipolarPinStyle(ltft)} />
              </div>
              <div className="fuel-bipolar-labels fuel-tabular">
                <span className="fuel-l">−25%</span>
                <span style={{ left: '30%' }}>−10%</span>
                <span style={{ left: '50%' }}>0%</span>
                <span style={{ left: '70%' }}>+10%</span>
                <span className="fuel-r">+25%</span>
              </div>
            </div>
          </div>
        </article>
      </section>

      <section className="fuel-bottom-row">
        <article className="fuel-card">
          <header className="fuel-card-header">
            <div className="fuel-card-title-wrap">
              <svg
                className="fuel-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v18" />
                <path d="M5 7h14" />
                <path d="M3 13l2-6 2 6a3 3 0 0 1-4 0z" />
                <path d="M17 13l2-6 2 6a3 3 0 0 1-4 0z" />
              </svg>
              <h2 className="fuel-card-title">Баланс смеси · STFT + LTFT</h2>
            </div>
            <span className={`fuel-status-pill ${diag.level}`}>{diagBadge}</span>
          </header>

          <div className="fuel-balance-body">
            <div className="fuel-balance-top">
              <div className="fuel-sum-readout">
                <span className="fuel-sum-sigma">Σ</span>
                <span
                  className="fuel-sum-number fuel-tabular"
                  style={{ color: sumColor }}
                >
                  {sum === null ? (
                    '—'
                  ) : (
                    <>
                      {formatSigned(sum)}
                      <span className="fuel-hero-unit">%</span>
                    </>
                  )}
                </span>
              </div>

              <div className="fuel-corridor-pills fuel-tabular">
                <div className="fuel-corridor-chip">
                  <strong style={{ color: 'var(--fuel-emerald)' }}>±5 %</strong>
                  <span>Норма</span>
                </div>
                <div className="fuel-corridor-chip">
                  <strong style={{ color: 'var(--fuel-amber)' }}>±6…9 %</strong>
                  <span>Внимание</span>
                </div>
                <div className="fuel-corridor-chip">
                  <strong style={{ color: 'var(--fuel-ruby)' }}>≥ ±10 %</strong>
                  <span>Риск ДВС</span>
                </div>
              </div>
            </div>

            <div className={`fuel-verdict-box ${diag.level}`}>
              <div style={{ minWidth: 0 }}>
                <div className="fuel-verdict-title">{diagTitle}</div>
                <div className="fuel-verdict-desc">{diagDesc}</div>
              </div>
            </div>
          </div>
        </article>

        <article className="fuel-card">
          <header className="fuel-card-header">
            <div className="fuel-card-title-wrap">
              <svg
                className="fuel-card-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2" />
              </svg>
              <h2 className="fuel-card-title">Контур и впуск</h2>
              {showPid && (
                <span className="fuel-pid-tag fuel-tabular">(0103 · 010B · 010F)</span>
              )}
            </div>
            <span className={`fuel-status-pill ${loopBadgeClass}`}>{loopBadgeText}</span>
          </header>

          <div className="fuel-intake-body">
            <div className="fuel-loop-strip">
              <div className="fuel-loop-left">
                <span className={`fuel-loop-dot ${loopDotClass}`} />
                <div style={{ minWidth: 0 }}>
                  <div className="fuel-loop-title">{loopTitle}</div>
                  <div className="fuel-loop-sub">{loopSub}</div>
                </div>
              </div>
              <span className="fuel-rpm-chip fuel-pid-tag fuel-tabular">{rpmText}</span>
            </div>

            <div className="fuel-intake-tiles">
              <div className="fuel-sensor-tile">
                <div className="fuel-sensor-head">
                  <span>Впуск MAP</span>
                  {showPid && <span className="fuel-pid-tag fuel-tabular">010B</span>}
                </div>
                <div className="fuel-sensor-val-row">
                  <div className="fuel-sensor-val fuel-tabular">
                    {map === null ? (
                      '—'
                    ) : (
                      <>
                        {map}
                        <span className="fuel-sensor-unit">кПа</span>
                      </>
                    )}
                  </div>
                  <span className="fuel-sensor-note">{mapNote}</span>
                </div>
                <div>
                  <div
                    className="fuel-uni-bar"
                    role="img"
                    aria-label={`MAP ${map === null ? (isAccStandby ? '—' : 'нет данных') : `${map} кПа`}`}
                  >
                    <div className="fuel-uni-inner">
                      <div
                        className="fuel-uni-fill"
                        style={{ width: mapWidth, background: mapBarBackground }}
                      />
                      <div className="fuel-bar-segments" />
                    </div>
                  </div>
                  <div className="fuel-uni-ticks fuel-tabular">
                    <span>15</span>
                    <span>60</span>
                    <span>105 кПа</span>
                  </div>
                </div>
              </div>

              <div className="fuel-sensor-tile">
                <div className="fuel-sensor-head">
                  <span>Воздух IAT</span>
                  {showPid && <span className="fuel-pid-tag fuel-tabular">010F</span>}
                </div>
                <div className="fuel-sensor-val-row">
                  <div className="fuel-sensor-val fuel-tabular">
                    {iatText === null ? (
                      '—'
                    ) : (
                      <>
                        {iatText}
                        <span className="fuel-sensor-unit">°C</span>
                      </>
                    )}
                  </div>
                  <span className="fuel-sensor-note">{iatNote}</span>
                </div>
                <div>
                  <div
                    className="fuel-uni-bar"
                    role="img"
                    aria-label={`IAT ${iat === null ? (isAccStandby ? '—' : 'нет данных') : `${iat} °C`}`}
                  >
                    <div className="fuel-uni-inner">
                      <div
                        className="fuel-uni-fill"
                        style={{ width: iatWidth, background: iatBarBackground }}
                      />
                      <div className="fuel-bar-segments" />
                    </div>
                  </div>
                  <div className="fuel-uni-ticks fuel-tabular">
                    <span>−25°</span>
                    <span>+25°</span>
                    <span>+70 °C</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </article>
      </section>
    </div>
  );
});
