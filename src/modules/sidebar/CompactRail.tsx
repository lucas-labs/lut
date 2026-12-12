import { AppLogo } from '@/components/AppLogo';
import { cn } from '@/lib/utils';
import { ChosenIcon } from '@/modules/icons';
import { IS_MAC, useDragRegion } from '@/modules/platform';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { RAIL_MIN_WIDTH, type RailFit, railFit } from './sidebarWidth';

type Props = {
  /** The Spaces view in its compact form, or as the sidebar's rows when `names`. */
  spaces: (names: boolean) => ReactNode;
  /** The active space's tabs in their compact form, or as the tab column when `names`; null with horizontal tabs. */
  tabs: ((names: boolean) => ReactNode) | null;
  /** The buttons that open the sidebar's views beside the rail, at its bottom, laid out as `layout` says. */
  views: (layout: RailFit['views']) => ReactNode;
  /** The active Space group: its icon, when it has one, leads the narrow rail in place of lut's mark. */
  group?: { name: string; icon?: string };
};

/** Renders the compact sidebar: Spaces, tabs and the Files and Git buttons; widened, as the sidebar's rows. */
export function CompactRail({ spaces, tabs, views, group }: Props) {
  // The rail's background drags the window; its buttons stay buttons.
  const drag = useDragRegion();
  const { ref, fit } = useRailFit();
  const wide = fit.views !== 'stacked';
  return (
    <nav
      ref={ref}
      aria-label="Compact sidebar"
      data-tauri-drag-region={drag}
      // Widened, the Spaces' header starts at the top, level with the views' header beside the rail.
      className={cn('flex h-full min-h-0 flex-col items-center gap-1', fit.names ? 'pb-2' : 'py-2')}
    >
      {/* macOS's traffic lights sit over the rail's top: the rail starts below them, 40px down, and their
          row drags the window. */}
      {IS_MAC ? <span data-tauri-drag-region data-slot="rail-traffic-lights" className="h-7 w-full shrink-0" /> : null}
      {/* The active group's icon, or lut's compact mark as the wordmark leads the title bar, leads the narrow rail;
          widened, the Spaces' header leads it. */}
      {fit.names ? null : (
        <span
          data-slot="rail-logo"
          data-tauri-drag-region={drag}
          className="mb-1 flex h-6 shrink-0 items-center text-muted-foreground"
        >
          <ChosenIcon icon={group?.icon} size="sm" fallback={<AppLogo compact size="sm" />} />
          {group?.icon ? <span className="sr-only">{group.name}</span> : null}
        </span>
      )}
      <div
        data-slot="rail-groups"
        data-tauri-drag-region={drag}
        className={cn('flex min-h-0 flex-1 flex-col gap-1', fit.names ? 'items-stretch self-stretch' : 'items-center')}
      >
        <div
          data-slot="rail-spaces"
          data-tauri-drag-region={drag}
          className={cn('flex min-h-0 flex-col', tabs && 'max-h-1/2')}
        >
          {spaces(fit.names)}
        </div>
        {tabs ? (
          <>
            <span
              aria-hidden
              data-slot="rail-separator"
              className={cn('my-1 h-px shrink-0 bg-border', fit.names ? 'mx-3' : 'w-4')}
            />
            <div data-slot="rail-tabs" data-tauri-drag-region={drag} className="flex max-h-1/2 min-h-0 flex-col">
              {tabs(fit.names)}
            </div>
          </>
        ) : null}
      </div>
      <div
        data-slot="rail-views"
        data-tauri-drag-region={drag}
        className={cn('mt-1 flex shrink-0 flex-col', wide ? 'self-stretch px-1.5' : 'items-center')}
      >
        {views(fit.views)}
      </div>
    </nav>
  );
}

/**
 * Follows the rail's width and returns how it lays out at it; only a change of layout renders the rail again, not
 * every pixel of a drag.
 */
function useRailFit() {
  const ref = useRef<HTMLElement | null>(null);
  const [names, setNames] = useState(false);
  const [views, setViews] = useState<RailFit['views']>(() => railFit(RAIL_MIN_WIDTH).views);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width === undefined) return;
      const next = railFit(width);
      setNames(next.names);
      setViews(next.views);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, fit: { names, views } };
}
