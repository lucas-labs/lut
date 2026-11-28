import type { Tab } from '@/modules/navigation';
import { type ProfilesList, useProfiles } from '@/modules/profiles';
import { findLeaf, type LeafNode } from '@/modules/terminal/lib/panes';
import {
  HOST_RUNTIME,
  setContextRuntime,
  type ToolRuntime,
  useToolRuntimes,
} from '@/modules/workspace';
import { useEffect, useState } from 'react';
import type { SpaceMeta } from './store';
import { useSpaces } from './useSpaces';

/**
 * The runtime of a pane whose shell has not started yet (a restored tab): its profile's distro when it names one.
 * Until the shell reports, anything else is the host.
 */
export function profileRuntime(
  profiles: ProfilesList | null,
  profileId: string | undefined,
): ToolRuntime {
  const id = profileId ?? profiles?.defaultProfileId ?? undefined;
  const profile = id ? profiles?.profiles.find((p) => p.id === id) : undefined;
  const environment = profile?.environment;
  return environment?.kind === 'wsl' && environment.distro
    ? { kind: 'wsl', distro: environment.distro }
    : HOST_RUNTIME;
}

/** The pane that sets the tools' context: the active terminal's focused pane, else the Space's last focused one. */
export function contextLeaf(
  activeTab: Tab | undefined,
  tabs: Tab[],
  lastLeafBySpace: Readonly<Record<string, number>>,
): LeafNode | null {
  if (!activeTab) return null;
  if (activeTab.kind === 'terminal')
    return findLeaf(activeTab.paneTree, activeTab.activeLeafId) ?? null;
  const leafId = lastLeafBySpace[activeTab.spaceId];
  if (leafId === undefined) return null;
  for (const tab of tabs) {
    if (tab.kind !== 'terminal' || tab.spaceId !== activeTab.spaceId) continue;
    const leaf = findLeaf(tab.paneTree, leafId);
    if (leaf) return leaf;
  }
  return null;
}

/**
 * The folder the tools (Files, Git, editor, LSP) look at (E16-13): a Space whose tools follow it uses its root; else
 * the context pane's folder (the focused one, or the Space's last focused one for a tab without a terminal), else the
 * root. Home when there is none.
 */
export function toolsFolder({
  space,
  leaf,
  home,
}: {
  /** The active tab's Space. */
  space: SpaceMeta | undefined;
  leaf: LeafNode | null;
  home: string | null;
}): string | null {
  const root = space?.root ?? null;
  if (space?.toolsFollow === 'space') return root ?? home;
  return leaf?.cwd ?? root ?? home;
}

/**
 * The tools' context (ADR-009), derived from the active tab every time: its Space decides whether the tools follow
 * the pane or the root, and the context pane sets where they run. Nothing carries over from another Space.
 */
export function useToolsContext(activeTab: Tab | undefined, tabs: Tab[], home: string | null) {
  const profiles = useProfiles();
  const panes = useToolRuntimes((s) => s.panes);
  const space = useSpaces((s) => s.spaces.find((x) => x.id === activeTab?.spaceId));
  const [lastLeafBySpace, setLastLeafBySpace] = useState<Record<string, number>>({});
  const focused = activeTab?.kind === 'terminal' ? activeTab : null;
  if (focused && lastLeafBySpace[focused.spaceId] !== focused.activeLeafId) {
    setLastLeafBySpace({ ...lastLeafBySpace, [focused.spaceId]: focused.activeLeafId });
  }
  const leaf = contextLeaf(activeTab, tabs, lastLeafBySpace);
  const runtime = leaf
    ? (panes[leaf.id] ?? profileRuntime(profiles, leaf.profileId))
    : HOST_RUNTIME;
  useEffect(() => setContextRuntime(runtime), [runtime]);

  return {
    toolsFolder: toolsFolder({ space, leaf, home }),
    /** The active tab's Space points its tools at its root. */
    followsSpace: space?.toolsFollow === 'space',
  };
}
