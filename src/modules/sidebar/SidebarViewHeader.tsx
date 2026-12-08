import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useDragRegion } from '@/modules/platform';
import { createContext, type ReactNode, useContext } from 'react';
import { RAIL_MIN_WIDTH } from './sidebarWidth';

/** Where macOS's traffic lights sit in the sidebar's header row: its corner, past the rail, or not there (null). */
export type SidebarTrafficLights = 'corner' | 'rail' | null;

type HeaderRow = {
  lights: SidebarTrafficLights;
  railWidth?: number;
};

const HeaderRowContext = createContext<HeaderRow>({ lights: null });

/** Configures the view headers inside it: `lights` leaves room for the traffic lights. */
export function SidebarHeaderRow({ lights, railWidth, children }: HeaderRow & { children: ReactNode }) {
  return <HeaderRowContext value={{ lights, railWidth }}>{children}</HeaderRowContext>;
}

const HEADER_INSET = { corner: 'h-7 pl-20', rail: 'h-7' } as const;
/** How far in px from the window's edge macOS's traffic lights reach, and the title's inset without them. */
const LIGHTS_REACH = 80;
const TITLE_INSET = 18;

/**
 * Renders a sidebar view's title and actions; `titleHint` shows on hovering the title. Drags the window as the tabs'
 * header does.
 */
export function SidebarViewHeader({
  title,
  titleHint,
  children,
}: {
  title: string;
  titleHint?: string;
  children?: ReactNode;
}) {
  const { lights, railWidth = RAIL_MIN_WIDTH } = useContext(HeaderRowContext);
  const drag = useDragRegion() === '';
  return (
    <TooltipProvider delayDuration={800} skipDelayDuration={300}>
      <div
        // `deep`: the title drags the window too, the actions stay buttons.
        data-tauri-drag-region={drag ? 'deep' : undefined}
        className={cn(
          'flex shrink-0 items-center gap-2 overflow-hidden pr-1.5',
          lights ? HEADER_INSET[lights] : 'h-[30px] pl-[18px]',
        )}
        // Past the rail, the title starts where the lights end, or as usual once the rail is wider than they reach.
        style={lights === 'rail' ? { paddingLeft: Math.max(TITLE_INSET, LIGHTS_REACH - railWidth) } : undefined}
      >
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={titleHint}>
          {title}
        </span>
        {children}
      </div>
    </TooltipProvider>
  );
}

/** Renders an icon button for a sidebar view's header, with `label` as its tooltip. */
export function SidebarHeaderAction({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
