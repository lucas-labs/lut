import {
  type CloseManyHazards,
  type CloseManyKind,
  type CloseManyPending,
  deletedPathTabs,
  evaluateCloseHazards,
  hasCloseManyHazards,
  hasNewCloseManyHazards,
} from '@/app/hooks/tabCloseGuards';
import { hasUnsavedChanges } from '@/modules/navigation';
import { usePreferencesStore } from '@/modules/settings/preferences';
import { canArchive, canRemoveGroup, spacesIn, useSpaces } from '@/modules/spaces';
import {
  type CloseTabsPlan,
  planCloseOtherTabs,
  planCloseTabsToRight,
  type Tab,
} from '@/modules/tabs';
import { leafHasForegroundProcess, leafIds } from '@/modules/terminal';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

function sameIds(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function confirmRunningTerminal(): boolean {
  return usePreferencesStore.getState().confirmCloseRunningTerminal;
}

type Params = {
  tabs: Tab[];
  activeId: number | null;
  disposeTab: (id: number) => void;
  disposeDeletedTabs: (ids: number[]) => void;
  disposeTabs: (anchorId: number, plan: CloseTabsPlan) => void;
  archiveSpace: (spaceId: string) => void;
  archiveGroup: (groupId: string) => void;
};

/**
 * Guards tab closing: dirty editors and terminals with a live foreground
 * process route through a confirmation dialog instead of closing immediately.
 * Owns the pending-close states the dialogs render from.
 */
export function useTabCloseGuards({
  tabs,
  activeId,
  disposeTab,
  disposeDeletedTabs,
  disposeTabs,
  archiveSpace,
  archiveGroup,
}: Params) {
  const tabsRef = useRef(tabs);
  const activeIdRef = useRef(activeId);
  useLayoutEffect(() => {
    tabsRef.current = tabs;
    activeIdRef.current = activeId;
  }, [tabs, activeId]);
  const [pendingCloseTab, setPendingCloseTab] = useState<number | null>(null);
  const [pendingTerminalCloseTab, setPendingTerminalCloseTab] = useState<number | null>(null);
  const [pendingDeleteTabs, setPendingDeleteTabs] = useState<number[] | null>(null);
  const [pendingCloseMany, setPendingCloseMany] = useState<CloseManyPending | null>(null);
  const [closeManyConfirming, setCloseManyConfirming] = useState(false);
  const closeManyRequestRef = useRef(0);

  const handleClose = useCallback(
    async (id: number) => {
      const t = tabs.find((x) => x.id === id);
      if (t && hasUnsavedChanges(t)) {
        setPendingCloseTab(id);
        return;
      }
      if (t?.kind === 'terminal' && confirmRunningTerminal()) {
        const leaves = leafIds(t.paneTree);
        const checks = await Promise.all(leaves.map(leafHasForegroundProcess));
        if (checks.some(Boolean)) {
          setPendingTerminalCloseTab(id);
          return;
        }
      }
      disposeTab(id);
    },
    [tabs, disposeTab],
  );

  const captureCloseMany = useCallback((closeIds: number[]) => {
    const close = new Set(closeIds);
    const affected = tabsRef.current.filter((tab) => close.has(tab.id));
    return {
      dirtyIds: affected.filter(hasUnsavedChanges).map((tab) => tab.id),
      leafIds: affected
        .filter((tab) => tab.kind === 'terminal')
        .flatMap((tab) => leafIds(tab.paneTree)),
    };
  }, []);

  const evaluateCloseMany = useCallback(
    (closeIds: number[]): Promise<CloseManyHazards> =>
      evaluateCloseHazards(
        () => captureCloseMany(closeIds),
        leafHasForegroundProcess,
        confirmRunningTerminal(),
      ),
    [captureCloseMany],
  );

  const planCloseMany = useCallback(
    (kind: CloseManyKind, anchorId: number) =>
      kind === 'right'
        ? planCloseTabsToRight(tabsRef.current, anchorId, activeIdRef.current)
        : planCloseOtherTabs(tabsRef.current, anchorId, activeIdRef.current),
    [],
  );

  const spaceTabIds = useCallback(
    (spaceId: string) =>
      tabsRef.current.filter((tab) => tab.spaceId === spaceId).map((tab) => tab.id),
    [],
  );

  const groupTabIds = useCallback((groupId: string) => {
    const inGroup = new Set(spacesIn(useSpaces.getState().spaces, groupId).map((s) => s.id));
    return tabsRef.current.filter((tab) => inGroup.has(tab.spaceId)).map((tab) => tab.id);
  }, []);

  const withCurrentActive = useCallback(
    (plan: CloseTabsPlan): CloseTabsPlan => ({
      closeIds: plan.closeIds,
      nextActiveId: activeIdRef.current,
    }),
    [],
  );

  const handleCloseMany = useCallback(
    async (kind: CloseManyKind, anchorId: number) => {
      const plan = planCloseMany(kind, anchorId);
      if (plan.closeIds.length === 0) return;
      const requestId = ++closeManyRequestRef.current;
      const hazards = await evaluateCloseMany(plan.closeIds);
      if (requestId !== closeManyRequestRef.current) return;
      if (hasCloseManyHazards(hazards)) {
        setPendingCloseMany({ kind, anchorId, plan, ...hazards });
        return;
      }
      disposeTabs(anchorId, withCurrentActive(plan));
    },
    [disposeTabs, evaluateCloseMany, planCloseMany, withCurrentActive],
  );

  const handleCloseTabsToRight = useCallback(
    (anchorId: number) => {
      void handleCloseMany('right', anchorId);
    },
    [handleCloseMany],
  );

  const handleCloseOtherTabs = useCallback(
    (anchorId: number) => {
      void handleCloseMany('other', anchorId);
    },
    [handleCloseMany],
  );

  /**
   * Checks the tabs `tabIds()` names again until they stop changing, so a tab moved in during a check is checked too.
   * Returns null when a newer request took over.
   */
  const checkSteady = useCallback(
    async (tabIds: () => number[], requestId: number) => {
      let closeIds = tabIds();
      let hazards = await evaluateCloseMany(closeIds);
      if (requestId !== closeManyRequestRef.current) return null;
      for (let now = tabIds(); !sameIds(now, closeIds); now = tabIds()) {
        closeIds = now;
        hazards = await evaluateCloseMany(closeIds);
        if (requestId !== closeManyRequestRef.current) return null;
      }
      return { closeIds, hazards };
    },
    [evaluateCloseMany],
  );

  /**
   * Runs `archive`, after asking with `ask` when the tabs it closes, `tabIds()`, hold unsaved changes or running
   * programs.
   */
  const guardArchive = useCallback(
    async (
      tabIds: () => number[],
      ask: (closeIds: number[], hazards: CloseManyHazards) => void,
      archive: () => void,
    ) => {
      const checked = await checkSteady(tabIds, ++closeManyRequestRef.current);
      if (!checked) return;
      if (hasCloseManyHazards(checked.hazards)) ask(checked.closeIds, checked.hazards);
      else archive();
    },
    [checkSteady],
  );

  /** Archives a Space, asking first when its tabs hold unsaved changes or running programs. */
  const handleArchiveSpace = useCallback(
    async (spaceId: string) => {
      if (!canArchive(useSpaces.getState(), spaceId)) return;
      await guardArchive(
        () => spaceTabIds(spaceId),
        (closeIds, hazards) => {
          const spaceName = useSpaces.getState().spaces.find((s) => s.id === spaceId)?.name ?? '';
          setPendingCloseMany({ kind: 'archive', spaceId, spaceName, closeIds, ...hazards });
        },
        () => archiveSpace(spaceId),
      );
    },
    [archiveSpace, guardArchive, spaceTabIds],
  );

  /** Archives a Space group, asking first when its Spaces' tabs hold unsaved changes or running programs. */
  const handleArchiveGroup = useCallback(
    async (groupId: string) => {
      if (!canRemoveGroup(useSpaces.getState().groups, groupId)) return;
      await guardArchive(
        () => groupTabIds(groupId),
        (closeIds, hazards) => {
          const groupName = useSpaces.getState().groups.find((g) => g.id === groupId)?.name ?? '';
          setPendingCloseMany({ kind: 'archiveGroup', groupId, groupName, closeIds, ...hazards });
        },
        () => archiveGroup(groupId),
      );
    },
    [archiveGroup, guardArchive, groupTabIds],
  );

  const confirmCloseMany = useCallback(async () => {
    if (pendingCloseMany === null) return;
    const requestId = ++closeManyRequestRef.current;
    setCloseManyConfirming(true);
    // A Space's or a group's tabs are read again until they stop changing: one opened or moved in since is closed
    // too, so it is checked too.
    const current = pendingCloseMany;
    let pending: typeof current;
    let hazards: CloseManyHazards;
    if (current.kind === 'archive' || current.kind === 'archiveGroup') {
      const tabIds =
        current.kind === 'archive'
          ? () => spaceTabIds(current.spaceId)
          : () => groupTabIds(current.groupId);
      const checked = await checkSteady(tabIds, requestId);
      if (!checked) return;
      pending = { ...current, closeIds: checked.closeIds };
      hazards = checked.hazards;
    } else {
      hazards = await evaluateCloseMany(current.plan.closeIds);
      if (requestId !== closeManyRequestRef.current) return;
      pending = current;
    }
    if (hasNewCloseManyHazards(pending, hazards)) {
      setPendingCloseMany({ ...pending, ...hazards });
      setCloseManyConfirming(false);
      return;
    }
    if (pending.kind === 'archive') archiveSpace(pending.spaceId);
    else if (pending.kind === 'archiveGroup') archiveGroup(pending.groupId);
    else disposeTabs(pending.anchorId, withCurrentActive(pending.plan));
    setPendingCloseMany(null);
    setCloseManyConfirming(false);
  }, [
    pendingCloseMany,
    archiveSpace,
    archiveGroup,
    checkSteady,
    disposeTabs,
    evaluateCloseMany,
    spaceTabIds,
    groupTabIds,
    withCurrentActive,
  ]);

  const cancelCloseMany = useCallback(() => {
    closeManyRequestRef.current += 1;
    setPendingCloseMany(null);
    setCloseManyConfirming(false);
  }, []);

  const confirmClose = useCallback(() => {
    if (pendingCloseTab !== null) {
      disposeTab(pendingCloseTab);
      setPendingCloseTab(null);
    }
  }, [pendingCloseTab, disposeTab]);

  const cancelClose = useCallback(() => {
    setPendingCloseTab(null);
  }, []);

  const confirmTerminalClose = useCallback(() => {
    if (pendingTerminalCloseTab !== null) disposeTab(pendingTerminalCloseTab);
    setPendingTerminalCloseTab(null);
  }, [pendingTerminalCloseTab, disposeTab]);

  const cancelTerminalClose = useCallback(() => {
    setPendingTerminalCloseTab(null);
  }, []);

  const confirmDeleteClose = useCallback(() => {
    if (pendingDeleteTabs !== null) {
      disposeDeletedTabs(pendingDeleteTabs);
      setPendingDeleteTabs(null);
    }
  }, [pendingDeleteTabs, disposeDeletedTabs]);

  const cancelDeleteClose = useCallback(() => {
    setPendingDeleteTabs(null);
  }, []);

  const handlePathsDeleted = useCallback(
    (paths: string[]) => {
      const affected = deletedPathTabs(tabsRef.current, paths);
      disposeDeletedTabs(affected.cleanIds);
      if (affected.dirtyIds.length > 0) {
        setPendingDeleteTabs((current) => [...new Set([...(current ?? []), ...affected.dirtyIds])]);
      }
    },
    [disposeDeletedTabs],
  );

  return {
    pendingCloseTab,
    pendingTerminalCloseTab,
    pendingDeleteTabs,
    pendingCloseMany,
    closeManyConfirming,
    handleClose,
    handleCloseTabsToRight,
    handleCloseOtherTabs,
    handleArchiveSpace,
    handleArchiveGroup,
    confirmClose,
    cancelClose,
    confirmTerminalClose,
    cancelTerminalClose,
    confirmDeleteClose,
    cancelDeleteClose,
    confirmCloseMany,
    cancelCloseMany,
    handlePathsDeleted,
  };
}
