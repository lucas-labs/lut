import { useNavigationStore } from '@/modules/navigation';
import type { Tab } from '@/modules/tabs';
import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isSerializableTab, serializeTabs } from './serialize';
import { sendSpaces, type SpaceMeta, type SpaceState } from './store';
import { useSpaces } from './useSpaces';

const DEBOUNCE_MS = 3000;

export type Snapshot = { tabs: Tab[]; activeId: number | null; activeSpaceId: string };

type Params = {
  activeSpaceId: string;
  /** Gate writes until boot hydration finished, so restore never round-trips. */
  enabled: boolean;
};

export type LastWrite = { json: string; activeTabIndex: number };

/** Each saved Space's tabs and active tab as last written or loaded. */
const lastWrites = new Map<string, LastWrite>();

/** Returns the Space's active tab index as last written or loaded, or 0. */
export function writtenActiveTab(id: string): number {
  return lastWrites.get(id)?.activeTabIndex ?? 0;
}

/** Makes the next save write the Space with this active tab index. */
export function seedActiveTab(id: string, index: number): void {
  lastWrites.set(id, { json: '', activeTabIndex: index });
}

/**
 * Returns the saved Spaces whose tabs or active tab changed since `last`, and updates `last`. A
 * Space left without tabs is written empty; ephemeral and unlisted (archived) Spaces are skipped.
 */
export function spaceWrites(
  snap: Snapshot,
  spaces: SpaceMeta[],
  last: Map<string, LastWrite>,
): { spaceId: string; state: SpaceState }[] {
  const groups = new Map<string, Tab[]>();
  for (const t of snap.tabs) {
    const arr = groups.get(t.spaceId);
    if (arr) arr.push(t);
    else groups.set(t.spaceId, [t]);
  }
  for (const { id } of spaces) {
    if (!groups.has(id) && last.has(id)) groups.set(id, []);
  }
  const saved = new Set(spaces.filter((s) => s.ephemeral === undefined).map((s) => s.id));
  for (const id of groups.keys()) if (!saved.has(id)) groups.delete(id);

  const writes: { spaceId: string; state: SpaceState }[] = [];
  for (const [spaceId, group] of groups) {
    const serialized = serializeTabs(group);
    const prev = last.get(spaceId);
    let activeTabIndex = serialized.length === 0 ? 0 : (prev?.activeTabIndex ?? 0);
    if (spaceId === snap.activeSpaceId) {
      const idx = group.filter(isSerializableTab).findIndex((t) => t.id === snap.activeId);
      if (idx >= 0) activeTabIndex = idx;
    }
    const json = JSON.stringify(serialized);
    if (prev && prev.json === json && prev.activeTabIndex === activeTabIndex) continue;
    last.set(spaceId, { json, activeTabIndex });
    writes.push({ spaceId, state: { tabs: serialized, activeTabIndex } });
  }
  return writes;
}

/** Saves each space's tabs (from the navigation store) a while after they change. */
export function useSpacePersistence({ activeSpaceId, enabled }: Params) {
  const { tabs, activeId } = useNavigationStore(
    useShallow((s) => ({ tabs: s.tabs, activeId: s.activeId })),
  );
  const seeded = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Seed each saved Space's tabs and active index as restored, so the first flush writes only the Spaces whose
  // tabs changed in this window. Declared before the effects that flush, so it runs first.
  useEffect(() => {
    if (!enabled || seeded.current) return;
    seeded.current = true;
    const { tabs: restored } = useNavigationStore.getState();
    for (const [id, idx] of Object.entries(useSpaces.getState().initialActiveIndex)) {
      const json = JSON.stringify(serializeTabs(restored.filter((t) => t.spaceId === id)));
      lastWrites.set(id, { json, activeTabIndex: idx });
    }
  }, [enabled]);

  const flush = useCallback((snap: Snapshot) => {
    const writes = spaceWrites(snap, useSpaces.getState().spaces, lastWrites);
    sendSpaces(writes.map(({ spaceId, state }) => ({ op: 'setState', id: spaceId, state })));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const snap: Snapshot = { tabs, activeId, activeSpaceId };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      flush(snap);
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [tabs, activeId, activeSpaceId, enabled, flush]);

  // Saves what is on screen now: when the window hides or closes, and when persistence stops.
  const flushNow = useEffectEvent(() => flush({ tabs, activeId, activeSpaceId }));

  useEffect(() => {
    if (!enabled) return;
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    const onLeave = () => flushNow();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('blur', onLeave);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', onLeave);
      window.removeEventListener('beforeunload', onLeave);
      flushNow();
    };
  }, [enabled]);
}
