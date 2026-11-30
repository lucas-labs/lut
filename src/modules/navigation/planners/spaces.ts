import { leafIds } from '@/modules/terminal/lib/panes';
import type { Tab, TerminalTab } from '../types';

/**
 * Plans the removal of a deleted space's tabs. When the active tab goes with it, the now-active `fallbackSpaceId`'s
 * last tab takes over, or none when that space is empty. Returns null when there is nothing to remove.
 */
export function planSpaceRemoval(
  tabs: Tab[],
  currentActiveId: number | null,
  spaceId: string,
  fallbackSpaceId: string,
): { tabs: Tab[]; disposeLeafIds: number[]; activeId: number | null } | null {
  const removed = tabs.filter((t) => t.spaceId === spaceId);
  if (removed.length === 0) return null;
  const disposeLeafIds = removed
    .filter((t) => t.kind === 'terminal')
    .flatMap((t) => leafIds((t as TerminalTab).paneTree));
  const next = tabs.filter((t) => t.spaceId !== spaceId);
  let activeId = currentActiveId;
  if (!next.some((t) => t.id === currentActiveId)) {
    const inFallback = next.filter((t) => t.spaceId === fallbackSpaceId);
    activeId = inFallback[inFallback.length - 1]?.id ?? null;
  }
  return { tabs: next, disposeLeafIds, activeId };
}
