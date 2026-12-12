import { TooltipProvider } from '@/components/ui/tooltip';
import { useZoom } from '@/lib/useZoom';
import { useControlBridge } from '@/modules/control';
import { useApplyFileIconColors } from '@/modules/explorer';
import { type SearchInlineHandle, TitleBar } from '@/modules/header';
import { DEFAULT_SPACE_ID, useNavigatorItems } from '@/modules/navigation';
import { dragRegion, DragRegionProvider, getLaunchDir, IS_MAC, useWindowFullScreen } from '@/modules/platform';
import { useProfilesLoadNotice, useShellTitlePolicy } from '@/modules/profiles';
import { openSettingsWindow } from '@/modules/settings/openSettingsWindow';
import { usePreferencesStore } from '@/modules/settings/preferences';
import { CompactRail, CompactViewButtons, sidebarMinWidth } from '@/modules/sidebar';
import { SpaceIcon, SpacesView, useGroupSpaces, useToolsContext } from '@/modules/spaces';
import { type NewTabMenuActions, TabNavigator, useTabs, useWindowTitle } from '@/modules/tabs';
import { canAddPane, findLeafCwd } from '@/modules/terminal';
import { ThemeProvider, useThemeFileEditing } from '@/modules/theme';
import { useUpdateChecks } from '@/modules/updates';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from './AppShell';
import { AppOverlays } from './components/AppOverlays';
import { AppSidebar } from './components/AppSidebar';
import { EmptySpace } from './components/EmptySpace';
import { WorkspaceSurface } from './components/WorkspaceSurface';
import { useAppCloseGuard } from './hooks/useAppCloseGuard';
import { useAppShortcuts } from './hooks/useAppShortcuts';
import { useAppSourceControl } from './hooks/useAppSourceControl';
import { useCommandPalette } from './hooks/useCommandPalette';
import { useEditorPanes } from './hooks/useEditorPanes';
import { useLaunchFiles } from './hooks/useLaunchFiles';
import { usePreviewPanes } from './hooks/usePreviewPanes';
import { useSearchTarget } from './hooks/useSearchTarget';
import { useSidePanels } from './hooks/useSidePanels';
import { useTabClosing } from './hooks/useTabClosing';
import { useTabCommands } from './hooks/useTabCommands';
import { useTerminalPanes } from './hooks/useTerminalPanes';
import { useWorkspaceCoordinator } from './hooks/useWorkspaceCoordinator';
import { breadcrumbFilePath } from './lib/activeFilePath';
import { titleBarLayout } from './lib/titleBarLayout';
import { registerTabPresenters, SpaceAgentStatus } from './tabPresenters';

registerTabPresenters();

