import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useRovingFocus } from '@/lib/useRovingFocus';
import { cn } from '@/lib/utils';
import { FolderIcon, GitBranchIcon } from '@lut/lut-icons';
import { RailDot } from './RailDot';
import { ChangesCount } from './SidebarRail';
import type { RailFit } from './sidebarWidth';
import type { SidebarViewId } from './types';

type Props = {
  /** The view open beside the rail; null while the sidebar's panel is closed. */
  activeView: SidebarViewId | null;
  onSelectView: (view: SidebarViewId) => void;
  changedCount: number;
  /** How the rail's width lets them lay out (`railFit`); stacked by default. */
  layout?: RailFit['views'];
};

/** "3 changes", "1 change". */
const changes = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`;

/** Renders the rail's Files and Git buttons, which open or close their view; stacked, or in a row on a wide rail. */
export function CompactViewButtons({ activeView, onSelectView, changedCount, layout = 'stacked' }: Props) {
  const stacked = layout === 'stacked';
  const items = [
    { id: 'explorer', name: 'Files', label: 'Files', tip: 'Files', icon: FolderIcon, count: 0 },
    {
      id: 'source-control',
      name: 'Git',
      label: changedCount > 0 ? `Git, ${changes(changedCount)}` : 'Git',
      tip: changedCount > 0 ? `Git · ${changes(changedCount)}` : 'Git',
      icon: GitBranchIcon,
      count: changedCount,
    },
  ] as const;
  // One Tab stop, the arrow keys move between the two.
  const roving = useRovingFocus(
    items.map((item) => item.id),
    activeView,
    stacked ? 'vertical' : 'horizontal',
  );

  return (
    <fieldset
      {...roving.group}
      className={cn(
        'm-0 flex min-w-0 shrink-0 border-0 p-0',
        stacked ? 'flex-col items-center gap-1' : 'w-full gap-0.5',
      )}
    >
      <legend className="sr-only">Sidebar views</legend>
      {/* Every layout keeps the same elements, so a focused button keeps its focus when the rail crosses one. */}
      {items.map((item) => (
        <Tooltip key={item.id}>
          <TooltipTrigger asChild>
            <Button
              variant="rail"
              size={stacked ? 'icon-sm' : 'sm'}
              aria-label={item.label}
              aria-pressed={activeView === item.id}
              {...roving.item(item.id)}
              onClick={() => onSelectView(item.id)}
              className={cn('relative', !stacked && 'min-w-0 flex-1 shrink')}
            >
              <item.icon size="sm" />
              {layout === 'labels' ? <span>{item.name}</span> : null}
              {item.count > 0 && stacked ? <RailDot data-slot="changes-dot" className="bg-warning" /> : null}
              {item.count > 0 && !stacked ? <ChangesCount count={item.count} active={activeView === item.id} /> : null}
            </Button>
          </TooltipTrigger>
          {/* With their labels they name themselves, as the sidebar's switcher does. */}
          {layout === 'labels' ? null : (
            <TooltipContent side={stacked ? 'right' : 'top'} sideOffset={6}>
              {item.tip}
            </TooltipContent>
          )}
        </Tooltip>
      ))}
    </fieldset>
  );
}
