import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';
import { AGENT_LAUNCHERS, AgentIcon, type AgentLaunchRequest } from '@/modules/agents';
import {
  offersProfiles,
  ProfileIcon,
  ProfileMenuItems,
  type ProfilesList,
  useProfiles,
  visibleProfiles,
} from '@/modules/profiles';
import { usePreferencesStore } from '@/modules/settings/preferences';
import { ShortcutKeys, useShortcutLabel } from '@/modules/shortcuts';
import { ChevronIcon, TerminalIcon } from '@lut/lut-icons';
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { RootChip } from './RootChip';
import { SpacePattern } from './SpacePattern';

type Props = {
  /** Undefined until the Spaces are read. */
  spaceName: string | undefined;
  /** The Space's root; null when it has none. */
  root: string | null;
  onRootChange: (root: string | null) => void;
  /** A terminal with the default profile. */
  onNewTab: () => void;
  onNewWithProfile: (profileId: string) => void;
  onLaunchAgent: (request: AgentLaunchRequest) => void;
};

/** The full layout's padding, top and bottom (`pt-14 pb-10`). */
const FULL_PADDING_Y = 56 + 40;

/**
 * What the workspace shows while the active Space has no tabs (E16-14 design): a pattern behind, the Space's root, and
 * what to open next: a terminal with the default profile, an agent, or another profile. When that does not fit the
 * workspace's height, a short version takes its place, centred: the title, the root, then a new tab and a new agent,
 * each with a menu for the others.
 */
