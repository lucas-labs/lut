import { answerEphemeralSpace, useEphemeralSpacePrompt } from '@/app/hooks/ephemeralSpacePrompt';
import type { CloseManyPending } from '@/app/hooks/tabCloseGuards';
import { type AppCloseBlocker, appCloseMessage, canOptOutOfAppClosePrompt } from '@/app/hooks/useAppCloseGuard';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogWarning,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { IS_WINDOWS } from '@/modules/platform';
import { setConfirmCloseRunningTerminal } from '@/modules/settings/store';
import type { Tab } from '@/modules/tabs';
import { useId, useState } from 'react';

type Props = {
  tabs: Tab[];
  pendingCloseTab: number | null;
  onCancelClose: () => void;
  onConfirmClose: () => void;
  pendingTerminalCloseTab: number | null;
  onCancelTerminalClose: () => void;
  onConfirmTerminalClose: () => void;
  pendingDeleteTabs: number[] | null;
  onCancelDeleteClose: () => void;
  onConfirmDeleteClose: () => void;
  pendingCloseMany: CloseManyPending | null;
  closeManyConfirming: boolean;
  onCancelCloseMany: () => void;
  onConfirmCloseMany: () => void;
  pendingAppClose: AppCloseBlocker | null;
  onCancelAppClose: () => void;
  onConfirmAppClose: () => void;
};

function OptOutRow({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (value: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} />
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        Don't ask again about running processes
      </Label>
    </div>
  );
}

async function persistOptOut(): Promise<void> {
  try {
    await setConfirmCloseRunningTerminal(false);
  } catch (e) {
    console.error('close-confirmation opt-out failed', e);
  }
}

function closeManyTitle(pending: CloseManyPending | null): string {
  if (pending?.kind === 'archive') return 'Archive Space';
  if (pending?.kind === 'archiveGroup') return 'Archive Space Group';
  return pending?.kind === 'right' ? 'Close Tabs to the Right' : 'Close Other Tabs';
}

/** Before archiving a Space closes its tabs: what would be lost. */
function archiveMessage(spaceName: string, dirtyCount: number, busyCount: number): string {
  const held: string[] = [];
  const lost: string[] = [];
  if (dirtyCount > 0) {
    held.push(`${dirtyCount} tab${dirtyCount === 1 ? '' : 's'} with unsaved changes`);
    lost.push('discards the changes');
  }
  if (busyCount > 0) {
    held.push(busyCount === 1 ? 'a running process' : `${busyCount} running processes`);
    lost.push(`terminates ${busyCount === 1 ? 'the process' : 'the processes'}`);
  }
  return `"${spaceName}" has ${held.join(' and ')}. Archiving closes its tabs, which ${lost.join(' and ')}. Archive anyway?`;
}

function closeManyMessage(pending: CloseManyPending, tabs: Tab[]): string {
  const { kind, dirtyIds, busyLeafIds } = pending;
  if (pending.kind === 'archive') {
    return archiveMessage(pending.spaceName, dirtyIds.length, busyLeafIds.length);
  }
  if (pending.kind === 'archiveGroup') {
    return archiveMessage(pending.groupName, dirtyIds.length, busyLeafIds.length);
  }
  const dirtyCount = dirtyIds.length;
  const busyCount = busyLeafIds.length;
  if (dirtyCount === 1 && busyCount === 0) {
    const dirty = tabs.find((tab) => dirtyIds.includes(tab.id));
    return dirty?.title
      ? `"${dirty.title}" has unsaved changes. Close it anyway?`
      : '1 tab has unsaved changes. Close it anyway?';
  }
  if (dirtyCount > 0 && busyCount > 0) {
    const dirty = `${dirtyCount} tab${dirtyCount === 1 ? ' has' : 's have'} unsaved changes`;
    const busy = busyCount === 1 ? 'a process is running' : `${busyCount} processes are running`;
    return `${dirty} and ${busy}. Closing will discard the changes and terminate the ${busyCount === 1 ? 'process' : 'processes'}. Close anyway?`;
  }
  if (dirtyCount > 0) {
    return `${dirtyCount} tabs have unsaved changes. Closing will discard them. Close anyway?`;
  }
  const process = busyCount === 1 ? 'A process is' : `${busyCount} processes are`;
  return kind === 'right'
    ? `${process} running in ${busyCount === 1 ? 'a tab' : 'tabs'} to the right. Closing will terminate ${busyCount === 1 ? 'it' : 'them'}. Close anyway?`
    : `${process} running in ${busyCount === 1 ? 'another tab' : 'other tabs'}. Closing will terminate ${busyCount === 1 ? 'it' : 'them'}. Close anyway?`;
}

