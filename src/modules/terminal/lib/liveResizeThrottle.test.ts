import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_RESIZE_INTERVAL_MS, LiveResizeThrottle } from './liveResizeThrottle';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function throttle() {
  const retry = vi.fn();
  return { retry, pacer: new LiveResizeThrottle(retry, () => Date.now()) };
}

describe('LiveResizeThrottle', () => {
  it('lets the first resize through', () => {
    const { retry, pacer } = throttle();
    expect(pacer.admit()).toBe(true);
    expect(retry).not.toHaveBeenCalled();
  });

  it('refuses resizes until the interval has passed since the last one applied', () => {
    const { pacer } = throttle();
    pacer.applied();
    vi.advanceTimersByTime(LIVE_RESIZE_INTERVAL_MS - 1);
    expect(pacer.admit()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(pacer.admit()).toBe(true);
  });

  it('retries once, when the interval ends, however many resizes it refused', () => {
    const { retry, pacer } = throttle();
    pacer.applied();
    vi.advanceTimersByTime(10);
    pacer.admit();
    vi.advanceTimersByTime(10);
    pacer.admit();
    vi.advanceTimersByTime(LIVE_RESIZE_INTERVAL_MS - 21);
    expect(retry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(pacer.admit()).toBe(true);
  });

  it('drops the pending retry when cancelled', () => {
    const { retry, pacer } = throttle();
    pacer.applied();
    pacer.admit();
    pacer.cancel();
    vi.advanceTimersByTime(LIVE_RESIZE_INTERVAL_MS);
    expect(retry).not.toHaveBeenCalled();
  });
});
