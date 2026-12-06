import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { createContext, type ReactNode, useContext } from 'react';

/** Where macOS's traffic lights sit in the sidebar's header row: its corner, past the rail, or not there (null). */
export type SidebarTrafficLights = 'corner' | 'rail' | null;

type HeaderRow = { lights: SidebarTrafficLights; drag: boolean };

const HeaderRowContext = createContext<HeaderRow>({ lights: null, drag: false });

/** Configures the view headers inside it: `drag` drags the window; `lights` leaves room for the traffic lights. */
export function SidebarHeaderRow({ lights, drag, children }: HeaderRow & { children: ReactNode }) {
  return <HeaderRowContext value={{ lights, drag }}>{children}</HeaderRowContext>;
}

const HEADER_INSET = { corner: 'h-7 pl-20', rail: 'h-7 pl-12' } as const;

/** Renders a sidebar view's title and actions; `titleHint` shows on hovering the title. */
export function SidebarViewHeader({
  title,
  titleHint,
  children,
}: {
  title: string;
  titleHint?: string;
  children?: ReactNode;
}) {
  const { lights, drag } = useContext(HeaderRowContext);
  return (
    <TooltipProvider delayDuration={800} skipDelayDuration={300}>
      <div
        // `deep`: the title drags the window too, the actions stay buttons.
        data-tauri-drag-region={drag ? 'deep' : undefined}
        className={cn(
          'flex shrink-0 items-center gap-2 overflow-hidden pr-1.5',
          lights ? HEADER_INSET[lights] : 'h-[30px] pl-[18px]',
        )}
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
