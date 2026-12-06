/** How long a redraw that hid the cursor and moved it may keep the previous frame on screen. */
export const CURSOR_REDRAW_HOLD_MS = 50;

type CursorPlace = { readonly line: number; readonly column: number; readonly visible: boolean };

/**
 * Treats a cursor hidden away from where it was last shown as a redraw in progress. Programs such
 * as PSReadLine and agent TUIs hide the cursor, move it to repaint, then move it back and show it;
 * when the output reaches the terminal in two pieces, the first one would draw a frame without the
 * cursor and with the repaint half done. While held, the previous frame stays on screen; showing
 * the cursor ends the hold at once. The hold lasts at most `CURSOR_REDRAW_HOLD_MS`, and after one
 * that expired nothing is held again until the cursor is shown, so a program that keeps the cursor
 * hidden is drawn as it writes.
 */
export class CursorRedrawHold {
  private shown: { line: number; column: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private suppressedValue = false;
  private expired = false;

  constructor(private readonly release: () => void) {}

  get suppressed(): boolean {
    return this.suppressedValue;
  }

  /** Updates the hold with the cursor as the last write left it. */
  observe(cursor: CursorPlace): void {
    if (cursor.visible) {
      this.shown = { line: cursor.line, column: cursor.column };
      this.expired = false;
      if (this.suppressedValue) this.finish();
      return;
    }
    if (this.suppressedValue || this.expired) return;
    const shown = this.shown;
    // A cursor hidden in place is the hide grace's case: it keeps the cursor drawn.
    if (!shown || (shown.line === cursor.line && shown.column === cursor.column)) return;
    this.suppressedValue = true;
    this.timer = globalThis.setTimeout(() => {
      this.timer = null;
      this.suppressedValue = false;
      this.expired = true;
      this.release();
    }, CURSOR_REDRAW_HOLD_MS);
  }

  /** Forgets where the cursor was shown and ends any hold without asking for a frame. */
  reset(): void {
    this.clearTimer();
    this.shown = null;
    this.suppressedValue = false;
    this.expired = false;
  }

  dispose(): void {
    this.reset();
  }

  private finish(): void {
    this.clearTimer();
    this.suppressedValue = false;
    this.release();
  }

  private clearTimer(): void {
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = null;
  }
}
