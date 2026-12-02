/** How long a cursor hidden where it was last shown is still drawn. */
export const CURSOR_HIDE_GRACE_MS = 50;

type CursorPlace = { readonly x: number; readonly y: number; readonly visible: boolean };

/**
 * Programs hide the cursor while they redraw and show it again when done. PSReadLine
 * hides it, then redraws the line with the typed key ~10-20 ms later in a separate write.
 * Drawing the hidden state in between makes the cursor flicker while typing, and keeps it
 * gone half the time while a key repeats.
 *
 * A cursor hidden where it was last shown therefore stays drawn for a short grace: shown
 * again in time, the hidden state is never drawn. A cursor that moves while hidden, or
 * stays hidden past the grace, is hidden; `expire` asks for the frame that hides it.
 */
export class CursorHideGrace {
  private shown: { x: number; y: number } | null = null;
  private hiddenSince: number | null = null;
  private expired = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly expire: () => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Whether to draw the cursor the model reports. */
  visible(cursor: CursorPlace): boolean {
    if (cursor.visible) {
      this.shown = { x: cursor.x, y: cursor.y };
      this.end();
      return true;
    }
    const shown = this.shown;
    if (!shown || shown.x !== cursor.x || shown.y !== cursor.y) {
      this.shown = null;
      this.end();
      return false;
    }
    const now = this.now();
    if (this.hiddenSince === null) {
      this.hiddenSince = now;
      this.timer = globalThis.setTimeout(() => {
        this.timer = null;
        this.expired = true;
        this.expire();
      }, CURSOR_HIDE_GRACE_MS);
    }
    if (!this.expired && now - this.hiddenSince < CURSOR_HIDE_GRACE_MS) return true;
    // Ended by the clock before the timer ran: whoever asked may not draw, so still ask for the frame that hides it.
    const pending = this.timer !== null;
    this.shown = null;
    this.end();
    if (pending) this.expire();
    return false;
  }

  /**
   * Forgets where the cursor was shown. Called when the model releases its presentation (a hidden tab): a cursor
   * hidden meanwhile was never on screen, so it gets no grace when the tab comes back.
   */
  reset(): void {
    this.shown = null;
    this.end();
  }

  dispose(): void {
    this.reset();
  }

  private end(): void {
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = null;
    this.hiddenSince = null;
    this.expired = false;
  }
}
