import { listenFsChanged, parentDir, watchAdd, watchRemove } from '@/modules/explorer/lib/watch';
import { useNavigationStore } from '@/modules/navigation';
import type { Tab } from '@/modules/tabs';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { type RefObject, useEffect, useRef } from 'react';
import type { EditorPaneHandle } from './EditorPane';

type Params = {
  tabs: Tab[];
  editorRefs: RefObject<Map<number, EditorPaneHandle>>;
};

/** What `fs_write_file` reports: the file, who wrote it, and the window that saved it. */
export type FileWrittenPayload = { path: string; source?: string; window?: string };

/**
 * Brings this window's editor tabs of a file in line with a write: this window's own editor saves are skipped, another
 * window's editor save reloads a clean tab or warns a dirty one, and any other write reloads clean tabs.
 */
export function applyFileWritten(
  payload: FileWrittenPayload,
  ownWindow: string,
  tabs: Tab[],
  editors: Map<number, EditorPaneHandle>,
): void {
  const fromEditor = payload.source === 'editor';
  if (fromEditor && payload.window === ownWindow) return;
  const normalizedPath = payload.path.replace(/\\/g, '/');
  for (const t of tabs) {
    if (t.kind !== 'editor' || t.path.replace(/\\/g, '/') !== normalizedPath) continue;
    const editor = editors.get(t.id);
    if (fromEditor) editor?.savedElsewhere();
    else editor?.reload();
  }
}

/**
 * Keeps open editor tabs in sync with on-disk changes: reloads on applied AI
 * diffs, external writes, and fs-watch events, and maintains the watch set for
 * the directories of open editor files.
 */
export function useEditorFileSync({ tabs, editorRefs }: Params) {
  useEffect(() => {
    const current = getCurrentWebviewWindow();
    const ownWindow = current.label;
    const unlistenPromise = current.listen<FileWrittenPayload>('fs:file-written', (event) =>
      applyFileWritten(
        event.payload,
        ownWindow,
        useNavigationStore.getState().tabs,
        editorRefs.current,
      ),
    );
    return () => {
      void unlistenPromise.then((un) => un());
    };
  }, [editorRefs]);

  const editorWatchRef = useRef<Set<string>>(new Set());
  const editorFilesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const wantDirs = new Set<string>();
    const wantFiles = new Set<string>();
    for (const t of tabs) {
      if (t.kind !== 'editor') continue;
      wantDirs.add(parentDir(t.path));
      wantFiles.add(t.path);
    }
    const prevDirs = editorWatchRef.current;
    const prevFiles = editorFilesRef.current;
    watchAdd(
      [...wantDirs].filter((d) => !prevDirs.has(d)),
      [...wantFiles].filter((f) => !prevFiles.has(f)),
    );
    watchRemove(
      [...prevDirs].filter((d) => !wantDirs.has(d)),
      [...prevFiles].filter((f) => !wantFiles.has(f)),
    );
    editorWatchRef.current = wantDirs;
    editorFilesRef.current = wantFiles;
  }, [tabs]);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listenFsChanged((paths) => {
      const changed = new Set(paths.map((p) => p.replace(/\\/g, '/')));
      for (const t of useNavigationStore.getState().tabs) {
        if (t.kind !== 'editor') continue;
        if (changed.has(t.path.replace(/\\/g, '/'))) {
          editorRefs.current.get(t.id)?.reload();
        }
      }
    }).then((un) => {
      if (alive) unlisten = un;
      else un();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [editorRefs]);
}
