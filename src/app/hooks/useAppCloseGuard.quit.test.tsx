// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  listener: null as ((event: { preventDefault: () => void }) => Promise<void>) | null,
  close: vi.fn(async () => {}),
  confirm: vi.fn(async () => true),
  /** The terminal leaves running a program. */
  busy: new Set<number>(),
}));
vi.mock('@/modules/terminal', async (original) => ({
  ...(await original<typeof import('@/modules/terminal')>()),
  leafHasForegroundProcess: async (leafId: number) => harness.busy.has(leafId),
}));
vi.mock('@/modules/platform', async (original) => ({
  ...(await original<typeof import('@/modules/platform')>()),
  closeWindow: harness.close,
  onWindowCloseRequested: (listener: typeof harness.listener) => {
    harness.listener = listener;
    return () => {};
  },
}));
vi.mock('./ephemeralSpacePrompt', () => ({ confirmEphemeralSpace: harness.confirm }));

const { useAppCloseGuard } = await import('./useAppCloseGuard');
const { useNavigationStore, initialNavigationData } = await import('@/modules/navigation');
const { useSpaces } = await import('@/modules/spaces');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Guard() {
  useAppCloseGuard();
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  harness.busy.clear();
  useNavigationStore.setState({ ...initialNavigationData(), tabs: [] });
  act(() => createRoot(document.createElement('div')).render(createElement(Guard)));
});

async function requestClose() {
  await act(async () => harness.listener?.({ preventDefault: () => {} }));
}

it('asks about a renamed ephemeral Space first, then quits', async () => {
  await requestClose();
  expect(harness.confirm).toHaveBeenCalledTimes(1);
  expect(harness.close).toHaveBeenCalledTimes(1);
});

it('stays open when that question is cancelled', async () => {
  harness.confirm.mockResolvedValueOnce(false);
  await requestClose();
  expect(harness.close).not.toHaveBeenCalled();
});

it('counts a process still running in another Space group, not only in the active one', async () => {
  const space = (id: string, groupId: string) => ({
    id,
    name: id,
    groupId,
    root: null,
    toolsFollow: 'pane' as const,
    createdAt: 0,
    updatedAt: 0,
  });
  useSpaces.getState().hydrate([space('a', 'default'), space('w', 'work')], 'a', {}, undefined, [
    { id: 'default', name: 'Default' },
    { id: 'work', name: 'Work' },
  ]);
  const terminal = (id: number, spaceId: string) =>
    ({
      id,
      kind: 'terminal',
      spaceId,
      title: 'shell',
      paneTree: { kind: 'leaf', id: id * 10 },
      activeLeafId: id * 10,
    }) as const;
  useNavigationStore.setState({ tabs: [terminal(1, 'a'), terminal(2, 'w')], activeId: 1 });
  harness.busy.add(20);
  await requestClose();
  expect(harness.close).not.toHaveBeenCalled();
});
