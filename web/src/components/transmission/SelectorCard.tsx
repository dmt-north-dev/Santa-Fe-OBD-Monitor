import { memo } from 'react';
import type { GearSelector } from '../../types/dashboard';

interface SelectorCardProps {
  selector: GearSelector;
  pidSuffix: string;
  isDark: boolean;
  glowEnabled: boolean;
  hasData?: boolean;
}

const SELECTORS: GearSelector[] = ['P', 'R', 'N', 'D'];

const MODE_HEADLINE: Record<GearSelector, string> = {
  P: 'РЕЖИМ: PARK (P)',
  R: 'РЕЖИМ: REVERSE (R)',
  N: 'РЕЖИМ: NEUTRAL (N)',
  D: 'РЕЖИМ: DRIVE (D)',
};

export const SelectorCard = memo(function SelectorCard({
  selector,
  pidSuffix,
  isDark,
  glowEnabled,
  hasData = true,
}: SelectorCardProps) {
  const activeIndex = hasData ? Math.max(0, SELECTORS.indexOf(selector)) : -1;

  const modeAccent = !hasData
    ? isDark
      ? '#64748b'
      : '#94a3b8'
    : selector === 'R'
      ? isDark
        ? '#f97316'
        : '#dc2626'
      : selector === 'D'
        ? 'var(--accent)'
        : isDark
          ? '#94a3b8'
          : '#475569';

  const modeSoftFill = !hasData
    ? isDark
      ? 'linear-gradient(180deg, rgba(100, 116, 139, 0.2) 0%, rgba(51, 65, 85, 0.12) 100%)'
      : 'linear-gradient(180deg, rgba(248, 250, 252, 0.98) 0%, rgba(226, 232, 240, 0.85) 100%)'
    : selector === 'R'
      ? isDark
        ? 'linear-gradient(180deg, rgba(249, 115, 22, 0.28) 0%, rgba(185, 28, 28, 0.16) 100%)'
        : 'linear-gradient(180deg, rgba(254, 226, 226, 0.95) 0%, rgba(254, 202, 202, 0.72) 100%)'
      : selector === 'D'
        ? isDark
          ? 'linear-gradient(180deg, color-mix(in srgb, var(--accent) 30%, transparent) 0%, color-mix(in srgb, var(--accent) 16%, transparent) 100%)'
          : 'linear-gradient(180deg, color-mix(in srgb, var(--accent) 14%, #ffffff) 0%, color-mix(in srgb, var(--accent) 26%, #ffffff) 100%)'
        : isDark
          ? 'linear-gradient(180deg, rgba(148, 163, 184, 0.24) 0%, rgba(71, 85, 105, 0.14) 100%)'
          : 'linear-gradient(180deg, rgba(248, 250, 252, 0.98) 0%, rgba(226, 232, 240, 0.85) 100%)';

  const isPowerFlowing = hasData && (selector === 'D' || selector === 'R');
  const drivetrainColor = isPowerFlowing
    ? modeAccent
    : isDark
      ? '#64748b'
      : '#94a3b8';

  return (
    <section className="tx-card tx-enter-2 min-h-0">
      <header className="tx-card-header">
        <div className="flex min-w-0 items-center gap-2">
          {/* Minimalist selector gate / sliders icon */}
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-[var(--text-secondary)]"
            aria-hidden="true"
          >
            <line x1="4" y1="6" x2="20" y2="6" />
            <circle cx="9" cy="6" r="2" fill="currentColor" stroke="none" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
            <line x1="4" y1="18" x2="20" y2="18" />
            <circle cx="11" cy="18" r="2" fill="currentColor" stroke="none" />
          </svg>
          <h2 className="truncate text-[13px] font-semibold tracking-[0.06em] text-[var(--text-primary)]">
            СЕЛЕКТОР
            {pidSuffix && (
              <span className="ml-1.5 text-[10px] font-normal tracking-normal text-[var(--text-muted)]">
                {pidSuffix}
              </span>
            )}
          </h2>
        </div>

        {/* Preserve exact existing transmission label 6AT Hyundai */}
        <span className="tx-meta-badge shrink-0">6AT Hyundai</span>
      </header>

      <div className="flex flex-1 flex-col justify-between gap-3 px-4 pt-3 pb-3.5">
        {/* Center: 3D brushed titanium selector gate housing */}
        <div className="flex flex-1 items-center justify-center">
          <div className="relative w-full max-w-[316px]">
            {/* Subtle top metallic specular glare across outer bezel */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-[1px] left-1/2 z-10 h-[2px] w-[54%] -translate-x-1/2 rounded-full"
              style={{
                background: isDark
                  ? 'linear-gradient(90deg, transparent 0%, rgba(226, 240, 255, 0.72) 50%, transparent 100%)'
                  : 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.95) 50%, transparent 100%)',
              }}
            />

            {/* Soft mode-colored optical underglow along lower frame rim */}
            {glowEnabled && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-[3px] left-1/2 h-[8px] w-[62%] -translate-x-1/2 rounded-full blur-[5px] transition-colors duration-300"
                style={{
                  backgroundColor: modeAccent,
                  opacity: isDark ? (isPowerFlowing ? 0.48 : 0.18) : 0.22,
                }}
              />
            )}

            <div className="tx-selector-frame">
              <div className="tx-selector-well">
                <div
                  role="group"
                  aria-label="Положение селектора АКПП"
                  className="relative grid grid-cols-4"
                >
                  {/* Smooth GPU-sliding illuminated 3D glass capsule */}
                  {hasData && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/4 p-[3px] transition-transform duration-250 ease-[cubic-bezier(0.16,1,0.3,1)]"
                    style={{
                      transform: `translateX(${activeIndex * 100}%)`,
                    }}
                  >
                    <div
                      className="relative h-full w-full overflow-hidden rounded-[12px] border-[1.5px] transition-colors duration-250"
                      style={{
                        background: modeSoftFill,
                        borderColor: modeAccent,
                        boxShadow: glowEnabled
                          ? isDark
                            ? `inset 0 1px 0 rgba(255,255,255,0.42), inset 0 -6px 12px rgba(0,0,0,0.28), 0 0 16px color-mix(in srgb, ${modeAccent} 48%, transparent)`
                            : `inset 0 1px 0 rgba(255,255,255,0.95), 0 2px 10px color-mix(in srgb, ${modeAccent} 26%, transparent)`
                          : 'inset 0 1px 0 rgba(255,255,255,0.35)',
                      }}
                    >
                      {/* Top sapphire glass highlight line inside active capsule */}
                      <div
                        className="absolute inset-x-1.5 top-[1px] h-[36%] rounded-t-[9px]"
                        style={{
                          background: isDark
                            ? 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 100%)'
                            : 'linear-gradient(180deg, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0) 100%)',
                        }}
                      />
                    </div>
                  </div>
                  )}

                  {/* Read-only P R N D selector indicators from ECU (7E1 · 21A0[22]) */}
                  {SELECTORS.map((mode) => {
                    const isActive = hasData && selector === mode;
                    return (
                      <div
                        key={mode}
                        aria-current={isActive ? 'true' : undefined}
                        className="font-telemetry relative z-10 flex h-[66px] select-none items-center justify-center rounded-[12px] text-[27px] font-semibold tracking-tight transition-colors duration-150"
                        style={{
                          color: isActive
                            ? isDark
                              ? '#f5fbff'
                              : modeAccent
                            : isDark
                              ? '#6f8097'
                              : '#334155',
                          textShadow:
                            isActive && glowEnabled && isDark
                              ? `0 0 12px color-mix(in srgb, ${modeAccent} 70%, transparent)`
                              : undefined,
                        }}
                      >
                        {mode}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom recessed mode info & vector drivetrain schematic */}
        <div className="tx-recessed flex items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full transition-colors duration-200"
                style={{
                  backgroundColor: modeAccent,
                  boxShadow:
                    glowEnabled && isDark
                      ? `0 0 8px ${modeAccent}`
                      : undefined,
                }}
              />
              <span className="truncate text-[12px] font-bold tracking-[0.04em] text-[var(--text-primary)]">
                {hasData ? MODE_HEADLINE[selector] : '—'}
              </span>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="h-10 w-px shrink-0"
            style={{
              backgroundColor: isDark
                ? 'rgba(148, 163, 184, 0.16)'
                : 'rgba(148, 163, 184, 0.36)',
            }}
          />

          {/* Crisp top-down AWD / drivetrain vector schematic */}
          <svg
            width="86"
            height="48"
            viewBox="0 0 96 54"
            className="shrink-0"
            aria-hidden="true"
          >
            {/* 4 treaded wheels (front-left, front-right on left side; rear on right) */}
            {[
              { x: 10, y: 4 },
              { x: 10, y: 41 },
              { x: 66, y: 4 },
              { x: 66, y: 41 },
            ].map((w, idx) => (
              <g key={idx}>
                <rect
                  x={w.x}
                  y={w.y}
                  width="19"
                  height="9"
                  rx="2.6"
                  fill={isDark ? '#1c2533' : '#cbd5e1'}
                  stroke={
                    isPowerFlowing && idx < 2
                      ? drivetrainColor
                      : isDark
                        ? '#56677f'
                        : '#64748b'
                  }
                  strokeWidth="1.2"
                />
                {/* Tire tread ribs */}
                <line
                  x1={w.x + 5}
                  y1={w.y + 1.5}
                  x2={w.x + 5}
                  y2={w.y + 7.5}
                  stroke={isDark ? '#3a4960' : '#94a3b8'}
                  strokeWidth="1"
                />
                <line
                  x1={w.x + 9.5}
                  y1={w.y + 1.5}
                  x2={w.x + 9.5}
                  y2={w.y + 7.5}
                  stroke={isDark ? '#3a4960' : '#94a3b8'}
                  strokeWidth="1"
                />
                <line
                  x1={w.x + 14}
                  y1={w.y + 1.5}
                  x2={w.x + 14}
                  y2={w.y + 7.5}
                  stroke={isDark ? '#3a4960' : '#94a3b8'}
                  strokeWidth="1"
                />
              </g>
            ))}

            {/* Base structural axle & driveshaft wireframe */}
            <g
              stroke={isDark ? '#4a5a72' : '#94a3b8'}
              strokeWidth="2.4"
              strokeLinecap="round"
            >
              {/* Front axle */}
              <line x1="19.5" y1="13" x2="19.5" y2="41" />
              {/* Rear axle */}
              <line x1="75.5" y1="13" x2="75.5" y2="41" />
              {/* Central driveshaft */}
              <line x1="19.5" y1="27" x2="75.5" y2="27" />
            </g>

            {/* Filter-free luminous torque under-halo */}
            {isPowerFlowing && glowEnabled && (
              <g
                stroke={drivetrainColor}
                strokeWidth="5.2"
                strokeLinecap="round"
                opacity={isDark ? 0.24 : 0.16}
              >
                <line x1="19.5" y1="14" x2="19.5" y2="40" />
                <line x1="20" y1="27" x2="75" y2="27" />
                <line x1="75.5" y1="18" x2="75.5" y2="36" opacity={0.7} />
              </g>
            )}

            {/* Active luminous torque contour */}
            <g
              stroke={drivetrainColor}
              strokeWidth={isPowerFlowing ? '2.4' : '1.4'}
              strokeLinecap="round"
              opacity={isPowerFlowing ? 0.92 : 0.4}
            >
              <line x1="19.5" y1="14" x2="19.5" y2="40" />
              <line x1="20" y1="27" x2="75" y2="27" />
              <line x1="75.5" y1="18" x2="75.5" y2="36" opacity={0.7} />
            </g>

            {/* Animated energy pulse along driveshaft (left = forward in D, right = reverse in R) */}
            {isPowerFlowing && (
              <line
                x1="73"
                y1="27"
                x2="21"
                y2="27"
                stroke={isDark ? '#e0f6ff' : '#ffffff'}
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeDasharray="6 18"
                className={
                  selector === 'D'
                    ? 'tx-drivetrain-flow-fwd'
                    : 'tx-drivetrain-flow-rev'
                }
              />
            )}

            {/* Front differential & central 6AT gearbox node */}
            <rect
              x="16.5"
              y="22.5"
              width="6"
              height="9"
              rx="1.8"
              fill={isDark ? '#162030' : '#f1f5f9'}
              stroke={drivetrainColor}
              strokeWidth="1.3"
            />
            <rect
              x="41"
              y="21.5"
              width="13"
              height="11"
              rx="2.6"
              fill={isDark ? '#131d2d' : '#ffffff'}
              stroke={drivetrainColor}
              strokeWidth="1.4"
            />
            <circle
              cx="47.5"
              cy="27"
              r="2.2"
              fill={
                !hasData || selector === 'P'
                  ? isDark
                    ? '#94a3b8'
                    : '#475569'
                  : drivetrainColor
              }
              opacity={!hasData || selector === 'N' ? 0.35 : 0.95}
            />
            {/* Rear differential node */}
            <rect
              x="72.5"
              y="23"
              width="6"
              height="8"
              rx="1.8"
              fill={isDark ? '#162030' : '#f1f5f9'}
              stroke={isDark ? '#64748b' : '#94a3b8'}
              strokeWidth="1.1"
            />
          </svg>
        </div>
      </div>
    </section>
  );
});