export default function App() {
  const { tabs, activeId, booted, openFileTab, setSplitRatios, setMarkdownView, openCommitFileDiffTab, selectByIndex } =
    useTabs(getLaunchDir() ? { cwd: getLaunchDir() } : undefined);

  // Load the saved preferences into this window and follow changes made in
  // Settings. Spaces boot only does it on a first launch with no saved spaces.
  const initPreferences = usePreferencesStore((s) => s.init);
  useEffect(() => {
    void initPreferences();
  }, [initPreferences]);

  const activeTab = tabs.find((t) => t.id === activeId);
  const activeLeafId = activeTab?.kind === 'terminal' ? activeTab.activeLeafId : null;
  const activeCwd =
    activeTab?.kind === 'terminal'
      ? (findLeafCwd(activeTab.paneTree, activeTab.activeLeafId) ?? activeTab.cwd ?? null)
      : null;

  const workspace = useWorkspaceCoordinator({ activeCwd });
  const { home, activeSpaceId, newTabCwd } = workspace;
  const panels = useSidePanels();
  const terminals = useTerminalPanes({ tabs, activeId, activeLeafId });
  const editors = useEditorPanes({ tabs, activeId });
  const previews = usePreviewPanes();
  useThemeFileEditing({ openFileTab });
  useApplyFileIconColors();
  const { toolsFolder: explorerRoot, followsSpace } = useToolsContext(activeTab, tabs, home);
  const allowsShellTitle = useShellTitlePolicy();
  useWindowTitle(activeTab, allowsShellTitle);
  const zoom = useZoom();
  const searchInlineRef = useRef<SearchInlineHandle | null>(null);
  const focusSearchInline = useCallback(() => searchInlineRef.current?.focus(), []);
  const [newEditorOpen, setNewEditorOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);

  const closeGuards = useTabClosing({
    tabs,
    activeId,
    forgetEditor: editors.forgetEditor,
    forgetPreview: previews.forgetPreview,
    activateGroup: workspace.activateGroup,
  });
  const appClose = useAppCloseGuard();
  useProfilesLoadNotice();
  useUpdateChecks();
  const commands = useTabCommands({ ...closeGuards, activeSpaceId, newTabCwd });
  const git = useAppSourceControl({
    ...workspace,
    ...panels,
    tabs,
    activeTab,
    activeCwd,
    explorerRoot,
    followsSpace,
  });
  const { searchTarget, onGitHistorySearchHandle } = useSearchTarget({
    activeTab,
    activeLeafId,
    activeSearchAddon: terminals.activeSearchAddon,
    focusTerminal: terminals.focusTerminal,
    activeEditorHandle: editors.activeEditorHandle,
  });
  const palette = useCommandPalette({
    ...workspace,
    ...panels,
    ...commands,
    ...git,
    tabs,
    activeId,
    searchTarget,
    explorerRoot,
    openPreviewTab: previews.openPreviewTab,
    setNewEditorOpen,
    openNewSpaceGroup: () => setNewGroupOpen(true),
    focusSearchInline,
  });

  useLaunchFiles({ booted, openFile: commands.openFile });
  useControlBridge({
    ready: workspace.spacesHydrated && workspace.launchCwdResolved,
    onOpen: editors.openControlFile,
  });
  useAppShortcuts({
    ...workspace,
    ...panels,
    ...commands,
    ...git,
    ...zoom,
    activeTab,
    editorRefs: editors.editorRefs,
    focusSearchInline,
    selectByIndex,
    openCommandPalette: palette.openCommandPalette,
    openPreviewTab: previews.openPreviewTab,
    setNewEditorOpen,
  });

  const navigatorItems = useNavigatorItems(activeSpaceId ?? DEFAULT_SPACE_ID, allowsShellTitle);
  // The new-tab menu, in the header and in the vertical tab column.
  const newTabMenu: NewTabMenuActions = {
    onNew: commands.openNewTab,
    onNewWithProfile: commands.openNewTabWithProfile,
    onSplit: commands.splitActivePaneInActiveTab,
    canSplit: activeTab?.kind === 'terminal' && canAddPane(activeTab.paneTree),
    onNewPrivate: commands.openNewPrivateTab,
    onNewPreview: () => previews.openPreviewTab(''),
    onNewEditor: () => setNewEditorOpen(true),
    onNewGitGraph: git.openGitGraphFromContext,
    onLaunchAgents: commands.launchAgentGroup,
  };
  const { verticalTabs, sidebarHidden, sidebarCollapsed, tabsColumnCollapsed, focusMode, compactSidebar } = panels;
  const spaces = useGroupSpaces();
  const fullScreen = useWindowFullScreen();
  const titleBar = titleBarLayout({
    mac: IS_MAC,
    verticalTabs,
    focusMode,
    compact: compactSidebar,
    sidebarHidden,
    viewsClosed: sidebarCollapsed,
    sidePanelsOpen: panels.sidePanelsOpen,
  });
  const titleBarPlacement = titleBar.placement;

  return (
    <ThemeProvider>
      <TooltipProvider>
        {/* The sidebars' and rail's backgrounds drag the window, as the title bar does. */}
        <DragRegionProvider value={dragRegion(fullScreen)}>
          <AppShell
            titleBarPlacement={titleBarPlacement}
            focusMode={focusMode}
            compact={compactSidebar}
            compactPanelOpen={panels.compactPanelOpen}
            onCompactPanelChange={panels.setCompactPanelOpen}
            railWidth={panels.railWidth}
            onRailWidthChange={panels.persistRailWidth}
            rail={
              // The rail draws the full sidebar's Spaces view and the tab column in their compact form.
              <CompactRail
                spaces={(names) => (
                  <SpacesView
                    compact
                    named={names}
                    Status={SpaceAgentStatus}
                    tabs={tabs}
                    onNewSpace={() => void workspace.newSpace()}
                    onDeleteSpace={workspace.deleteSpace}
                    onArchiveSpace={(id) => void closeGuards.handleArchiveSpace(id)}
                    onNewTabInSpace={workspace.newTabInSpace}
                    onJumpTab={workspace.jumpToTab}
                    onCloseTab={closeGuards.handleClose}
                    onMoveTabToSpace={workspace.moveTabToSpace}
                    onReorderTab={workspace.reorderTab}
                    onReorderSpaces={workspace.reorderSpaces}
                  />
                )}
                tabs={
                  verticalTabs
                    ? (names) => (
                        // Widened, the tabs show as the tab column does, under a heading of their own.
                        <TabNavigator
                          orientation={names ? 'vertical' : 'compact'}
                          heading={names ? 'Tabs' : undefined}
                          items={navigatorItems}
                          actions={commands.tabActions}
                          newTabMenu={newTabMenu}
                        />
                      )
                    : null
                }
                group={workspace.activeGroup}
                views={(layout) => (
                  // Files and Git open the sidebar's own views, beside the rail.
                  <CompactViewButtons
                    layout={layout}
                    activeView={sidebarCollapsed ? null : panels.sidebarView}
                    onSelectView={panels.cycleSidebarView}
                    changedCount={git.sourceControl.changedCount}
                  />
                )}
              />
            }
            titleBar={
              <TitleBar
                placement={titleBarPlacement}
                tabStrip={titleBar.tabStrip}
                corner={titleBar.corner}
                tabs={navigatorItems}
                tabActions={commands.tabActions}
                newTabMenu={newTabMenu}
                sidePanelsOpen={panels.sidePanelsOpen}
                onToggleSidebar={panels.toggleSidePanels}
                focusMode={focusMode}
                onExitFocus={panels.toggleFocusMode}
                spaces={spaces}
                activeSpaceId={activeSpaceId}
                onSwitchSpace={workspace.switchSpace}
                onActivateAgent={commands.activateAgentTarget}
                onOpenSettings={() => void openSettingsWindow()}
                searchTarget={searchTarget}
                searchRef={searchInlineRef}
                cwd={activeCwd}
                filePath={breadcrumbFilePath(activeTab)}
                home={home}
                onCd={terminals.sendCd}
              />
            }
            tabsColumn={
              verticalTabs ? (
                <div className="h-full min-h-0">
                  <TabNavigator
                    orientation="vertical"
                    heading={workspace.activeSpaceName}
                    headingMark={
                      workspace.activeSpaceName ? (
                        <SpaceIcon space={{ name: workspace.activeSpaceName, icon: workspace.activeSpaceIcon }} />
                      ) : undefined
                    }
                    items={navigatorItems}
                    actions={commands.tabActions}
                    newTabMenu={newTabMenu}
                  />
                </div>
              ) : null
            }
            tabsColumnRef={panels.tabsColumnRef}
            tabsColumnInitialWidth={panels.tabsColumnInitialWidth}
            onTabsColumnLayout={panels.persistTabsColumnLayout}
            sidebarOpen={!sidebarHidden}
            tabsColumnOpen={!tabsColumnCollapsed}
            sidebarRef={panels.sidebarRef}
            sidebarInitialWidth={sidebarHidden ? 0 : panels.sidebarWidthRef.current}
            sidebarWidth={panels.sidebarWidthRef.current}
            sidebarMinWidth={sidebarMinWidth(panels.sidebarView)}
            onSidebarLayout={panels.persistSidebarWidth}
            onSidebarHiddenChange={panels.persistSidebarHidden}
            sidebar={
              <AppSidebar
                compact={compactSidebar}
                tabs={tabs}
                activeTab={activeTab}
                explorerRoot={explorerRoot}
                panels={panels}
                workspace={workspace}
                git={git}
                pathDropTarget={terminals.pathDropTarget}
                openFile={commands.openFile}
                cdInNewTab={terminals.cdInNewTab}
                closeTab={closeGuards.handleClose}
                onPathsDeleted={closeGuards.handlePathsDeleted}
                archiveSpace={(id) => void closeGuards.handleArchiveSpace(id)}
              />
            }
            workspace={
              <WorkspaceSurface
                tabs={tabs}
                activeId={activeId}
                activeTab={activeTab}
                registerTerminalHandle={terminals.registerTerminalHandle}
                onSearchReady={terminals.onSearchReady}
                onCwd={terminals.onCwd}
                onProfile={terminals.onProfile}
                onTitle={terminals.onTitle}
                onExit={terminals.onExit}
                onFocusLeaf={terminals.onFocusLeaf}
                onSplitRatios={setSplitRatios}
                registerEditorHandle={editors.registerEditorHandle}
                onEditorDirtyChange={editors.onDirtyChange}
                onEditorCloseTab={closeGuards.disposeTab}
                registerPreviewHandle={previews.registerPreviewHandle}
                onPreviewUrlChange={previews.onUrlChange}
                onOpenCommitFile={openCommitFileDiffTab}
                onGitHistorySearchHandle={onGitHistorySearchHandle}
                onSetMarkdownView={setMarkdownView}
                onOpenFile={commands.openFile}
                emptySpace={
                  <EmptySpace
                    key={activeSpaceId}
                    spaceName={workspace.activeSpaceName}
                    root={workspace.activeSpaceRoot}
                    onRootChange={(root) => {
                      // The Space this empty state belongs to, even if another is active by the time it saves.
                      if (activeSpaceId) workspace.setSpaceRoot(activeSpaceId, root);
                    }}
                    onNewTab={commands.openNewTab}
                    onNewWithProfile={commands.openNewTabWithProfile}
                    onLaunchAgent={commands.launchAgentGroup}
                  />
                }
              />
            }
          >
            <AppOverlays
              tabs={tabs}
              activeId={activeId}
              booted={booted}
              readBuffer={terminals.readBuffer}
              navigatorItems={navigatorItems}
              switcherState={commands.switcherState}
              onActivateAgent={commands.activateAgentTarget}
              palette={palette}
              explorerRoot={explorerRoot}
              home={home}
              openFile={commands.openFile}
              openProfile={commands.openNewTabWithProfile}
              openFileAtLine={editors.openFileAtLine}
              newEditorOpen={newEditorOpen}
              setNewEditorOpen={setNewEditorOpen}
              newGroupOpen={newGroupOpen}
              setNewGroupOpen={setNewGroupOpen}
              onCreateGroup={workspace.createGroup}
              closeGuards={closeGuards}
              appClose={appClose}
            />
          </AppShell>
        </DragRegionProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
