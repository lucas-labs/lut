export { selectLiveTerminals } from './lib/liveTerminals';
export { selectSpaceAgentState, selectTabAgentStatus } from './lib/tabAgentStatus';
export { useTabs } from './lib/useTabs';
export { TABS_COLUMN_MAX_WIDTH, TABS_COLUMN_MIN_WIDTH, useTabsColumn } from './lib/useTabsColumn';
export { useTabSwitcher } from './lib/useTabSwitcher';
export { useToolsRuntime } from './lib/useToolsRuntime';
export { useWindowTitle } from './lib/useWindowTitle';
export { useWorkspaceCwd } from './lib/useWorkspaceCwd';
export type { NewTabMenuActions } from './NewTabMenu';
export { TabNavigator } from './TabNavigator';
export { TabSwitcher } from './TabSwitcher';
export {
  type CloseTabsPlan,
  type EditorTab,
  type GitCommitFileDiffTab,
  type GitDiffTab,
  type GitHistoryTab,
  type MarkdownTab,
  MAX_PANES_PER_TAB,
  nextActiveInSpace,
  planCloseOtherTabs,
  planCloseTabsToRight,
  type PreviewTab,
  type Tab,
} from '@/modules/navigation';
