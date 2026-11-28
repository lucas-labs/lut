import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useRovingFocus } from '@/lib/useRovingFocus';
import { cn } from '@/lib/utils';
import { useDragRegion } from '@/modules/platform';
import { FolderIcon, GitBranchIcon, type LutIconComponent, SpacesIcon } from '@lut/lut-icons';
import { RailDot } from './RailDot';
import type { SidebarFit } from './sidebarWidth';
import type { SidebarViewId } from './types';

type RailItem = {
  id: SidebarViewId;
  label: string;
  icon: LutIconComponent;
  badge?: number;
};

type Props = {
  /** How the sidebar's width lets the switcher lay out (`sidebarFit`); with labels by default. */
  layout?: SidebarFit['switcher'];
  activeView: SidebarViewId;
  onSelectView: (view: SidebarViewId) => void;
  changedCount: number;
};

/**
 * The sidebar's view switcher, at its bottom (E11-02 design). A narrowed sidebar drops the labels (each view's name in
 * its tooltip), then stacks the buttons.
 */
export function SidebarRail({ layout = 'labels', activeView, onSelectView, changedCount }: Props) {
  const items: RailItem[] = [
    { id: 'spaces', label: 'Spaces', icon: SpacesIcon },
    { id: 'explorer', label: 'Files', icon: FolderIcon },
    { id: 'source-control', label: 'Git', icon: GitBranchIcon, badge: changedCount },
  ];
  // One Tab stop, the arrow keys move between the views (E27-13).
  const roving = useRovingFocus(
    items.map((item) => item.id),
    activeView,
    layout === 'stacked' ? 'vertical' : 'horizontal',
  );
  // The strip's background, between its buttons, drags the window.
  const drag = useDragRegion();

  return (
    <div
      role="tablist"
      aria-label="Sidebar view"
      {...roving.group}
      data-tauri-drag-region={drag}
      className={cn('flex shrink-0 gap-0.5 border-t border-border p-1.5', layout === 'stacked' && 'flex-col')}
    >
      {items.map((item) => {
        const isActive = item.id === activeView;
        const badge = item.badge ?? 0;
        const button = (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            {...roving.item(item.id)}
            onClick={() => onSelectView(item.id)}
            className={cn(
              'relative flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 text-xs whitespace-nowrap outline-none transition-colors',
              layout === 'stacked' && 'flex-none',
              'focus-visible:ring-1 focus-visible:ring-ring',
              isActive ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <item.icon size="sm" className="shrink-0" />
            <span className={cn(layout !== 'labels' && 'sr-only')}>{item.label}</span>
            {/* Stacked, there is no room for the count: a dot, as on the compact rail, and the count in the tooltip. */}
            {badge > 0 && layout === 'stacked' ? <RailDot className="bg-warning" /> : null}
            {badge > 0 && layout !== 'stacked' ? (
              <span
                className={cn(
                  'rounded-full px-[5px] text-[10px] leading-[15px] tabular-nums text-muted-foreground',
                  isActive ? 'bg-popover' : 'bg-accent',
                )}
              >
                {badge > 99 ? '99+' : badge}
              </span>
            ) : null}
          </button>
        );
        return layout === 'labels' ? (
          button
        ) : (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent side={layout === 'stacked' ? 'right' : 'top'}>
              {badge > 0 ? `${item.label} · ${badge} ${badge === 1 ? 'change' : 'changes'}` : item.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
