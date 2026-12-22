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

  // Queues a write of the buffer; `checked` withholds it when the file changed on disk since the last known mtime, and
  // then resolves false. The backend checks and writes in one step, so two windows saving at once cannot both pass;
  // the queue makes this document's own writes take the mtime of the one before.
  const writeToDisk = useCallback(
    (checked: boolean): Promise<boolean> => {
      const write = async (): Promise<boolean> => {
        const content = bufferRef.current;
        if (checked && content === savedRef.current) return true;
        const result = await invoke<WriteResult>('fs_write_file', {
          path,
          content: restoreEol(content, eolRef.current),
          source: 'editor',
          expectedMtime: checked ? diskMtimeRef.current : null,
        });
        if (result.kind === 'conflict') return false;
        diskMtimeRef.current = result.mtime;
        savedRef.current = content;
        // Edits typed while the write was in flight must stay dirty.
        setDirty(bufferRef.current !== content);
        notifyDocumentSaved(path);
        return true;
      };
      const next = writesRef.current.then(write, write);
      writesRef.current = next.catch(() => {});
      return next;
    },
    [path],
  );
  // The toast outlives a rename of the file: Overwrite writes to the path open now.
  const writeToDiskRef = useLatest(writeToDisk);

  // Warns that the file changed on disk under unsaved edits, written by `by`; overwriting is an explicit user action
  // from the toast.
  const warnConflict = useCallback(
    (by: string) => {
      const name = path.split(/[\\/]/).pop() ?? path;
      toast.warning('File changed on disk', {
        id: `save-conflict:${path}`,
        description: `${name} was modified by ${by} while you had unsaved changes. Overwrite to keep your version.`,
        action: { label: 'Overwrite', onClick: () => void writeToDiskRef.current(false) },
      });
    },
    [path, writeToDiskRef],
  );

  // False when the write was withheld because the file changed on disk
  // since load.
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (await writeToDisk(true)) return true;
    warnConflict('another program');
    return false;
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

  // Adopts a read result as the new saved baseline. `skipIfUnchanged` avoids
  // the re-render when disk already matches the buffer (self-save / duplicate
  // watcher event); initial loads must always publish a state.
  const adoptRead = useCallback((res: ReadResult, skipIfUnchanged = false) => {
    if (res.kind === 'text') {
      eolRef.current = detectEol(res.content);
      diskMtimeRef.current = res.mtime;
      const content = normalizeToLf(res.content);
      if (skipIfUnchanged && content === savedRef.current) return;
      savedRef.current = content;
      bufferRef.current = content;
      setDirty(false);
      setDoc({ status: 'ready', content, size: res.size });
    } else if (res.kind === 'binary') {
      setDoc({ status: 'binary', size: res.size });
    } else if (res.kind === 'toolarge') {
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

    readFromDisk(forceRef.current)
      .then((res) => {
        if (!cancelled) adoptRead(res);
      })
      .catch((e) => {
        if (!cancelled) setDoc({ status: 'error', message: String(e) });
      });

    return () => {
      cancelled = true;
    };
  }, [readFromDisk, adoptRead]);

  const openAnyway = useCallback(() => {
    forceRef.current = true;
    setDoc({ status: 'loading' });
    readFromDisk(true)
      .then(adoptRead)
      .catch((e) => setDoc({ status: 'error', message: String(e) }));
  }, [readFromDisk, adoptRead]);

  const reloadsRef = useRef(0);

  // Skipped while dirty: never clobber unsaved edits. Re-checked when the
  // read resolves, since typing can start while it is in flight. `onSkipped`
  // runs when either check skips it. A read a newer reload started after is
  // dropped, so an older copy never lands last.
  const reload = useCallback(
    (onSkipped?: () => void): boolean => {
      if (dirtyRef.current) {
        onSkipped?.();
        return false;
      }
      const reloadId = ++reloadsRef.current;
      void readFromDisk(forceRef.current)
        .then((res) => {
          if (reloadId !== reloadsRef.current) return;
          if (!dirtyRef.current) adoptRead(res, true);
          else onSkipped?.();
        })
        // Transient failures (e.g. ENOENT mid atomic-rename) must not replace
        // a healthy buffer with an error screen.
        .catch((e) => console.warn('[editor] reload failed', path, e));
      return true;
    },
    [readFromDisk, adoptRead, path],
  );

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
