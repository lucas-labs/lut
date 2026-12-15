/** The shortest time between two grid resizes of a full-screen program while the pane is dragged. */
export const LIVE_RESIZE_INTERVAL_MS = 50;

/**
 * Paces the grid resizes a full-screen program follows during a resize gesture. A program on
 * the alternate screen (Neovim, htop) keeps no scrollback and redraws its whole screen for each
 * size, so it can follow the drag live, unlike a shell, whose reflowed prompts would pile up in
 * the scrollback (see `TerminalResizeSync`). Each size makes the program redraw everything, so
 * the grid changes at most once per `LIVE_RESIZE_INTERVAL_MS`: a size that comes sooner is
 * refused and `retry` runs once the interval has passed, so the last one is never left behind.
 */
export class LiveResizeThrottle {
  private appliedAt = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly retry: () => void,
    private readonly clock: () => number = () => performance.now(),
  ) {}

  /** Returns whether a resize may apply now; when not, schedules `retry` for when it may. */
  admit(): boolean {
    const wait = this.appliedAt + LIVE_RESIZE_INTERVAL_MS - this.clock();
    if (wait <= 0) return true;
    if (this.timer === null) {
      this.timer = globalThis.setTimeout(() => {
        this.timer = null;
        this.retry();
      }, wait);
    }
    return false;
  }

  /** Records that the grid just changed size, starting the next interval. */
  applied(): void {
    this.appliedAt = this.clock();
  }

  /** Drops a pending `retry`. */
  cancel(): void {
    if (this.timer === null) return;
    globalThis.clearTimeout(this.timer);
    this.timer = null;
  }
}
