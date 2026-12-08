import { type CloseTabsPlan, useNavigationStore } from '@/modules/navigation';
import {
  archiveGroup,
  archiveSpace,
  listenArchiveRequests,
  listenGroupArchiveRequests,
  nextGroup,
  type ProgramsCheck,
  spacesIn,
  useSpaces,
} from '@/modules/spaces';
import type { Tab } from '@/modules/tabs';
import { useCallback, useEffect } from 'react';
import { useTabCloseGuards } from './useTabCloseGuards';

/** The navigation store's current state, for callbacks that must not close over a render's. */
const nav = () => useNavigationStore.getState();

type TabClosingArgs = {
  tabs: Tab[];
  activeId: number | null;
  forgetEditor: (id: number) => void;
  forgetPreview: (id: number) => void;
  /** Makes a Space group active; archiving the active group makes the next one active first. */
  activateGroup: (groupId: string) => void;
};

/** Closes tabs, asking first when unsaved changes or a running program would be lost, and frees what they held. */
export function useTabClosing({
  tabs,
  activeId,
  forgetEditor,
  forgetPreview,
  activateGroup,
}: TabClosingArgs) {
  const disposeTab = useCallback(
    (id: number) => {
      // Terminal-leaf-keyed maps (terminal handles, search controllers) are pruned by
      // useTerminalPanes as the pane trees change; only the tab-id-keyed
      // handles need explicit cleanup here.
      forgetEditor(id);
      forgetPreview(id);
      nav().closeTab(id);
    },
    [forgetEditor, forgetPreview],
  );

  const disposeTabs = useCallback(
    (anchorId: number, plan: CloseTabsPlan) => {
      const closedIds = nav().closeTabs(anchorId, plan);
      for (const id of closedIds) {
        forgetEditor(id);
        forgetPreview(id);
      }
    },
    [forgetEditor, forgetPreview],
  );

  const disposeDeletedTabs = useCallback(
    (ids: number[]) => {
      for (const id of ids) disposeTab(id);
    },
    [disposeTab],
  );

  const archive = useCallback(
    async (spaceId: string, acknowledged: number[], programsAccepted: ProgramsCheck) => {
      const closedIds = nav()
        .tabs.filter((tab) => tab.spaceId === spaceId)
        .map((tab) => tab.id);
      const outcome = await archiveSpace(spaceId, acknowledged, programsAccepted);
      if (outcome === 'archived') {
        for (const id of closedIds) {
          forgetEditor(id);
          forgetPreview(id);
        }
      }
      return outcome;
    },
    [forgetEditor, forgetPreview],
  );

  const archiveWholeGroup = useCallback(
    async (groupId: string, acknowledged: number[], programsAccepted: ProgramsCheck) => {
      const inGroup = new Set(spacesIn(useSpaces.getState().spaces, groupId).map((s) => s.id));
      const closedIds = nav()
        .tabs.filter((tab) => inGroup.has(tab.spaceId))
        .map((tab) => tab.id);
      const leave = (id: string) => {
        const next = nextGroup(useSpaces.getState().groups, id);
        if (next) activateGroup(next.id);
      };
      const outcome = await archiveGroup(groupId, leave, acknowledged, programsAccepted);
      if (outcome === 'archived') {
        for (const id of closedIds) {
          forgetEditor(id);
          forgetPreview(id);
        }
      }
      return outcome;
    },
    [activateGroup, forgetEditor, forgetPreview],
  );

  const guards = useTabCloseGuards({
    tabs,
    activeId,
    disposeTab,
    disposeDeletedTabs,
    disposeTabs,
    archiveSpace: archive,
    archiveGroup: archiveWholeGroup,
  });

  const { handleArchiveSpace, handleArchiveGroup } = guards;
  useEffect(() => listenArchiveRequests((id) => void handleArchiveSpace(id)), [handleArchiveSpace]);
  useEffect(
    () => listenGroupArchiveRequests((id) => void handleArchiveGroup(id)),
    [handleArchiveGroup],
  );

  return { ...guards, disposeTab };
}
