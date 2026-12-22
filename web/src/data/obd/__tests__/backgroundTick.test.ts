import { afterEach, describe, expect, it } from "vitest";
import {
  installBackgroundTickBridge,
  notifyBackgroundTick,
  waitForDelay,
  waitForNextCycle,
} from "../backgroundTick";

interface TickGlobals {
  __SANTA_FE_BG_TICK__?: () => void;
}

afterEach(() => {
  delete (globalThis as TickGlobals).__SANTA_FE_BG_TICK__;
});

describe("backgroundTick", () => {
  it("resolves a pending wait early when the native tick arrives", async () => {
    let resolved = false;
    const wait = waitForNextCycle(60_000).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    notifyBackgroundTick();
    await wait;
    expect(resolved).toBe(true);
  });

  it("resolves by timeout when no tick arrives", async () => {
    const startedAt = Date.now();
    await waitForNextCycle(20);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(15);
  });

  it("wakes every waiter queued at the moment of the tick and ignores later ticks", async () => {
    const first = waitForNextCycle(60_000);
    const second = waitForNextCycle(60_000);
    notifyBackgroundTick();
    await Promise.all([first, second]);
    // A second tick with no waiters must be a no-op.
    expect(() => notifyBackgroundTick()).not.toThrow();
  });

  it("finishes a wait only once even if tick and timer race", async () => {
    let count = 0;
    const wait = waitForNextCycle(10).then(() => {
      count += 1;
    });
    notifyBackgroundTick();
    await wait;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 25));
    expect(count).toBe(1);
  });

  it("exposes the bridge on globalThis and removes it on cleanup", async () => {
    const cleanup = installBackgroundTickBridge();
    const bridge = (globalThis as TickGlobals).__SANTA_FE_BG_TICK__;
    expect(typeof bridge).toBe("function");

    const wait = waitForNextCycle(60_000);
    bridge?.();
    await wait;

    cleanup();
    expect((globalThis as TickGlobals).__SANTA_FE_BG_TICK__).toBeUndefined();
  });

  it("a stale cleanup does not remove a newer bridge", () => {
    const firstCleanup = installBackgroundTickBridge();
    const secondCleanup = installBackgroundTickBridge();
    firstCleanup();
    expect(typeof (globalThis as TickGlobals).__SANTA_FE_BG_TICK__).toBe("function");
    secondCleanup();
    expect((globalThis as TickGlobals).__SANTA_FE_BG_TICK__).toBeUndefined();
  });

  it("keeps a timed delay pending across early background ticks", async () => {
    const originalSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (() => 0) as unknown as typeof setTimeout;
    try {
      let resolved = false;
      const wait = waitForDelay(25).then(() => {
        resolved = true;
      });
      notifyBackgroundTick();
      notifyBackgroundTick();
      await Promise.resolve();
      expect(resolved).toBe(false);

      await new Promise((resolve) => originalSetTimeout(resolve, 40));
      notifyBackgroundTick();
      await wait;
      expect(resolved).toBe(true);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
    }
  });

  it("resolves a timed delay by timeout when no background tick arrives", async () => {
    const startedAt = Date.now();
    await waitForDelay(20);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(15);
  });
});
