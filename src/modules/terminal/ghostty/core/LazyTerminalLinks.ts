import type { GhosttyTerminalModelApi } from '../GhosttyTerminalModel';
import type { LinkUnderlineGeometry } from './LinkUnderlineOverlay';
import type { TerminalLinkHit } from './terminalLinks';
import { terminalLinkReplayStamp } from './terminalLinksLoader';

export type LazyTerminalLinksOptions = {
  readonly target: HTMLElement;
  readonly keyTarget: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** Whether the platform's link modifier (Cmd, or Ctrl elsewhere) is down. */
  readonly isModifier: (event: { readonly metaKey: boolean; readonly ctrlKey: boolean }) => boolean;
  readonly model: Pick<
    GhosttyTerminalModelApi,
    'linkSource' | 'cols' | 'rows' | 'modes' | 'revision' | 'viewportOriginLine'
  >;
  /** The pane's scrollbar; the pointer over it belongs to the scrollbar. */
  readonly scrollbar: Node;
  readonly geometry: () => LinkUnderlineGeometry;
  readonly onActivate: (hit: TerminalLinkHit) => void;
};

/** What the lazily loaded link machinery offers its owner. */
export interface ActiveTerminalLinks {
  /** Takes over a pointer or key event that happened while this loaded. */
  ingest(event: Event): void;
  invalidate(): void;
  dispose(): void;
}

const MAX_QUEUED_EVENTS = 64;

/**
 * Link hover and activation, loaded on demand. A terminal the pointer never
 * crosses pays for a few listeners; the detection, hit-testing, underline and
 * activation code arrives with the first pointer movement or press over it, and
 * takes over the events that happened while it loaded, so the first
 * Cmd/Ctrl-click does not need a second one.
 *
 * Everything lives in the constructor's closure: this class is part of the
 * first terminal's chunk, and closure variables minify where members do not.
 */
export class LazyTerminalLinks {
  readonly ingest: (event: Event) => void;
  /** The cells under the pointer changed meaning (output, scroll). */
  readonly invalidate: () => void;
  readonly dispose: () => void;

  constructor(options: LazyTerminalLinksOptions) {
    const { target, keyTarget } = options;
    let active: ActiveTerminalLinks | null = null;
    // Non-null exactly while the code loads: what happened meanwhile.
    let queue: Event[] | null = null;
    // The latest pointer event over the pane; null once the pointer left.
    let last: PointerEvent | null = null;
    let hearing = false;
    let disposed = false;
    let clickStamp: string | null = null;

    // A new press replaces the queued click, so only the latest one replays, judged by the
    // content and geometry it was made on.
    const push = (event: Event): void => {
      if (event.type === 'pointerdown') {
        clickStamp = terminalLinkReplayStamp(options);
        if (queue)
          queue = queue.filter(({ type }) => type !== 'pointerdown' && type !== 'pointerup');
      }
      queue?.push(event);
      if (queue && queue.length > MAX_QUEUED_EVENTS) queue.shift();
    };

    // Releases and keys are only worth hearing while the code loads.
    const hear = (on: boolean): void => {
      if (on === hearing) return;
      hearing = on;
      if (on) {
        target.addEventListener('pointerup', onRelease);
        keyTarget.addEventListener('keydown', onKey);
        keyTarget.addEventListener('keyup', onKey);
        keyTarget.addEventListener('blur', onLeave);
      } else {
        target.removeEventListener('pointerup', onRelease);
        keyTarget.removeEventListener('keydown', onKey);
        keyTarget.removeEventListener('keyup', onKey);
        keyTarget.removeEventListener('blur', onLeave);
      }
    };

    const onPointer = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      if (event.type === 'pointerdown' && event.button) return;
      last = event;
      if (queue) push(event);
      else void load([event]);
    };

    const onRelease = (event: PointerEvent): void => {
      if (last) push(event);
    };

    const onKey = (event: KeyboardEvent): void => {
      if (last && queue) push(event);
    };

    // Nothing that happened before the pointer left is worth replaying.
    const onLeave = (): void => {
      last = null;
      if (queue) queue.length = 0;
      clickStamp = null;
    };

    const detach = (): void => {
      target.removeEventListener('pointermove', onPointer);
      target.removeEventListener('pointerdown', onPointer);
      target.removeEventListener('pointerleave', onLeave);
      target.removeEventListener('pointercancel', onLeave);
      hear(false);
    };

    const load = async (seed: Event[]): Promise<void> => {
      if (active || queue || disposed) return;
      queue = seed;
      if (seed.some((event) => event.type === 'pointerdown'))
        clickStamp = terminalLinkReplayStamp(options);
      hear(true);
      try {
        const { createTerminalLinks } = await import('./terminalLinksRuntime');
        if (disposed) return;
        const links = createTerminalLinks(options);
        active = links;
        const pending = queue ?? [];
        detach();
        last = null;
        const stale = clickStamp !== null && clickStamp !== terminalLinkReplayStamp(options);
        for (const event of pending) {
          if (stale && (event.type === 'pointerdown' || event.type === 'pointerup')) continue;
          links.ingest(event);
        }
      } catch (error) {
        console.error('[lut] terminal link support failed to load:', error);
      } finally {
        queue = null;
        clickStamp = null;
        if (!active) hear(false);
      }
    };

    target.addEventListener('pointermove', onPointer);
    target.addEventListener('pointerdown', onPointer);
    target.addEventListener('pointerleave', onLeave);
    target.addEventListener('pointercancel', onLeave);

    this.ingest = (event) => {
      if (active) return active.ingest(event);
      if (event.type === 'pointermove' || event.type === 'pointerdown')
        onPointer(event as PointerEvent);
      else if (event.type === 'pointerup') onRelease(event as PointerEvent);
      else if (event.type === 'keydown' || event.type === 'keyup') onKey(event as KeyboardEvent);
      else onLeave();
    };
    this.invalidate = () => active?.invalidate();
    this.dispose = () => {
      if (disposed) return;
      disposed = true;
      detach();
      active?.dispose();
      active = null;
      last = null;
      queue = null;
    };
  }
}
