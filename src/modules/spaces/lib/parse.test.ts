import { ShapeError } from '@/lib/shape';
import type { Tab } from '@/modules/navigation';
import type { PaneNode } from '@/modules/terminal/lib/panes';
import { describe, expect, it } from 'vitest';
import { parseSpacesStore } from './parse';
import { hydrateTabs, type SerializedNode, serializeTabs } from './serialize';

type Entries = [string, unknown][];

let lastId = 0;
const nextId = () => ++lastId;

function space(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: id.toUpperCase(),
    root: `/${id}`,
    toolsFollow: 'pane',
    groupId: 'default',
    createdAt: 1,
    updatedAt: 2,
    ...over,
  };
}

function leaves(count: number): SerializedNode {
  return {
    kind: 'split',
    dir: 'row',
    children: Array.from({ length: count }, (_, i) => ({ kind: 'leaf', cwd: `/p${i}` })),
  };
}

const terminal = (tree: unknown) => ({ kind: 'terminal', tree });

function store(tabsOfA: unknown[], extra: Entries = []): Entries {
  return [
    ['spaces', [space('a'), space('b')]],
    ['activeId', 'a'],
    ['state:a', { tabs: tabsOfA, activeTabIndex: 0 }],
    ['state:b', { tabs: [terminal({ kind: 'leaf', cwd: '/b' })], activeTabIndex: 0 }],
    ...extra,
  ];
}

/** The field a store that fails validation is reported at. */
function failedAt(entries: Entries): string {
  try {
    parseSpacesStore(entries);
  } catch (error) {
    if (error instanceof ShapeError) return error.path;
    throw error;
  }
  throw new Error('the store was accepted');
}

