import type { Tab } from '@/modules/navigation';
import { isLeaf, type PaneNode, setSplitRatios, splitNode } from '@/modules/terminal/lib/panes';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpacesOp } from './doc';

// The saved file outlives the modules: each session imports fresh copies of the store, the
// navigation and the Spaces, as a restart would, and reads back what the last one wrote.
const disk = vi.hoisted(() => ({
  doc: {} as Record<string, unknown>,
  revision: 0,
  handlers: new Set<(event: { payload: unknown }) => void>(),
}));
const env = vi.hoisted(() => ({
  ephemeral: { enabled: false, startIn: 'ephemeral' as 'ephemeral' | 'lastSpace' },
}));

// The backend's copy of the Spaces, which outlives a session as the saved file does.
vi.mock('@tauri-apps/api/core', async () => {
  const { applyOps } = await import('./doc');
  return {
    invoke: async (command: string, args: { batch: string; ops: SpacesOp[] }) => {
      switch (command) {
        case 'spaces_load':
          return {
            doc: structuredClone(disk.doc),
            revision: disk.revision,
            blocked: false,
            notice: null,
          };
        case 'spaces_apply': {
          disk.doc = applyOps(disk.doc, structuredClone(args.ops));
          disk.revision += 1;
          const payload = {
            revision: disk.revision,
            origin: 'main',
            batch: args.batch,
            ops: args.ops,
          };
          for (const handler of disk.handlers) handler({ payload });
          return disk.revision;
        }
        case 'spaces_flush':
          return undefined;
        default:
          throw new Error(`unexpected command ${command}`);
      }
    },
  };
});
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_event: string, handler: (event: { payload: unknown }) => void) => {
    disk.handlers.add(handler);
    return () => disk.handlers.delete(handler);
  },
}));
vi.mock('@/modules/settings/preferences', () => ({
  usePreferencesStore: {
    getState: () => ({
      init: async () => undefined,
      ephemeralSpace: {
        ...env.ephemeral,
        name: 'Scratch',
        color: null,
        root: '',
        toolsFollow: 'pane',
      },
    }),
  },
}));
vi.mock('@/modules/platform', () => ({ getLaunchArgDir: () => undefined }));
vi.mock('@/modules/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/workspace')>()),
  workspaceNative: { workspaceAuthorize: async () => undefined },
}));
vi.mock('./loadNotice', () => ({ reportSpacesLoad: () => undefined }));

async function session() {
  vi.resetModules();
  const { useNavigationStore, initialNavigationData } = await import('@/modules/navigation');
  const store = await import('./store');
  const { useSpaces } = await import('./useSpaces');
  const { spaceWrites } = await import('./useSpacePersistence');
  const { bootSpaces } = await import('./useSpacesBoot');
  const { archiveSpace, unarchiveSpace } = await import('./archive');
  useNavigationStore.setState(initialNavigationData());
  return {
    store,
    useSpaces,
    nav: () => useNavigationStore.getState(),
    setNav: useNavigationStore.setState,
    spaceWrites,
    /** Boots as `useSpacesBoot` does: restore, then mark the window booted. */
    boot: async () => {
      await bootSpaces({ launchCwd: '/launch', home: '/home' });
      useNavigationStore.getState().markBooted();
    },
    archiveSpace,
    unarchiveSpace,
  };
}

const meta = (id: string) => ({
  id,
  name: id.toUpperCase(),
  root: `C:/${id}`,
  toolsFollow: 'pane' as const,
  groupId: 'default',
  createdAt: 1,
  updatedAt: 1,
});

/** Three panes: the API on the left, the web and the tests stacked on the right. */
function threePanes(): Tab {
  const right = setSplitRatios(
    splitNode(4, 'col', [
      { kind: 'leaf', id: 2, cwd: 'C:/a/web', profileId: 'detected:pwsh' },
      { kind: 'leaf', id: 3, cwd: 'C:/a/tests', profileId: 'custom:node' },
    ]),
    4,
    [0.25, 0.75],
  );
  const tree = setSplitRatios(
    splitNode(5, 'row', [{ kind: 'leaf', id: 1, cwd: 'C:/a/api' }, right]),
    5,
    [0.6, 0.4],
  );
  return {
    id: 10,
    kind: 'terminal',
    spaceId: 'a',
    title: 'stack',
    cwd: 'C:/a/api',
    paneTree: tree,
    activeLeafId: 3,
    customTitle: 'stack',
    color: 'green',
  };
}

function savedTabs(): Tab[] {
  return [
    threePanes(),
    {
      id: 11,
      kind: 'editor',
      spaceId: 'a',
      title: 'main.rs',
      path: 'C:/a/api/main.rs',
      dirty: false,
      preview: false,
    },
    {
      id: 12,
      kind: 'preview',
      spaceId: 'a',
      title: 'localhost:5173',
      url: 'http://localhost:5173/',
    },
    { id: 13, kind: 'markdown', spaceId: 'b', title: 'notes.md', path: 'C:/b/notes.md' },
    {
      id: 14,
      kind: 'terminal',
      spaceId: 'b',
      title: 'b',
      cwd: 'C:/b',
      paneTree: { kind: 'leaf', id: 15, cwd: 'C:/b' },
      activeLeafId: 15,
    },
  ];
}

/** What a restart must keep of a pane tree, without its ids. */
function treeShape(node: PaneNode, activeLeafId: number): unknown {
  if (isLeaf(node)) {
    return { cwd: node.cwd, profileId: node.profileId, active: node.id === activeLeafId };
  }
  return {
    dir: node.dir,
    ratios: node.ratios,
    children: node.children.map((c) => treeShape(c, activeLeafId)),
  };
}

