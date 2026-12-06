import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURSOR_REDRAW_HOLD_MS, CursorRedrawHold } from './CursorRedrawHold';

const at = (line: number, column: number, visible: boolean) => ({ line, column, visible });

describe('CursorRedrawHold', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('holds while the cursor is hidden away from where it was shown, until it is shown again', () => {
    const release = vi.fn();
    const hold = new CursorRedrawHold(release);
    hold.observe(at(1, 4, true));
    hold.observe(at(1, 0, false));
    expect(hold.suppressed).toBe(true);
    hold.observe(at(0, 0, false));
    expect(hold.suppressed).toBe(true);
    vi.advanceTimersByTime(CURSOR_REDRAW_HOLD_MS - 1);
    hold.observe(at(1, 5, true));
    expect(hold.suppressed).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CURSOR_REDRAW_HOLD_MS);
    expect(release).toHaveBeenCalledTimes(1);
    hold.dispose();
  });

  it('does not hold a cursor hidden in place or one never shown', () => {
    const release = vi.fn();
    const hold = new CursorRedrawHold(release);
    hold.observe(at(3, 2, false));
    expect(hold.suppressed).toBe(false);
    hold.observe(at(3, 2, true));
    hold.observe(at(3, 2, false));
    expect(hold.suppressed).toBe(false);
    expect(release).not.toHaveBeenCalled();
    hold.dispose();
  });

  it('ends a hold that lasts too long and asks for the frame', () => {
    const release = vi.fn();
    const hold = new CursorRedrawHold(release);
    hold.observe(at(5, 2, true));
    hold.observe(at(0, 0, false));
    vi.advanceTimersByTime(CURSOR_REDRAW_HOLD_MS);
    expect(hold.suppressed).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
    hold.dispose();
  });

  it('holds nothing after an expired hold until the cursor is shown again', () => {
    const hold = new CursorRedrawHold(vi.fn());
    hold.observe(at(5, 2, true));
    hold.observe(at(0, 0, false));
    vi.advanceTimersByTime(CURSOR_REDRAW_HOLD_MS);
    // A progress bar or a full-screen program that keeps the cursor hidden is drawn as it writes.
    hold.observe(at(1, 0, false));
    hold.observe(at(2, 7, false));
    expect(hold.suppressed).toBe(false);
    hold.observe(at(2, 7, true));
    hold.observe(at(0, 0, false));
    expect(hold.suppressed).toBe(true);
    hold.dispose();
  });

  it('forgets the shown place and the hold on reset, without asking for a frame', () => {
    const release = vi.fn();
    const hold = new CursorRedrawHold(release);
    hold.observe(at(5, 2, true));
    hold.observe(at(0, 0, false));
    hold.reset();
    expect(hold.suppressed).toBe(false);
    hold.observe(at(1, 1, false));
    expect(hold.suppressed).toBe(false);
    vi.advanceTimersByTime(CURSOR_REDRAW_HOLD_MS);
    expect(release).not.toHaveBeenCalled();
    hold.dispose();
  });
});