/** Before lut closes or restarts with a renamed ephemeral Space: save it, lose it, or stay. */
function EphemeralSpaceDialog() {
  const pending = useEphemeralSpacePrompt((s) => s.pending);
  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && answerEphemeralSpace('cancel')}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogWarning />
          <AlertDialogTitle>Save the ephemeral Space?</AlertDialogTitle>
          <AlertDialogDescription>
            {`You renamed the ephemeral Space "${pending?.name ?? ''}". It will be lost when lut closes. Save it as a Space?`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter actionFirst={IS_WINDOWS}>
          <AlertDialogCancel onClick={() => answerEphemeralSpace('cancel')}>Cancel</AlertDialogCancel>
          <AlertDialogCancel onClick={() => answerEphemeralSpace('discard')}>Don't save</AlertDialogCancel>
          <AlertDialogAction onClick={() => answerEphemeralSpace('save')}>Save</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Confirmation dialogs for closing dirty editors and terminals with live processes. */
export function CloseDialogs({
  tabs,
  pendingCloseTab,
  onCancelClose,
  onConfirmClose,
  pendingTerminalCloseTab,
  onCancelTerminalClose,
  onConfirmTerminalClose,
  pendingDeleteTabs,
  onCancelDeleteClose,
  onConfirmDeleteClose,
  pendingCloseMany,
  closeManyConfirming,
  onCancelCloseMany,
  onConfirmCloseMany,
  pendingAppClose,
  onCancelAppClose,
  onConfirmAppClose,
}: Props) {
  const [optOutTerminalClose, setOptOutTerminalClose] = useState(false);
  const [optOutAppClose, setOptOutAppClose] = useState(false);
  const appCloseCanOptOut = pendingAppClose !== null && canOptOutOfAppClosePrompt(pendingAppClose);

  const confirmTerminalClose = () => {
    if (optOutTerminalClose) void persistOptOut();
    setOptOutTerminalClose(false);
    onConfirmTerminalClose();
  };

  const cancelTerminalClose = () => {
    setOptOutTerminalClose(false);
    onCancelTerminalClose();
  };

  // The pref write has to land before the window closes, or quitting drops it.
  const confirmAppClose = async () => {
    const optOut = appCloseCanOptOut && optOutAppClose;
    setOptOutAppClose(false);
    if (optOut) await persistOptOut();
    onConfirmAppClose();
  };

  const cancelAppClose = () => {
    setOptOutAppClose(false);
    onCancelAppClose();
  };

  return (
    <>
      <EphemeralSpaceDialog />
      <AlertDialog open={pendingCloseTab !== null} onOpenChange={(open) => !open && onCancelClose()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
            <AlertDialogDescription>
              {tabs.find((t) => t.id === pendingCloseTab)?.title
                ? `"${tabs.find((t) => t.id === pendingCloseTab)?.title}" has unsaved changes. Close anyway?`
                : 'This file has unsaved changes. Close anyway?'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel onClick={onCancelClose}>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={onConfirmClose}>
              Close Anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={pendingTerminalCloseTab !== null} onOpenChange={(open) => !open && cancelTerminalClose()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>Close Terminal?</AlertDialogTitle>
            <AlertDialogDescription>A process is running. Closing this tab will terminate it.</AlertDialogDescription>
          </AlertDialogHeader>
          <OptOutRow checked={optOutTerminalClose} onCheckedChange={setOptOutTerminalClose} />
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel onClick={cancelTerminalClose}>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={confirmTerminalClose}>
              Close Anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={pendingDeleteTabs !== null} onOpenChange={(open) => !open && onCancelDeleteClose()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDeleteTabs?.length === 1
                ? (() => {
                    const title = tabs.find((t) => t.id === pendingDeleteTabs[0])?.title;
                    return title
                      ? `"${title}" has unsaved changes. The file has been deleted. Close anyway?`
                      : 'This file has unsaved changes. The file has been deleted. Close anyway?';
                  })()
                : `${pendingDeleteTabs?.length ?? 0} files have unsaved changes. They have been deleted. Close all anyway?`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel onClick={onCancelDeleteClose}>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={onConfirmDeleteClose}>
              Close Anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={pendingCloseMany !== null} onOpenChange={(open) => !open && onCancelCloseMany()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>{closeManyTitle(pendingCloseMany)}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingCloseMany ? closeManyMessage(pendingCloseMany, tabs) : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel onClick={onCancelCloseMany}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              tone="danger"
              disabled={closeManyConfirming}
              onClick={(event) => {
                event.preventDefault();
                onConfirmCloseMany();
              }}
            >
              {closeManyConfirming
                ? 'Checking...'
                : pendingCloseMany?.kind === 'archive' || pendingCloseMany?.kind === 'archiveGroup'
                  ? 'Archive Anyway'
                  : 'Close Anyway'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={pendingAppClose !== null} onOpenChange={(open) => !open && cancelAppClose()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>Quit lut?</AlertDialogTitle>
            <AlertDialogDescription>{pendingAppClose ? appCloseMessage(pendingAppClose) : ''}</AlertDialogDescription>
          </AlertDialogHeader>
          {appCloseCanOptOut ? <OptOutRow checked={optOutAppClose} onCheckedChange={setOptOutAppClose} /> : null}
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel onClick={cancelAppClose}>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={() => void confirmAppClose()}>
              Quit Anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
