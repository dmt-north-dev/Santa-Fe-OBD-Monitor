export const PEAK_HOLD_MS = 1150;

export interface PeakHoldState {
  peak: number;
  latest: number;
  decayPending: boolean;
}

export type PeakHoldEvent = { type: 'rpm'; rpm: number } | { type: 'decay' };

export function createPeakHoldState(rpm: number): PeakHoldState {
  return { peak: rpm, latest: rpm, decayPending: false };
}

/**
 * Pure peak-hold state machine for the Sport Wedge Peak-Hold marker.
 *
 * - A new rpm at or above the held peak updates it immediately and cancels any
 *   pending decay (the marker tracks the needle upward without lag).
 * - A lower rpm only arms a single pending decay; further drops update `latest`
 *   without resetting the pending decay, so the marker keeps holding the peak.
 * - A `decay` event drops the marker to the most recent `latest` rpm, ending the hold.
 */
export function reducePeakHold(
  state: PeakHoldState,
  event: PeakHoldEvent,
): PeakHoldState {
  if (event.type === 'rpm') {
    const rpm = event.rpm;
    if (rpm >= state.peak) {
      return { peak: rpm, latest: rpm, decayPending: false };
    }
    return { peak: state.peak, latest: rpm, decayPending: true };
  }
  return { peak: state.latest, latest: state.latest, decayPending: false };
}
