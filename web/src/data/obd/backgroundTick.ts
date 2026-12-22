interface BackgroundTickGlobals {
  __SANTA_FE_BG_TICK__?: () => void;
}

interface Waiter {
  wake: () => void;
  deadlineMs: number | null;
}

const waiters = new Set<Waiter>();

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function notifyBackgroundTick(): void {
  if (waiters.size === 0) {
    return;
  }
  const now = nowMs();
  for (const waiter of [...waiters]) {
    if (waiter.deadlineMs !== null && now < waiter.deadlineMs) {
      continue;
    }
    waiters.delete(waiter);
    waiter.wake();
  }
}

/** Wake on the next native background tick or after [ms], whichever comes first. */
export function waitForNextCycle(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let finished = false;
    let entry: Waiter | null = null;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      globalThis.clearTimeout(timer);
      if (entry !== null) {
        waiters.delete(entry);
      }
      resolve();
    };
    const timer = globalThis.setTimeout(finish, ms);
    entry = { wake: finish, deadlineMs: null };
    waiters.add(entry);
  });
}

/** Honours [ms] even when WebView timers are throttled; native ticks resolve it once due. */
export function waitForDelay(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let finished = false;
    let entry: Waiter | null = null;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      globalThis.clearTimeout(timer);
      if (entry !== null) {
        waiters.delete(entry);
      }
      resolve();
    };
    const timer = globalThis.setTimeout(finish, ms);
    entry = { wake: finish, deadlineMs: nowMs() + ms };
    waiters.add(entry);
  });
}

export function installBackgroundTickBridge(): () => void {
  const globals = globalThis as BackgroundTickGlobals;
  // Distinct wrapper per install so a stale cleanup never removes a newer bridge.
  const handler = () => notifyBackgroundTick();
  globals.__SANTA_FE_BG_TICK__ = handler;
  return () => {
    if (globals.__SANTA_FE_BG_TICK__ === handler) {
      delete globals.__SANTA_FE_BG_TICK__;
    }
  };
}