describe('parseSpacesStore', () => {
  it('reads back what was saved, and the tabs hydrate', () => {
    const tree: PaneNode = {
      kind: 'split',
      id: 10,
      dir: 'col',
      ratios: [0.5, 0.5],
      children: [
        { kind: 'leaf', id: 11, cwd: '/a', profileId: 'pwsh' },
        { kind: 'leaf', id: 12, cwd: '/b' },
      ],
    };
    const tabs = serializeTabs([
      {
        id: 1,
        kind: 'terminal',
        spaceId: 'a',
        title: 't',
        paneTree: tree,
        activeLeafId: 12,
        customTitle: 'Server',
        color: 'red',
      },
      {
        id: 2,
        kind: 'editor',
        spaceId: 'a',
        title: 'x',
        path: '/a/x.ts',
        dirty: false,
        preview: false,
      },
      { id: 3, kind: 'preview', spaceId: 'a', title: 'p', url: 'http://localhost:3000' },
      { id: 4, kind: 'markdown', spaceId: 'a', title: 'm', path: '/a/README.md' },
    ] as Tab[]);
    const spaces = [space('a', { color: 'yellow' }), space('b', { root: null })];
    const parsed = parseSpacesStore([
      ['spaces', spaces],
      ['activeGroupId', 'default'],
      ['state:a', { tabs, activeTabIndex: 2 }],
    ]);

    expect(parsed.spaces).toEqual(spaces);
    expect(parsed.activeGroupId).toBe('default');
    expect(parsed.states.get('a')).toEqual({ tabs, activeTabIndex: 2 });
    expect(parsed.states.has('b')).toBe(false);
    expect(parsed.brokenTabs).toEqual([]);
    const restored = hydrateTabs(parsed.states.get('a')?.tabs ?? [], 'a', nextId);
    expect(restored.map((t) => t.kind)).toEqual(['terminal', 'editor', 'preview', 'markdown']);
    expect(restored[0]).toMatchObject({ customTitle: 'Server', color: 'red', cwd: '/b' });
  });

  it("keeps a Space's colour as a tab's, and drops one of another kind without refusing the file", () => {
    const parsed = parseSpacesStore([
      ['spaces', [space('a', { color: '#ff8800' }), space('b', { color: 3 })]],
    ]);
    expect(parsed.spaces[0].color).toBe('#ff8800');
    expect(parsed.spaces[1]).not.toHaveProperty('color');
  });

  it("keeps a Space's icon of each kind, and drops one lut cannot read without refusing the file", () => {
    const icons = ['rocket', 'emoji:🦊', 'image:0123456789abcdef0123456789abcdef.png'];
    const parsed = parseSpacesStore([
      [
        'spaces',
        [
          ...icons.map((icon, i) => space(`s${i}`, { icon })),
          space('x', { icon: 'emoji:fox' }),
          space('y', { icon: 3 }),
        ],
      ],
    ]);
    expect(parsed.spaces.slice(0, 3).map((s) => s.icon)).toEqual(icons);
    expect(parsed.spaces[3]).not.toHaveProperty('icon');
    expect(parsed.spaces[4]).not.toHaveProperty('icon');
  });

  it('reads where tools look, the pane when a Space does not say', () => {
    const { toolsFollow: _, ...unsaid } = space('a');
    const parsed = parseSpacesStore([['spaces', [unsaid, space('b', { toolsFollow: 'space' })]]]);
    expect(parsed.spaces.map((s) => s.toolsFollow)).toEqual(['pane', 'space']);
  });

  it('reads an archived Space with its saved state, and a Space that does not say as not archived', () => {
    const parsed = parseSpacesStore(
      store([], [['spaces', [space('a'), space('b', { archived: true })]]]),
    );
    expect(parsed.spaces[0]).not.toHaveProperty('archived');
    expect(parsed.spaces[1].archived).toBe(true);
    expect(parsed.states.get('b')?.tabs).toHaveLength(1);
  });

  it('reads an empty store as no Spaces, as on the first run', () => {
    expect(parseSpacesStore([])).toEqual({
      spaces: [],
      groups: [{ id: 'default', name: 'Default' }],
      activeGroupId: null,
      states: new Map(),
      brokenTabs: [],
    });
  });

  it('puts every Space in Default while no group is saved, and keeps the saved groups', () => {
    const { groupId: _groupId, ...noGroup } = space('a');
    const parsed = parseSpacesStore([['spaces', [noGroup]]]);
    expect(parsed.groups).toEqual([{ id: 'default', name: 'Default' }]);
    expect(parsed.spaces[0].groupId).toBe('default');

    const groups = [
      { id: 'default', name: 'Default', activeId: 'a' },
      { id: 'work', name: 'Work', archived: true, activeId: 'w' },
    ];
    const saved = parseSpacesStore([
      ['spaces', [space('a'), space('w', { groupId: 'work' })]],
      ['groups', groups],
      ['activeGroupId', 'work'],
    ]);
    expect(saved.groups).toEqual(groups);
    expect(saved.activeGroupId).toBe('work');
    expect(saved.spaces.map((s) => s.groupId)).toEqual(['default', 'work']);
  });

  it("keeps a group's icon of each kind, and drops one lut cannot read without refusing the file", () => {
    const icons = ['rocket', 'emoji:🦊', 'image:0123456789abcdef0123456789abcdef.png'];
    const parsed = parseSpacesStore([
      ['spaces', [space('a')]],
      [
        'groups',
        [
          { id: 'default', name: 'Default' },
          ...icons.map((icon, i) => ({ id: `g${i}`, name: `G${i}`, icon })),
          { id: 'x', name: 'X', icon: 'emoji:fox' },
          { id: 'y', name: 'Y', icon: 3 },
        ],
      ],
    ]);
    expect(parsed.groups.slice(1, 4).map((g) => g.icon)).toEqual(icons);
    expect(parsed.groups[0]).not.toHaveProperty('icon');
    expect(parsed.groups[4]).not.toHaveProperty('icon');
    expect(parsed.groups[5]).not.toHaveProperty('icon');
  });

  it('moves a Space of an unknown group to Default, adding it when missing', () => {
    const parsed = parseSpacesStore([
      ['spaces', [space('w', { groupId: 'work' }), space('x', { groupId: 'gone' })]],
      ['groups', [{ id: 'work', name: 'Work' }]],
    ]);
    expect(parsed.groups.map((g) => g.id)).toEqual(['default', 'work']);
    expect(parsed.spaces.map((s) => s.groupId)).toEqual(['work', 'default']);
  });

  it('names the field of a store that fails validation', () => {
    expect(failedAt([['spaces', { a: space('a') }]])).toBe('spaces');
    expect(failedAt([['spaces', [space('a'), space('b', { name: 7 })]]])).toBe('spaces[1].name');
    expect(failedAt([['spaces', [space('a'), space('a')]]])).toBe('spaces[1].id');
    expect(failedAt([['spaces', [space('a', { toolsFollow: 'tab' })]]])).toBe(
      'spaces[0].toolsFollow',
    );
    expect(failedAt([['spaces', [space('a', { archived: 'yes' })]]])).toBe('spaces[0].archived');
    expect(failedAt([['activeGroupId', 4]])).toBe('activeGroupId');
    expect(failedAt([['spaces', [space('a', { groupId: 3 })]]])).toBe('spaces[0].groupId');
    expect(failedAt([['groups', [{ id: 'g' }]]])).toBe('groups[0].name');
    const twice = { id: 'g', name: 'G' };
    expect(failedAt([['groups', [twice, twice]]])).toBe('groups[1].id');
    expect(failedAt([['groups', [{ ...twice, archived: 'yes' }]]])).toBe('groups[0].archived');
    expect(failedAt(store([], [['state:a', { tabs: {}, activeTabIndex: 0 }]]))).toBe(
      'state:a.tabs',
    );
    expect(failedAt(store([], [['state:a', { tabs: [], activeTabIndex: '0' }]]))).toBe(
      'state:a.activeTabIndex',
    );
  });

  it('skips and reports a broken tab, and restores the rest of its Space', () => {
    const good = terminal({ kind: 'leaf', cwd: '/a' });
    const parsed = parseSpacesStore(
      store([
        good,
        { kind: 'browser', url: 'x' },
        terminal({ kind: 'split', dir: 'diagonal', children: [] }),
        'not a tab',
        { kind: 'editor', path: '/a/x.ts' },
      ]),
    );

    expect(parsed.states.get('a')?.tabs).toEqual([good, { kind: 'editor', path: '/a/x.ts' }]);
    expect(parsed.states.get('b')?.tabs).toHaveLength(1);
    expect(parsed.brokenTabs).toEqual([
      { spaceId: 'a', index: 1, reason: expect.stringMatching(/state:a\.tabs\[1\]\.kind$/) },
      { spaceId: 'a', index: 2, reason: expect.stringMatching(/state:a\.tabs\[2\]\.tree\.dir$/) },
      { spaceId: 'a', index: 3, reason: expect.stringMatching(/state:a\.tabs\[3\]$/) },
    ]);
  });

  it('keeps a tab with 4 panes and skips one with 5, naming its pane count', () => {
    const parsed = parseSpacesStore(store([terminal(leaves(4)), terminal(leaves(5))]));

    expect(parsed.states.get('a')?.tabs).toEqual([terminal(leaves(4))]);
    expect(parsed.brokenTabs).toEqual([{ spaceId: 'a', index: 1, reason: '5 panes, more than 4' }]);
  });

  it('keeps a tab whose split ratios are unusable, without them', () => {
    const parsed = parseSpacesStore(
      store([
        terminal({ ...leaves(2), ratios: '0.5,0.5' }),
        terminal({ ...leaves(2), ratios: null }),
        terminal({ ...leaves(2), ratios: [0.5, 'half'] }),
        terminal({ ...leaves(2), ratios: [0.25, 0.75] }),
      ]),
    );

    expect(parsed.brokenTabs).toEqual([]);
    expect(parsed.states.get('a')?.tabs).toEqual([
      terminal(leaves(2)),
      terminal(leaves(2)),
      terminal(leaves(2)),
      terminal({ ...leaves(2), ratios: [0.25, 0.75] }),
    ]);
  });

  it('counts a split without children as the one pane it restores to', () => {
    const empty = { kind: 'split', dir: 'col', children: [] };
    const splits = (n: number) =>
      terminal({ kind: 'split', dir: 'row', children: Array(n).fill(empty) });
    const parsed = parseSpacesStore(store([splits(4), splits(5)]));

    expect(parsed.states.get('a')?.tabs).toHaveLength(1);
    expect(parsed.brokenTabs).toEqual([{ spaceId: 'a', index: 1, reason: '5 panes, more than 4' }]);
  });

  it('moves the active tab index past the skipped tabs', () => {
    const broken = { kind: 'browser' };
    const [a, b] = [terminal({ kind: 'leaf', cwd: '/a' }), terminal({ kind: 'leaf', cwd: '/b' })];
    const activeAfterSkips = (tabs: unknown[], activeTabIndex: number) =>
      parseSpacesStore([
        ['spaces', [space('a')]],
        ['state:a', { tabs, activeTabIndex }],
      ]).states.get('a')?.activeTabIndex;

    // The active tab stays active.
    expect(activeAfterSkips([broken, a, b], 1)).toBe(0);
    expect(activeAfterSkips([a, broken, b], 2)).toBe(1);
    expect(activeAfterSkips([a, b, broken], 1)).toBe(1);
    // A skipped active tab gives way to the tab that took its place, or to the last one.
    expect(activeAfterSkips([a, broken, b], 1)).toBe(1);
    expect(activeAfterSkips([a, b, broken], 2)).toBe(1);
    expect(activeAfterSkips([broken], 0)).toBe(0);
  });

  it('ignores fields and keys it does not know, and the state of a Space no longer listed', () => {
    const tab = { ...terminal({ kind: 'leaf', cwd: '/a', zoom: 2 }), blocks: true };
    const parsed = parseSpacesStore(
      store(
        [tab],
        [
          ['spaces', [space('a', { pinned: true }), space('b')]],
          ['state:gone', 'not a state'],
          ['windows', 3],
        ],
      ),
    );

    expect(parsed.spaces[0]).not.toHaveProperty('pinned');
    expect(parsed.states.get('a')?.tabs).toEqual([terminal({ kind: 'leaf', cwd: '/a' })]);
    expect(parsed.states.has('gone')).toBe(false);
    expect(parsed.brokenTabs).toEqual([]);
  });
});
