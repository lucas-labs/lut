import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURSOR_HIDE_GRACE_MS, CursorHideGrace } from './CursorHideGrace';

const at = (x: number, y: number, visible: boolean) => ({ x, y, visible });

describe('CursorHideGrace', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps drawing a cursor hidden in place until it is shown again', () => {
    const expire = vi.fn();
    const grace = new CursorHideGrace(expire, () => Date.now());
    expect(grace.visible(at(4, 1, true))).toBe(true);
    // PSReadLine hides the cursor, then redraws the line with the key ~13 ms later.
    expect(grace.visible(at(4, 1, false))).toBe(true);
    vi.advanceTimersByTime(13);
    expect(grace.visible(at(5, 1, true))).toBe(true);
    vi.advanceTimersByTime(CURSOR_HIDE_GRACE_MS);
    expect(expire).not.toHaveBeenCalled();
    grace.dispose();
  });

  it('hides a cursor that stays hidden past the grace, and asks for that frame', () => {
    const expire = vi.fn();
    const grace = new CursorHideGrace(expire, () => Date.now());
    grace.visible(at(0, 0, true));
    expect(grace.visible(at(0, 0, false))).toBe(true);
    vi.advanceTimersByTime(CURSOR_HIDE_GRACE_MS);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(grace.visible(at(0, 0, false))).toBe(false);
    expect(grace.visible(at(0, 0, false))).toBe(false);
    grace.dispose();
  });

  it('still asks for the hiding frame when a read ends the grace before its timer runs', () => {
    const expire = vi.fn();
    let clock = 0;
    const grace = new CursorHideGrace(expire, () => clock);
    grace.visible(at(0, 0, true));
    expect(grace.visible(at(0, 0, false))).toBe(true);
    clock = CURSOR_HIDE_GRACE_MS;
    expect(grace.visible(at(0, 0, false))).toBe(false);
    expect(expire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CURSOR_HIDE_GRACE_MS);
    expect(expire).toHaveBeenCalledTimes(1);
    grace.dispose();
  });

  it('hides at once a cursor that moved while hidden or was never shown', () => {
    const expire = vi.fn();
    const grace = new CursorHideGrace(expire, () => Date.now());
    expect(grace.visible(at(0, 0, false))).toBe(false);
    grace.visible(at(2, 3, true));
    expect(grace.visible(at(9, 3, false))).toBe(false);
    vi.advanceTimersByTime(CURSOR_HIDE_GRACE_MS);
    expect(expire).not.toHaveBeenCalled();
    grace.dispose();
  });

  it('starts a new grace for each hide', () => {
    const expire = vi.fn();
    const grace = new CursorHideGrace(expire, () => Date.now());
    for (let key = 0; key < 3; key++) {
      grace.visible(at(key, 0, true));
      expect(grace.visible(at(key, 0, false))).toBe(true);
      vi.advanceTimersByTime(CURSOR_HIDE_GRACE_MS - 1);
      expect(grace.visible(at(key, 0, false))).toBe(true);
    }
    expect(expire).not.toHaveBeenCalled();
    grace.dispose();
  });
});
