import type { CameraSoundTestScenario } from './cameraBridge';
import { isValidCameraSoundVolume } from './cameraBridge';

export interface CameraSoundPreviewSegment {
  freqHz: number;
  durationMs: number;
}

const MASTER_GAIN = 0.9;
const HAZARD_VOLUME_BOOST_PERCENT = 20;
const FADE_IN_MS = 8;
const FUNDAMENTAL_MIX = 0.78;
const HARMONIC_MIX = 0.22;
const SUSTAIN_RATIO = 0.5;
const RELEASE_DECAY = 1.7;

const PREVIEW_PATTERNS: Record<
  CameraSoundTestScenario,
  readonly CameraSoundPreviewSegment[]
> = {
  test: [{ freqHz: 698.46, durationMs: 180 }],
  camera_in_zone: [{ freqHz: 880.0, durationMs: 150 }],
  overspeed: [
    { freqHz: 1046.5, durationMs: 120 },
    { freqHz: 0, durationMs: 60 },
    { freqHz: 1046.5, durationMs: 120 },
    { freqHz: 0, durationMs: 60 },
    { freqHz: 1046.5, durationMs: 140 },
  ],
  hazard: [
    { freqHz: 659.25, durationMs: 140 },
    { freqHz: 0, durationMs: 40 },
    { freqHz: 523.25, durationMs: 200 },
  ],
};

type AudioContextCtor = new () => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  const globals = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  const ctor = globals.AudioContext ?? globals.webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

export function getCameraSoundPreviewPattern(
  scenario: CameraSoundTestScenario,
): readonly CameraSoundPreviewSegment[] {
  return PREVIEW_PATTERNS[scenario] ?? PREVIEW_PATTERNS.test;
}

/** Browser fallback for the native alert sound layer (test button in web preview). */
function closeAudioContextSafely(ctx: AudioContext): void {
  if (ctx.state === 'closed') return;
  try {
    void ctx.close();
  } catch (err) {
    console.debug('[cameraSoundPreview] AudioContext close failed:', err);
  }
}

export function previewVolumePercent(
  scenario: CameraSoundTestScenario,
  volumePercent: number,
): number {
  const base = Math.min(100, Math.max(0, volumePercent));
  if (scenario !== 'hazard' || base <= 0) return base;
  return Math.min(100, base + HAZARD_VOLUME_BOOST_PERCENT);
}

export function playCameraSoundPreview(
  scenario: CameraSoundTestScenario,
  volumePercent: number,
): boolean {
  if (!isValidCameraSoundVolume(volumePercent) || volumePercent <= 0) return false;
  const effectiveVolumePercent = previewVolumePercent(scenario, volumePercent);
  const AudioCtor = getAudioContextCtor();
  if (!AudioCtor) return false;

  let ctx: AudioContext;
  try {
    ctx = new AudioCtor();
  } catch {
    return false;
  }

  let totalDurationMs = 0;
  try {
    const master = ctx.createGain();
    master.gain.value = MASTER_GAIN * (effectiveVolumePercent / 100);
    master.connect(ctx.destination);

    let cursor = ctx.currentTime + 0.01;
    for (const segment of getCameraSoundPreviewPattern(scenario)) {
      const start = cursor;
      const durationSec = segment.durationMs / 1000;
      cursor += durationSec;
      totalDurationMs += segment.durationMs;
      if (segment.freqHz <= 0 || durationSec <= 0) continue;

      const end = start + durationSec;
      const attackEnd = start + Math.min(FADE_IN_MS / 1000, durationSec);
      const sustainEnd = start + durationSec * SUSTAIN_RATIO;
      const envelope = ctx.createGain();
      envelope.connect(master);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(1, attackEnd);
      if (sustainEnd > attackEnd) {
        envelope.gain.setValueAtTime(1, sustainEnd);
      }
      envelope.gain.exponentialRampToValueAtTime(
        Math.exp(-RELEASE_DECAY),
        end,
      );
      envelope.gain.setValueAtTime(0, end);

      for (const [multiplier, mix] of [
        [1, FUNDAMENTAL_MIX],
        [2, HARMONIC_MIX],
      ] as const) {
        const oscillator = ctx.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(segment.freqHz * multiplier, start);
        const mixGain = ctx.createGain();
        mixGain.gain.value = mix;
        oscillator.connect(mixGain);
        mixGain.connect(envelope);
        oscillator.start(start);
        oscillator.stop(end);
      }
    }
  } catch {
    closeAudioContextSafely(ctx);
    return false;
  }

  globalThis.setTimeout(() => {
    closeAudioContextSafely(ctx);
  }, totalDurationMs + 150);
  return true;
}