/** What a restart must keep of a tab, without its ids. */
function tabShape(tab: Tab): unknown {
  const color = 'color' in tab ? tab.color : undefined;
  switch (tab.kind) {
    case 'terminal':
      return {
        kind: tab.kind,
        title: tab.title,
        customTitle: tab.customTitle,
        color,
        tree: treeShape(tab.paneTree, tab.activeLeafId),
      };
    case 'editor':
    case 'markdown':
      return { kind: tab.kind, path: tab.path, color };
    case 'preview':
      return { kind: tab.kind, url: tab.url, color };
    default:
      return { kind: tab.kind };
  }
}

const shapesIn = (tabs: Tab[], spaceId: string) =>
  tabs.filter((t) => t.spaceId === spaceId).map(tabShape);

/** Runs a session with two saved Spaces, A active on its editor, and saves it as the app does. */
async function saveFirstSession() {
  const s = await session();
  s.useSpaces.getState().hydrate([meta('a'), meta('b')], 'a');
  const tabs = savedTabs();
  s.setNav({ tabs, activeId: 11, activeSpaceId: 'a' });
  const snap = { tabs, activeId: 11, activeSpaceId: 'a' };
  const writes = s.spaceWrites(snap, s.useSpaces.getState().spaces, new Map());
  await s.store.commitSpaces([
    { op: 'insert', list: 'spaces', item: meta('a') },
    { op: 'insert', list: 'spaces', item: meta('b') },
    { op: 'set', key: 'activeGroupId', value: 'default' },
    ...writes.map(({ spaceId, state }): SpacesOp => ({ op: 'setState', id: spaceId, state })),
  ]);
  return s;
}

// The first import transforms the whole module graph; later sessions only run it again.
beforeAll(async () => {
  await session();
}, 30_000);

beforeEach(() => {
  disk.doc = {};
  disk.revision = 0;
  disk.handlers.clear();
  env.ephemeral = { enabled: false, startIn: 'ephemeral' };
});

describe('restarting lut restores the saved Spaces', () => {
  it('with the ephemeral Space off: both Spaces, A active on its editor, every tab as it was', async () => {
    await saveFirstSession();
    const s = await session();
    await s.boot();
    const { tabs, activeId } = s.nav();
    expect(s.useSpaces.getState().spaces.map((sp) => sp.id)).toEqual(['a', 'b']);
    expect(s.useSpaces.getState().activeId).toBe('a');
    expect(shapesIn(tabs, 'a')).toEqual(shapesIn(savedTabs(), 'a'));
    expect(shapesIn(tabs, 'b')).toEqual(shapesIn(savedTabs(), 'b'));
    expect(tabs.find((t) => t.id === activeId)).toMatchObject({ kind: 'editor', cold: false });
    expect(tabs.filter((t) => t.id !== activeId).every((t) => t.cold)).toBe(true);
  });

  it('with the ephemeral Space on, starting in the last Space: it comes first, A stays active', async () => {
    await saveFirstSession();
    env.ephemeral = { enabled: true, startIn: 'lastSpace' };
    const s = await session();
    await s.boot();
    const { tabs, activeId } = s.nav();
    const [eph, ...saved] = s.useSpaces.getState().spaces;
    expect(eph.ephemeral).toBeDefined();
    expect(saved.map((sp) => sp.id)).toEqual(['a', 'b']);
    expect(s.useSpaces.getState().activeId).toBe('a');
    expect(shapesIn(tabs, 'a')).toEqual(shapesIn(savedTabs(), 'a'));
    expect(shapesIn(tabs, 'b')).toEqual(shapesIn(savedTabs(), 'b'));
    expect(tabs.find((t) => t.id === activeId)).toMatchObject({ kind: 'editor', spaceId: 'a' });
  });

  it('with the ephemeral Space on, starting in it: the saved tabs wait cold behind its terminal', async () => {
    await saveFirstSession();
    env.ephemeral = { enabled: true, startIn: 'ephemeral' };
    const s = await session();
    await s.boot();
    const { tabs, activeId } = s.nav();
    const eph = s.useSpaces.getState().spaces[0];
    expect(s.useSpaces.getState().activeId).toBe(eph.id);
    expect(tabs.find((t) => t.id === activeId)).toMatchObject({
      kind: 'terminal',
      spaceId: eph.id,
    });
    expect(shapesIn(tabs, 'a')).toEqual(shapesIn(savedTabs(), 'a'));
    expect(tabs.filter((t) => t.spaceId !== eph.id).every((t) => t.cold)).toBe(true);
  });

  it('keeps an archived Space hidden, then unarchives it with its tabs as they were', async () => {
    const first = await saveFirstSession();
    await expect(first.archiveSpace('b')).resolves.toBe('archived');
    const s = await session();
    await s.boot();
    expect(s.useSpaces.getState().spaces.map((sp) => sp.id)).toEqual(['a']);
    expect(s.nav().tabs.some((t) => t.spaceId === 'b')).toBe(false);
    await expect(s.unarchiveSpace('b')).resolves.toBe(true);
    expect(s.useSpaces.getState().spaces.map((sp) => sp.id)).toEqual(['a', 'b']);
    expect(shapesIn(s.nav().tabs, 'b')).toEqual(shapesIn(savedTabs(), 'b'));
    expect(s.useSpaces.getState().activeId).toBe('a');
  });
});
