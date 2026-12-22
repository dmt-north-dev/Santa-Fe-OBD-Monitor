import { describe, expect, it } from 'vitest';
import {
  createPeakHoldState,
  PEAK_HOLD_MS,
  reducePeakHold,
} from './peakHold';

describe('reducePeakHold', () => {
  it('tracks rpm upward instantly', () => {
    let state = createPeakHoldState(2000);
    state = reducePeakHold(state, { type: 'rpm', rpm: 3500 });
    state = reducePeakHold(state, { type: 'rpm', rpm: 4000 });
    expect(state.peak).toBe(4000);
    expect(state.decayPending).toBe(false);
  });

  it('holds the peak when rpm drops and arms a single decay', () => {
    let state = createPeakHoldState(6000);
    state = reducePeakHold(state, { type: 'rpm', rpm: 5000 });
    expect(state.peak).toBe(6000);
    expect(state.decayPending).toBe(true);

    // Further drops must not reset the pending decay: the marker keeps holding.
    state = reducePeakHold(state, { type: 'rpm', rpm: 4200 });
    expect(state.peak).toBe(6000);
    expect(state.decayPending).toBe(true);
    expect(state.latest).toBe(4200);
  });

  it('decays the marker to the most recent rpm, ending the hold', () => {
    let state = createPeakHoldState(6000);
    state = reducePeakHold(state, { type: 'rpm', rpm: 5000 });
    state = reducePeakHold(state, { type: 'rpm', rpm: 4200 });
    state = reducePeakHold(state, { type: 'decay' });
    expect(state.peak).toBe(4200);
    expect(state.latest).toBe(4200);
    expect(state.decayPending).toBe(false);
  });

  it('cancels a pending decay when rpm recovers to or above the peak', () => {
    let state = createPeakHoldState(6000);
    state = reducePeakHold(state, { type: 'rpm', rpm: 5000 });
    expect(state.decayPending).toBe(true);

    state = reducePeakHold(state, { type: 'rpm', rpm: 6200 });
    expect(state.peak).toBe(6200);
    expect(state.decayPending).toBe(false);

    // A subsequent decay event after the cancel must be a no-op for the hold.
    state = reducePeakHold(state, { type: 'decay' });
    expect(state.peak).toBe(6200);
  });

  it('exposes the hold duration constant used by the hook timer', () => {
    expect(PEAK_HOLD_MS).toBe(1150);
  });
});