export function EmptySpace({
  spaceName = 'This Space',
  root,
  onRootChange,
  onNewTab,
  onNewWithProfile,
  onLaunchAgent,
}: Props) {
  const profiles = useProfiles();
  const commands = usePreferencesStore((s) => s.agentLaunchCommands);
  const shortcut = useShortcutLabel('tab.new');
  // The default profile comes first; until the profiles are listed, the plain "New tab".
  const listed = offersProfiles(profiles) ? profiles : null;
  const [main, ...others] = listed ? visibleProfiles(listed) : [];
  const launch = (agent: (typeof AGENT_LAUNCHERS)[number]['id']) =>
    onLaunchAgent({ agent, command: commands[agent], instances: 1 });

  const section = useRef<HTMLElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const short = useTooShort(section, full);
  const title = <h2 className="text-[18px] leading-6.5 font-semibold text-foreground">{spaceName} is empty</h2>;

  return (
    <section
      ref={section}
      aria-label={`${spaceName} has no tabs`}
      className={cn(
        'relative flex h-full min-h-0 w-full overflow-auto bg-background px-8',
        short ? 'py-6' : 'pt-14 pb-10',
      )}
    >
      <SpacePattern />
      {/* Kept laid out while the short version shows, out of sight, so its height says when it fits again. */}
      <div
        ref={full}
        aria-hidden={short || undefined}
        inert={short}
        className={cn(
          // Hidden, `inset-x-8` alone sets its width (a `w-full` would add the padding), so it lays out as when shown.
          'flex max-w-110 flex-col items-start',
          short ? 'invisible absolute inset-x-8 top-0 mx-auto' : 'relative m-auto w-full',
        )}
      >
        <div className="flex size-10 items-center justify-center rounded-lg border border-dashed border-muted-foreground/75 text-muted-foreground">
          <TerminalIcon size="md" />
        </div>
        <div className="mt-4">{title}</div>
        <p className="mt-1.5 text-[13px] leading-5 text-muted-foreground">
          Open a terminal or start an agent to keep working.
        </p>
        <div className="mt-3 w-full">
          <RootChip root={root} onCommit={onRootChange} />
        </div>
        <Button
          variant="outline"
          size="xl"
          className="mt-6 w-full min-w-0 justify-start overflow-hidden"
          onClick={onNewTab}
        >
          <NewTabLabel main={main} iconSize="md" />
          {shortcut ? (
            <Kbd className="ml-auto">
              <ShortcutKeys label={shortcut} />
            </Kbd>
          ) : null}
        </Button>
        <Group title="Start an agent">
          {AGENT_LAUNCHERS.map((agent) => (
            <Button key={agent.id} variant="outline-subtle" onClick={() => launch(agent.id)}>
              <AgentIcon agent={agent.id} className="text-muted-foreground" />
              {agent.label}
            </Button>
          ))}
        </Group>
        {others.length > 0 ? (
          <Group title="Other profiles">
            {others.map((profile) => (
              <Button key={profile.id} variant="outline-subtle" onClick={() => onNewWithProfile(profile.id)}>
                <ProfileIcon profile={profile} className="text-muted-foreground" />
                {profile.name}
              </Button>
            ))}
          </Group>
        ) : null}
      </div>
      {short ? (
        <div className="relative m-auto flex w-full max-w-110 flex-col items-center gap-3 text-center">
          {title}
          <RootChip root={root} onCommit={onRootChange} />
          <div className="flex flex-wrap justify-center gap-2">
            <SplitButton
              label={<NewTabLabel main={main} iconSize="sm" />}
              onClick={onNewTab}
              menuLabel="New tab with another profile"
              menu={listed ? <ProfileMenuItems list={listed} onPick={onNewWithProfile} /> : null}
            />
            <SplitButton
              label={
                <>
                  <AgentIcon agent={AGENT_LAUNCHERS[0].id} className="text-muted-foreground" />
                  <span>New agent</span>
                  <span className="text-muted-foreground">· {AGENT_LAUNCHERS[0].label}</span>
                </>
              }
              onClick={() => launch(AGENT_LAUNCHERS[0].id)}
              menuLabel="Start another agent"
              menu={AGENT_LAUNCHERS.map((agent) => (
                <DropdownMenuItem key={agent.id} onSelect={() => launch(agent.id)}>
                  <AgentIcon agent={agent.id} />
                  <span className="flex-1">{agent.label}</span>
                </DropdownMenuItem>
              ))}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Whether the full layout is taller than the section can show. */
function useTooShort(section: RefObject<HTMLElement | null>, full: RefObject<HTMLElement | null>): boolean {
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const box = section.current;
    const content = full.current;
    if (!box || !content || typeof ResizeObserver === 'undefined') return;
    // A box not laid out yet (0 high) is not short: nothing is known about it.
    const check = () => setShort(box.clientHeight > 0 && content.offsetHeight + FULL_PADDING_Y > box.clientHeight);
    const observer = new ResizeObserver(check);
    observer.observe(box);
    observer.observe(content);
    check();
    return () => observer.disconnect();
  }, [section, full]);
  return short;
}

/** "New tab · ‹default profile›", with its icon; the plain "New tab" until the profiles are listed. */
function NewTabLabel({
  main,
  iconSize,
}: {
  main: ProfilesList['profiles'][number] | undefined;
  iconSize: 'sm' | 'md';
}) {
  return (
    <>
      {main ? (
        <ProfileIcon profile={main} size={iconSize} className="text-muted-foreground" />
      ) : (
        <TerminalIcon size={iconSize} className="text-muted-foreground" />
      )}
      <span>New tab</span>
      {main ? <span className="min-w-0 truncate text-muted-foreground">· {main.name}</span> : null}
    </>
  );
}

/** A button and, beside it, the menu of its alternatives; without alternatives, the button alone. */
function SplitButton({
  label,
  onClick,
  menuLabel,
  menu,
}: {
  label: ReactNode;
  onClick: () => void;
  menuLabel: string;
  menu: ReactNode;
}) {
  const button = (
    <Button variant="outline" onClick={onClick}>
      {label}
    </Button>
  );
  if (!menu) return button;
  return (
    <ButtonGroup>
      {button}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={menuLabel} title={menuLabel}>
            <ChevronIcon size="xs" rotate={90} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h3 className="mt-6 mb-2 text-[11px] leading-4 font-normal text-muted-foreground">{title}</h3>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </>
  );
}
