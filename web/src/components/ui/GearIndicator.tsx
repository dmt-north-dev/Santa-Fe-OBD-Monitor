import type { GearSelector } from '../../types/dashboard';
import { getGearModeTone } from '../../utils/telemetry';

interface GearIndicatorProps {
  selector: GearSelector;
  gear: number; // 1..6 when selector === 'D', 0 otherwise
  glow?: boolean;
  numberClassName: string;
  hasData?: boolean;
}

const GEARS = [1, 2, 3, 4, 5, 6];

function getGearBladeHeightPx(idx: number): number {
  // Progressive automotive sport-wedge contour aligned with the tachometer: 18px (1st) -> 48px (6th)
  const progress = idx / (GEARS.length - 1);
  return Math.round(18 + 30 * Math.pow(progress, 1.18));
}

function getColumnCenterCalc(idx: number): string {
  // Exact horizontal center of column idx (0..5) inside a 6-column grid with 8px (gap-2) gaps
  const pct = (((idx + 0.5) / GEARS.length) * 100).toFixed(4);
  const gapOffsetPx = (((idx - 2.5) / GEARS.length) * 8).toFixed(2);
  return `calc(${pct}% + ${gapOffsetPx}px)`;
}

/**
 * Frameless Optitron 6AT gear indicator matching the neighboring N-Line tachometer:
 * hero gear numeral sized identically to Speed, 6 sculpted 3D acrylic light-pipe blades
 * seated directly on the instrument dial (no outer frame), machined optical baseline rail
 * with fiber-optic trace & pointer bead, and engraved lower graduation ticks.
 */
