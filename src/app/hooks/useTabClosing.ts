import { type CloseTabsPlan, useNavigationStore } from '@/modules/navigation';
import type { Tab } from '@/modules/tabs';
import { useCallback } from 'react';
import { useTabCloseGuards } from './useTabCloseGuards';

/** The navigation store's current state, for callbacks that must not close over a render's. */
const nav = () => useNavigationStore.getState();

type TabClosingArgs = {
  tabs: Tab[];
  activeId: number | null;
  forgetEditor: (id: number) => void;
  forgetPreview: (id: number) => void;
};

/**
 * Closing tabs (E09-08): the close guards, which ask before losing unsaved changes or a running program, and the
 * disposal of what a closed tab leaves behind.
 */
export function useTabClosing({ tabs, activeId, forgetEditor, forgetPreview }: TabClosingArgs) {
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

  const guards = useTabCloseGuards({
    tabs,
    activeId,
    disposeTab,
    disposeDeletedTabs,
    disposeTabs,
  });

  return { ...guards, disposeTab };
}
