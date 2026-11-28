import type { Tab } from '@/modules/navigation';
import { type ProfilesList, useProfiles } from '@/modules/profiles';
import { findLeaf } from '@/modules/terminal/lib/panes';
import {
  HOST_RUNTIME,
  setContextRuntime,
  type ToolRuntime,
  useToolRuntimes,
} from '@/modules/workspace';
import { useEffect, useState } from 'react';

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
): { leafId: number; profileId: string | undefined } | null {
  if (!activeTab) return null;
  if (activeTab.kind === 'terminal') {
    const leaf = findLeaf(activeTab.paneTree, activeTab.activeLeafId);
    return leaf ? { leafId: leaf.id, profileId: leaf.profileId } : null;
  }
  const leafId = lastLeafBySpace[activeTab.spaceId];
  if (leafId === undefined) return null;
  for (const tab of tabs) {
    if (tab.kind !== 'terminal' || tab.spaceId !== activeTab.spaceId) continue;
    const leaf = findLeaf(tab.paneTree, leafId);
    if (leaf) return { leafId: leaf.id, profileId: leaf.profileId };
  }
  return null;
}

/**
 * Keeps the tools' context runtime (ADR-009) in step with the active tab: where the focused pane's shell runs, or
 * for a tab without a terminal, where the last focused pane of the same Space runs. Nothing carries over from
 * another Space.
 */
export function useToolsRuntime(activeTab: Tab | undefined, tabs: Tab[]): void {
  const profiles = useProfiles();
  const panes = useToolRuntimes((s) => s.panes);
  const [lastLeafBySpace, setLastLeafBySpace] = useState<Record<string, number>>({});
  const focused = activeTab?.kind === 'terminal' ? activeTab : null;
  if (focused && lastLeafBySpace[focused.spaceId] !== focused.activeLeafId) {
    setLastLeafBySpace({ ...lastLeafBySpace, [focused.spaceId]: focused.activeLeafId });
  }
  const leaf = contextLeaf(activeTab, tabs, lastLeafBySpace);
  const runtime = leaf
    ? (panes[leaf.leafId] ?? profileRuntime(profiles, leaf.profileId))
    : HOST_RUNTIME;
  useEffect(() => setContextRuntime(runtime), [runtime]);
}