export function GearIndicator({
  selector,
  gear,
  glow = true,
  numberClassName,
  hasData = true,
}: GearIndicatorProps) {
  const tone = getGearModeTone(selector);
  const colorVar = hasData ? tone.colorVar : 'var(--text-muted)';
  const isDrive = hasData && selector === 'D';
  const isReverse = hasData && selector === 'R';
  const hasValidDriveGear =
    isDrive && Number.isFinite(gear) && Math.round(gear) >= 1;
  const clampedGear = hasValidDriveGear
    ? Math.min(6, Math.round(gear))
    : 0;
  const display = !hasData
    ? '—'
    : isDrive
      ? hasValidDriveGear
        ? String(clampedGear)
        : 'D'
      : selector;
  const activeIdx = clampedGear - 1;
  const activeCenterCalc = hasValidDriveGear
    ? getColumnCenterCalc(activeIdx)
    : '0%';

  return (
    <div className="flex flex-1 flex-col justify-between gap-2">
      {/* Main centered gear numeral / selector letter aligned vertically with speed digits */}
      <div className="flex flex-1 items-center justify-center">
        <span
          className={`font-telemetry font-semibold leading-[0.88] tracking-[-0.03em] transition-colors duration-150 lg:translate-y-[16px] ${numberClassName}`}
          style={{
            color: colorVar,
            textShadow:
              glow && tone.tone !== 'neutral' && hasData
                ? `0 0 22px color-mix(in srgb, ${colorVar} 34%, transparent)`
                : 'none',
          }}
        >
          {display}
        </span>
      </div>

      {/* Frameless Optitron 6AT sculpted light-pipe gear ladder */}
      <div className="w-full select-none" aria-label={`Передача: ${display}`}>
        <div className="relative w-full pt-1.5 pr-3 pl-1">
          {/* 6 sculpted 3D acrylic light-pipe blades seated directly on the dial */}
          <div className="relative z-[5]">
            {/* Confined optical backlight bloom behind engaged & passed blades (never washes over numerals) */}
            {glow && (hasValidDriveGear || isReverse) && (
              <div
                className="pointer-events-none absolute bottom-0 left-0 z-0 h-[34px] transition-all duration-200"
                style={{
                  width: isReverse ? '100%' : `min(100%, calc(${activeCenterCalc} + 14px))`,
                  background: isReverse
                    ? `radial-gradient(ellipse 75% 90% at 50% 100%, color-mix(in srgb, ${tone.colorVar} 20%, transparent) 0%, transparent 100%)`
                    : `radial-gradient(ellipse 68% 100% at 88% 100%, color-mix(in srgb, ${tone.colorVar} 26%, transparent) 0%, color-mix(in srgb, ${tone.colorVar} 9%, transparent) 58%, transparent 100%)`,
                }}
                aria-hidden="true"
              />
            )}

            <div className="relative z-[2] grid h-[50px] grid-cols-6 items-end gap-2">
              {GEARS.map((step, idx) => {
                const heightPx = getGearBladeHeightPx(idx);
                const isActiveStep = hasValidDriveGear && step === clampedGear;
                const isPassedStep = hasValidDriveGear && step < clampedGear;
                const isLit = isActiveStep || isPassedStep || isReverse;

                // Natural optical luminance falloff from the engaged blade back toward 1st gear
                const passedIntensity =
                  isPassedStep && clampedGear > 1
                    ? 0.42 + (step / (clampedGear - 1)) * 0.34
                    : 0.5;

                const unlitBackground =
                  'linear-gradient(180deg, color-mix(in srgb, var(--rpm-track) 78%, var(--text-primary) 22%) 0%, var(--rpm-track) 20%, color-mix(in srgb, var(--rpm-track) 74%, #000000 26%) 100%)';

                const activeBackground = `linear-gradient(180deg, #ffffff 0%, color-mix(in srgb, ${tone.colorVar} 34%, #ffffff) 13%, ${tone.colorVar} 46%, color-mix(in srgb, ${tone.colorVar} 74%, #000000) 88%, color-mix(in srgb, ${tone.colorVar} 62%, #ffffff) 100%)`;

                const passedBackground = `linear-gradient(180deg, color-mix(in srgb, ${tone.colorVar} 56%, #ffffff) 0%, color-mix(in srgb, ${tone.colorVar} 82%, var(--rpm-track)) 34%, color-mix(in srgb, ${tone.colorVar} 68%, #000000) 90%, color-mix(in srgb, ${tone.colorVar} 55%, #ffffff) 100%)`;

                const reverseBackground = `linear-gradient(180deg, color-mix(in srgb, ${tone.colorVar} 68%, #ffffff) 0%, color-mix(in srgb, ${tone.colorVar} 46%, var(--rpm-track)) 28%, color-mix(in srgb, ${tone.colorVar} 28%, #000000) 100%)`;

                const litBackground = isActiveStep
                  ? activeBackground
                  : isPassedStep
                    ? passedBackground
                    : reverseBackground;

                return (
                  <div
                    key={step}
                    className="relative w-full overflow-hidden transition-all duration-200"
                    style={{
                      height: `${heightPx}px`,
                      transform: 'skewX(-14deg)',
                      transformOrigin: 'bottom center',
                      borderRadius: '2.5px 2.5px 1px 1px',
                      background: unlitBackground,
                      borderTop: isReverse
                        ? `2px solid color-mix(in srgb, ${tone.colorVar} 82%, transparent)`
                        : undefined,
                      boxShadow: !isLit
                        ? 'inset 0 1px 1.5px rgba(0, 0, 0, 0.34), inset 1px 0 0 rgba(255, 255, 255, 0.08), inset -1px 0 0 rgba(0, 0, 0, 0.16)'
                        : undefined,
                    }}
                  >
                    {/* Illuminated acrylic light-pipe core */}
                    {isLit && (
                      <div
                        className="absolute inset-0 transition-opacity duration-200"
                        style={{
                          background: litBackground,
                          opacity: isActiveStep ? 1 : isPassedStep ? passedIntensity : 0.72,
                          boxShadow: isActiveStep
                            ? glow
                              ? `inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 1.5px 0 0 rgba(255, 255, 255, 0.44), inset -1px 0 0 rgba(0, 0, 0, 0.2), 0 0 14px color-mix(in srgb, ${tone.colorVar} 74%, transparent)`
                              : 'inset 0 1px 0 rgba(255, 255, 255, 0.85), inset 1.5px 0 0 rgba(255, 255, 255, 0.35), inset -1px 0 0 rgba(0, 0, 0, 0.2)'
                            : isPassedStep
                              ? glow
                                ? `inset 0 1px 0 rgba(255, 255, 255, 0.56), inset 1px 0 0 rgba(255, 255, 255, 0.24), 0 0 6px color-mix(in srgb, ${tone.colorVar} 30%, transparent)`
                                : 'inset 0 1px 0 rgba(255, 255, 255, 0.45), inset 1px 0 0 rgba(255, 255, 255, 0.2)'
                              : 'inset 0 1px 0 rgba(255, 255, 255, 0.32), inset 1px 0 0 rgba(255, 255, 255, 0.14)',
                        }}
                      />
                    )}

                    {/* Micro-Fresnel horizontal polycarbonate diffuser striations */}
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(180deg, rgba(255, 255, 255, 0.055) 0px, rgba(255, 255, 255, 0.055) 1px, transparent 1px, transparent 4px)',
                        opacity: isLit ? 0.9 : 0.45,
                      }}
                    />

                    {/* Specular left-chamfer glass highlight on engaged blade */}
                    {isActiveStep && (
                      <>
                        <div
                          className="pointer-events-none absolute inset-y-[2px] left-[2px] w-[2px] rounded-full"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(255, 255, 255, 0.82) 0%, rgba(255, 255, 255, 0.28) 55%, transparent 100%)',
                          }}
                        />
                        <div
                          className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                          style={{
                            background:
                              'linear-gradient(90deg, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0.65) 100%)',
                          }}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Machined optical baseline horizon rail (frameless axis under blades) */}
          <div className="relative z-[6] mt-1.5">
            <div
              className="relative h-[3px] w-full overflow-hidden rounded-full bg-[var(--border-divider)]"
              style={{
                boxShadow: 'inset 0 1px 1px rgba(0, 0, 0, 0.32)',
              }}
            >
              {/* Active illuminated fiber-optic trace along baseline */}
              {(hasValidDriveGear || isReverse) && (
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: isReverse ? '100%' : activeCenterCalc,
                    background: isReverse
                      ? `linear-gradient(90deg, color-mix(in srgb, ${tone.colorVar} 35%, transparent) 0%, ${tone.colorVar} 50%, color-mix(in srgb, ${tone.colorVar} 35%, transparent) 100%)`
                      : `linear-gradient(90deg, color-mix(in srgb, ${tone.colorVar} 42%, transparent) 0%, ${tone.colorVar} 100%)`,
                    boxShadow: glow ? `0 0 6px ${tone.colorVar}` : 'none',
                  }}
                />
              )}
            </div>

            {/* Crisp optical pointer bead anchored directly beneath the engaged gear */}
            {hasValidDriveGear && (
              <div
                className="pointer-events-none absolute top-1/2 z-10 h-[5px] w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white transition-all duration-200"
                style={{
                  left: activeCenterCalc,
                  boxShadow: glow
                    ? `0 0 0 1px ${tone.colorVar}, 0 0 8px 1px ${tone.colorVar}`
                    : `0 0 0 1px ${tone.colorVar}`,
                }}
                aria-hidden="true"
              />
            )}
          </div>

          {/* Engraved graduation ticks & calibrated gear numerals / mode caption BELOW the rail */}
          <div className="relative mt-1">
            {/* Major ticks centered under each gear blade + fine intermediate vernier ticks between gears */}
            <div className="relative h-[8px] w-full" aria-hidden="true">
              {/* 6 major gear ticks aligned dead-center with the 6-column blade grid */}
              <div className="grid h-full w-full grid-cols-6 gap-2">
                {GEARS.map((step) => {
                  const isCurrent = hasValidDriveGear && step === clampedGear;
                  const isPassed = hasValidDriveGear && step < clampedGear;
                  const tickColor = isCurrent
                    ? tone.colorVar
                    : isPassed
                      ? `color-mix(in srgb, ${tone.colorVar} 78%, var(--text-muted))`
                      : isReverse
                        ? tone.colorVar
                        : 'var(--text-muted)';

                  return (
                    <div key={step} className="flex justify-center">
                      <span
                        className="rounded-b-full transition-all duration-150"
                        style={{
                          width: isCurrent ? '2px' : '1.5px',
                          height: isCurrent ? '8px' : '6px',
                          backgroundColor: tickColor,
                          opacity: isCurrent ? 1 : isPassed ? 0.8 : isReverse ? 0.68 : 0.55,
                          boxShadow:
                            glow && isCurrent
                              ? `0 0 6px color-mix(in srgb, ${tone.colorVar} 70%, transparent)`
                              : 'none',
                        }}
                      />
                    </div>
                  );
                })}
              </div>

              {/* 5 fine intermediate vernier ticks positioned at the midpoints between gear columns */}
              {[1, 2, 3, 4, 5].map((boundaryIdx) => {
                const pct = ((boundaryIdx / GEARS.length) * 100).toFixed(4);
                const gapOffsetPx = (((boundaryIdx - 3) / GEARS.length) * 8).toFixed(2);
                const isPassedMid = hasValidDriveGear && boundaryIdx < clampedGear;
                return (
                  <span
                    key={boundaryIdx}
                    className="pointer-events-none absolute top-0 h-[3.5px] w-[1px] -translate-x-1/2 rounded-b-full transition-colors duration-150"
                    style={{
                      left: `calc(${pct}% + ${gapOffsetPx}px)`,
                      backgroundColor: isPassedMid ? tone.colorVar : 'var(--text-muted)',
                      opacity: isPassedMid ? 0.48 : 0.3,
                    }}
                  />
                );
              })}
            </div>

            {/* Step numbers 1..6 in D, or calibrated mode caption in P/R/N (locked 14px height for zero shift) */}
            {isDrive ? (
              <div className="mt-1 grid h-[14px] grid-cols-6 items-center gap-2 text-center">
                {GEARS.map((step) => {
                  const isCurrent = hasValidDriveGear && step === clampedGear;
                  const isPassed = hasValidDriveGear && step < clampedGear;
                  return (
                    <span
                      key={step}
                      className="font-telemetry text-[11.5px] leading-none transition-colors duration-150"
                      style={{
                        color: isCurrent
                          ? tone.colorVar
                          : isPassed
                            ? 'var(--text-primary)'
                            : 'var(--text-muted)',
                        fontWeight: isCurrent || isPassed ? 700 : 500,
                        opacity: isCurrent ? 1 : isPassed ? 0.88 : 0.72,
                        textShadow:
                          glow && isCurrent
                            ? `0 0 8px color-mix(in srgb, ${tone.colorVar} 56%, transparent)`
                            : 'none',
                      }}
                    >
                      {step}
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="mt-1 flex h-[14px] items-center justify-center">
                <p
                  className="font-ui text-center text-[11px] font-semibold uppercase leading-none tracking-[0.08em]"
                  style={{
                    color: !hasData
                      ? 'var(--text-muted)'
                      : tone.tone === 'reverse'
                        ? tone.colorVar
                        : 'var(--text-secondary)',
                  }}
                >
                  {hasData ? tone.modeLabel : '—'}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
