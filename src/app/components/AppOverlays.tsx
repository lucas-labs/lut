import { Toaster } from '@/components/ui/sonner';
import { AgentNotificationsBridge } from '@/modules/agents';
import { CommandPalette, type OpenFileTarget } from '@/modules/command-palette';
import { NewEditorDialog } from '@/modules/editor';
import { type TabNavigatorItem, useNavigationStore } from '@/modules/navigation';
import { DevTrafficLights, FAKE_TRAFFIC_LIGHTS, IS_MAC } from '@/modules/platform';
import { NewSpaceGroupDialog } from '@/modules/spaces';
import { type Tab, TabSwitcher } from '@/modules/tabs';
import { bindTerminalWindowFocus } from '@/modules/terminal/ghostty/renderScheduling';
import { subscribeWindowPresentation } from '@/modules/terminal/ghostty/windowPresentation';
import { LivePageResizeBridge, WindowActivityBridge, WindowVibrancyBridge } from '@/modules/theme';
import { UpdateDialog } from '@/modules/updates';
import { lazy, Suspense, useCallback } from 'react';
import { confirmEphemeralSpace } from '../hooks/ephemeralSpacePrompt';
import { restartBlockerMessage, type useAppCloseGuard } from '../hooks/useAppCloseGuard';
import type { useCommandPalette } from '../hooks/useCommandPalette';
import type { useTabCloseGuards } from '../hooks/useTabCloseGuards';
import type { useTabCommands } from '../hooks/useTabCommands';
import { CloseDialogs } from './CloseDialogs';

// Real-application benchmark driver (scripts/app-lab). `__LUT_BENCH__` is the literal `false`
// in a normal build, so this is `null` and neither the import nor its chunk is emitted.
/** The navigation store's actions; their identity never changes. */
const nav = () => useNavigationStore.getState();

const BenchBridge = __LUT_BENCH__ ? lazy(() => import('@/bench/BenchBridge')) : null;

type Props = {
  tabs: Tab[];
  activeId: number | null;
  booted: boolean;
  /** A terminal pane's last lines, for the benchmark driver. */
  readBuffer: (leafId: number, maxLines?: number) => string | null;
  navigatorItems: TabNavigatorItem[];
  switcherState: ReturnType<typeof useTabCommands>['switcherState'];
  onActivateAgent: (tabId: number, leafId: number) => void;
  palette: ReturnType<typeof useCommandPalette>;
  explorerRoot: string | null;
  home: string | null;
  openFile: (path: string, pin?: boolean) => void;
  /** Opens a terminal tab with a profile picked in the palette. */
  openProfile: (profileId: string) => void;
  openFileAtLine: (path: string, line: number) => void;
  newEditorOpen: boolean;
  setNewEditorOpen: (open: boolean) => void;
  newGroupOpen: boolean;
  setNewGroupOpen: (open: boolean) => void;
  onCreateGroup: (name: string) => void;
  closeGuards: ReturnType<typeof useTabCloseGuards>;
  appClose: ReturnType<typeof useAppCloseGuard>;
};

/** Renders the dialogs, menus and notifications shown over the window. */
export function AppOverlays({
  tabs,
  activeId,
  booted,
  readBuffer,
  navigatorItems,
  switcherState,
  onActivateAgent,
  palette,
  explorerRoot,
  home,
  openFile,
  openProfile,
  openFileAtLine,
  newEditorOpen,
  setNewEditorOpen,
  newGroupOpen,
  setNewGroupOpen,
  onCreateGroup,
  closeGuards,
  appClose,
}: Props) {
  const store = nav();
  // `target.side` (open to the side) has no host support yet: plain open.
  const openPaletteFile = useCallback(
    (path: string, target: OpenFileTarget) => {
      if (target.line !== undefined) openFileAtLine(path, target.line);
      else openFile(path, true);
    },
    [openFileAtLine, openFile],
  );

  return (
    <>
      {BenchBridge && (
        <Suspense fallback={null}>
          <BenchBridge
            tabs={tabs}
            activeId={activeId}
            booted={booted}
            setActiveId={store.setActiveId}
            newTab={store.newTab}
            newAgentGroupTab={store.newAgentGroupTab}
            splitActivePane={store.splitActivePane}
            closeTab={store.closeTab}
            readBuffer={readBuffer}
          />
        </Suspense>
      )}
      <WindowVibrancyBridge />
      {IS_MAC ? <LivePageResizeBridge /> : null}
      {FAKE_TRAFFIC_LIGHTS ? <DevTrafficLights /> : null}
      <WindowActivityBridge bindFocus={bindTerminalWindowFocus} subscribePresentation={subscribeWindowPresentation} />

      <AgentNotificationsBridge tabs={tabs} activeId={activeId} onActivate={onActivateAgent} />
      <Toaster position="bottom-right" />

      {switcherState && <TabSwitcher items={navigatorItems} state={switcherState} />}

      <CommandPalette
        open={palette.open}
        onOpenChange={palette.setOpen}
        initialMode={palette.initialMode}
        commandItems={palette.commandItems}
        workspaceRoot={explorerRoot}
        onOpenContentHit={openFileAtLine}
        onOpenFile={openPaletteFile}
        onOpenProfile={openProfile}
        spaceGroups={palette.spaceGroups}
        activeSpaceGroupId={palette.activeSpaceGroupId}
        onSwitchSpaceGroup={palette.switchSpaceGroup}
      />

      <NewEditorDialog
        open={newEditorOpen}
        onOpenChange={setNewEditorOpen}
        rootPath={explorerRoot ?? home}
        onCreated={(path) => store.openFileTab(path)}
      />

      <NewSpaceGroupDialog
        open={newGroupOpen}
        onOpenChange={setNewGroupOpen}
        onCreate={onCreateGroup}
        description="A group holds its own Spaces. It becomes active with one new Space."
      />

      <CloseDialogs
        tabs={tabs}
        pendingCloseTab={closeGuards.pendingCloseTab}
        onCancelClose={closeGuards.cancelClose}
        onConfirmClose={closeGuards.confirmClose}
        pendingTerminalCloseTab={closeGuards.pendingTerminalCloseTab}
        onCancelTerminalClose={closeGuards.cancelTerminalClose}
        onConfirmTerminalClose={closeGuards.confirmTerminalClose}
        pendingDeleteTabs={closeGuards.pendingDeleteTabs}
        onCancelDeleteClose={closeGuards.cancelDeleteClose}
        onConfirmDeleteClose={closeGuards.confirmDeleteClose}
        pendingCloseMany={closeGuards.pendingCloseMany}
        closeManyConfirming={closeGuards.closeManyConfirming}
        onCancelCloseMany={closeGuards.cancelCloseMany}
        onConfirmCloseMany={closeGuards.confirmCloseMany}
        pendingAppClose={appClose.pendingAppClose}
        onCancelAppClose={appClose.cancelAppClose}
        onConfirmAppClose={appClose.confirmAppClose}
      />

      <UpdateDialog restartBlocker={restartBlockerMessage} confirmRestart={confirmEphemeralSpace} />
    </>
  );
}
