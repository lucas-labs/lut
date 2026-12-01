// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  listener: null as ((event: { preventDefault: () => void }) => Promise<void>) | null,
  close: vi.fn(async () => {}),
  confirm: vi.fn(async () => true),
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

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Guard() {
  useAppCloseGuard();
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  useNavigationStore.setState({ ...initialNavigationData(), tabs: [] });
  act(() => createRoot(document.createElement('div')).render(createElement(Guard)));
});

async function requestClose() {
  await act(async () => harness.listener?.({ preventDefault: () => {} }));
}

it('asks about a renamed ephemeral Space first, then quits (E16-16)', async () => {
  await requestClose();
  expect(harness.confirm).toHaveBeenCalledTimes(1);
  expect(harness.close).toHaveBeenCalledTimes(1);
});

it('stays open when that question is cancelled', async () => {
  harness.confirm.mockResolvedValueOnce(false);
  await requestClose();
  expect(harness.close).not.toHaveBeenCalled();
});
