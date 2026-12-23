import { useLatest } from '@/lib/useLatest';
import { notifyDocumentSaved } from '@/modules/lsp';
import { usePreferencesStore } from '@/modules/settings/preferences';
import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { detectEol, type Eol, normalizeToLf, restoreEol } from './eol';

type ReadResult =
  | { kind: 'text'; content: string; size: number; mtime: number }
  | { kind: 'binary'; size: number }
  | { kind: 'toolarge'; size: number; limit: number };

type WriteResult = { kind: 'written'; mtime: number } | { kind: 'conflict' };
type WriteOutcome = 'written' | 'conflict' | 'stale';

/// Mirrors FORCE_MAX_READ_BYTES in src-tauri fs/file.rs.
export const FORCE_READ_LIMIT = 50 * 1024 * 1024;

export type DocumentState =
  | { status: 'loading' }
  | { status: 'ready'; content: string; size: number }
  | { status: 'binary'; size: number }
  | { status: 'toolarge'; size: number; limit: number }
  | { status: 'error'; message: string };

type Options = {
  path: string;
  onDirtyChange?: (dirty: boolean) => void;
};

export function useDocument({ path, onDirtyChange }: Options) {
  const [doc, setDoc] = useState<DocumentState>({ status: 'loading' });
  const [dirty, setDirty] = useState(false);

  const autoSave = usePreferencesStore((s) => s.editorAutoSave);
  const autoSaveDelay = usePreferencesStore((s) => s.editorAutoSaveDelay);

  // Track the saved buffer so we can detect changes cheaply.
  const savedRef = useRef<string>('');
  const bufferRef = useRef<string>('');
  const eolRef = useRef<Eol>('\n');
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const autoSaveRef = useLatest({ autoSave, autoSaveDelay });

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAutoSaveTimer = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const diskMtimeRef = useRef<number | null>(null);

  const writesRef = useRef<Promise<unknown>>(Promise.resolve());
  // The path open now: queued work for a path renamed since leaves the document alone.
  const pathRef = useLatest(path);
  // Bumped when a read starts (a load or a reload) or a write lands: a reload read started before is stale.
  const reloadsRef = useRef(0);
  // The warning of a reload a newer read or a write superseded, owed if the buffer ends up dirty. A new path drops it.
  const owedSkipRef = useRef<(() => void) | undefined>(undefined);
  // Whether the newest reload is still reading: a write that lands meanwhile makes it stale and reads again.
  const reloadingRef = useRef(false);
  // The current `reload`, for a write that lands over a reload in flight.
  const reloadRef = useRef<(onSkipped?: () => void) => boolean>(() => false);

  // Queues a write of the buffer. `checked` withholds it when the file changed on disk since the last known mtime
  // ('conflict'). The backend checks and writes in one step, so of two windows saving at once only one passes, as far
  // as the file's mtime tells their writes apart; the queue makes this document's own writes take the mtime of the one
  // before. A write whose path was renamed before its turn is dropped ('stale'), and one that lands after a rename does
  // not touch the renamed document. A reload read in flight when a write lands started before it, so it runs again.
  const writeToDisk = useCallback(
    (checked: boolean): Promise<WriteOutcome> => {
      const write = async (): Promise<WriteOutcome> => {
        if (pathRef.current !== path) return 'stale';
        const content = bufferRef.current;
        if (checked && content === savedRef.current) return 'written';
        const result = await invoke<WriteResult>('fs_write_file', {
          path,
          content: restoreEol(content, eolRef.current),
          source: 'editor',
          expectedMtime: checked ? diskMtimeRef.current : null,
        });
        if (result.kind === 'conflict') return 'conflict';
        notifyDocumentSaved(path);
        if (pathRef.current !== path) return 'written';
        reloadsRef.current++;
        const dropped = reloadingRef.current;
        reloadingRef.current = false;
        const owed = owedSkipRef.current;
        owedSkipRef.current = undefined;
        diskMtimeRef.current = result.mtime;
        savedRef.current = content;
        // Edits typed while the write was in flight must stay dirty.
        const dirtyNow = bufferRef.current !== content;
        dirtyRef.current = dirtyNow;
        setDirty(dirtyNow);
        // The dropped reload reads again, or warns at once over unsaved edits. A checked write passed, so the save its
        // warning is about came after this one; Overwrite replaced that save and owes no warning.
        if (dropped) reloadRef.current(checked ? owed : undefined);
        return 'written';
      };
      const next = writesRef.current.then(write, write);
      writesRef.current = next.catch(() => {});
      return next;
    },
    [path, pathRef],
  );

  // Warns that the file changed on disk under unsaved edits, written by `by`; overwriting is an explicit user action
  // from the toast. A rename closes the warning (see below), and Overwrite never writes to a path it did not name.
  const warnConflict = useCallback(
    (by: string) => {
      const name = path.split(/[\\/]/).pop() ?? path;
      toast.warning('File changed on disk', {
        id: `save-conflict:${path}`,
        description: `${name} was modified by ${by} while you had unsaved changes. Overwrite to keep your version.`,
        action: { label: 'Overwrite', onClick: () => void writeToDisk(false) },
      });
    },
    [path, writeToDisk],
  );

  // Closes the conflict warning of the path open before: the next save warns again for the new path.
  const warnedPathRef = useRef(path);
  useEffect(() => {
    if (warnedPathRef.current !== path) toast.dismiss(`save-conflict:${warnedPathRef.current}`);
    warnedPathRef.current = path;
  }, [path]);

  // False when the write was withheld because the file changed on disk
  // since load.
  const saveNow = useCallback(async (): Promise<boolean> => {
    const outcome = await writeToDisk(true);
    if (outcome === 'conflict') warnConflict('another program');
    return outcome === 'written';
  }, [writeToDisk, warnConflict]);

  // Notify parent of dirty transitions.
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);
  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  const forceRef = useRef(false);

  // The newest read (numbered by `reloadsRef`) adopted: an older read that lands later is dropped.
  const shownReadRef = useRef(0);
  // Whether a read of the path open now was shown; until then the saved text is the previous path's.
  const shownRef = useRef(false);

  // Adopts read `readId` as the new saved baseline and records it as the newest adopted. `skipIfUnchanged` avoids the
  // re-render when disk already matches the shown buffer (self-save / duplicate watcher event); a path not shown yet
  // always publishes a state.
  const adoptRead = useCallback((readId: number, res: ReadResult, skipIfUnchanged = false) => {
    shownReadRef.current = readId;
    if (res.kind === 'text') {
      eolRef.current = detectEol(res.content);
      diskMtimeRef.current = res.mtime;
      const content = normalizeToLf(res.content);
      const unchanged = shownRef.current && content === savedRef.current;
      shownRef.current = true;
      if (skipIfUnchanged && unchanged) return;
      savedRef.current = content;
      bufferRef.current = content;
      setDirty(false);
      setDoc({ status: 'ready', content, size: res.size });
    } else if (res.kind === 'binary') {
      shownRef.current = true;
      setDoc({ status: 'binary', size: res.size });
    } else {
      shownRef.current = true;
      setDoc({ status: 'toolarge', size: res.size, limit: res.limit });
    }
  }, []);

  const readFromDisk = useCallback(
    (force: boolean) =>
      invoke<ReadResult>('fs_read_file', {
        path,
        force,
      }),
    [path],
  );

  // Starts a load that must publish a state: the first read of a path, or "Open anyway". Taking a new read number
  // makes older reads stale. Its result is dropped when the document moved to another path, or when a newer read was
  // already adopted, since that one may hold edits by now.
  const load = useCallback(
    (force: boolean, isCancelled: () => boolean = () => false) => {
      const readId = ++reloadsRef.current;
      reloadingRef.current = false;
      shownRef.current = false;
      const outdated = () =>
        isCancelled() || pathRef.current !== path || shownReadRef.current > readId;
      readFromDisk(force)
        .then((res) => {
          if (!outdated()) adoptRead(readId, res);
        })
        .catch((e) => {
          if (!outdated()) setDoc({ status: 'error', message: String(e) });
        });
    },
    [readFromDisk, adoptRead, path, pathRef],
  );

  // A new path starts loading, with nothing unsaved.
  const [shownPath, setShownPath] = useState(path);
  if (path !== shownPath) {
    setShownPath(path);
    setDoc({ status: 'loading' });
    setDirty(false);
  }

  // Load on path change.
  useEffect(() => {
    let cancelled = false;
    // "Open anyway" is a per-file decision; a new path starts unforced.
    forceRef.current = false;
    // A reload of the previous path must not land in this one: the load takes a newer read number.
    owedSkipRef.current = undefined;
    load(forceRef.current, () => cancelled);

    return () => {
      cancelled = true;
    };
  }, [load]);

  const openAnyway = useCallback(() => {
    forceRef.current = true;
    setDoc({ status: 'loading' });
    load(true);
  }, [load]);

  // Skipped while dirty: never clobber unsaved edits. Re-checked when the
  // read resolves, since typing can start while it is in flight. `onSkipped`
  // runs when either check skips it, also when a newer reload took over. A
  // stale read (see `reloadsRef`) is dropped, so an older copy never lands last.
  const reload = useCallback(
    (onSkipped?: () => void): boolean => {
      if (dirtyRef.current) {
        onSkipped?.();
        return false;
      }
      const reloadId = ++reloadsRef.current;
      reloadingRef.current = true;
      if (onSkipped) owedSkipRef.current = onSkipped;
      void readFromDisk(forceRef.current)
        .then((res) => {
          if (reloadId !== reloadsRef.current) return;
          reloadingRef.current = false;
          const owed = owedSkipRef.current;
          owedSkipRef.current = undefined;
          if (!dirtyRef.current) adoptRead(reloadId, res, true);
          else owed?.();
        })
        // Transient failures (e.g. ENOENT mid atomic-rename) must not replace
        // a healthy buffer with an error screen.
        .catch((e) => {
          if (reloadId === reloadsRef.current) reloadingRef.current = false;
          console.warn('[editor] reload failed', path, e);
        });
      return true;
    },
    [readFromDisk, adoptRead, path],
  );
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  // Another lut window saved this file: a clean buffer reloads, a dirty one warns now rather than on its next save,
  // also when edits start while the reload reads.
  const savedElsewhere = useCallback(() => {
    reload(() => warnConflict('another lut window'));
  }, [reload, warnConflict]);

  const save = useCallback(async (): Promise<boolean> => {
    clearAutoSaveTimer();
    if (bufferRef.current === savedRef.current) return true;
    return saveNow();
  }, [clearAutoSaveTimer, saveNow]);

  // Adopt externally formatted disk content as the saved baseline before the
  // matching editor dispatch lands, so the buffer never flashes dirty. The
  // formatter's own write must also become the known mtime, or the next save
  // would report it as an external conflict.
  // Returns the LF-normalized text the caller should dispatch.
  const adoptDiskText = useCallback((diskText: string, mtime: number): string => {
    eolRef.current = detectEol(diskText);
    diskMtimeRef.current = mtime;
    const content = normalizeToLf(diskText);
    savedRef.current = content;
    setDirty(bufferRef.current !== content);
    return content;
  }, []);

  const onChange = useCallback(
    (next: string) => {
      bufferRef.current = next;
      const isDirty = next !== savedRef.current;
      setDirty(isDirty);

      clearAutoSaveTimer();

      const { autoSave: active, autoSaveDelay: delay } = autoSaveRef.current;
      if (active && isDirty) {
        timeoutRef.current = setTimeout(() => {
          saveNow().catch((e) => console.error('[autosave]', e));
        }, delay);
      }
    },
    [clearAutoSaveTimer, saveNow, autoSaveRef],
  );

  useEffect(() => clearAutoSaveTimer, [path, clearAutoSaveTimer]);

  return { doc, dirty, onChange, save, reload, savedElsewhere, adoptDiskText, openAnyway };
}
