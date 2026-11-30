// @vitest-environment happy-dom
import type { ProfilesList } from '@/modules/profiles';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const listed = vi.hoisted(() => ({ value: null as ProfilesList | null }));
vi.mock('@/modules/profiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/profiles')>()),
  useProfiles: () => listed.value,
}));

const { EmptySpace } = await import('./EmptySpace');

function profile(id: string, name: string) {
  return {
    id,
    name,
    args: [],
    env: {},
    loadUserProfile: false,
    environment: { kind: 'native' },
    tab: { allowShellTitle: true },
    source: 'detected',
    hidden: false,
  } as unknown as ProfilesList['profiles'][number];
}

let host: HTMLDivElement;
let root: Root;
const onNewTab = vi.fn();
const onNewWithProfile = vi.fn();
const onLaunchAgent = vi.fn();

function render() {
  act(() =>
    root.render(
      createElement(EmptySpace, {
        spaceName: 'lut',
        root: '/code/lut',
        onRootChange: vi.fn(),
        onNewTab,
        onNewWithProfile,
        onLaunchAgent,
      }),
    ),
  );
}

const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

beforeEach(() => {
  vi.clearAllMocks();
  listed.value = {
    profiles: [profile('pwsh', 'PowerShell 7'), profile('cmd', 'Command Prompt'), profile('bash', 'Git Bash')],
    defaultProfileId: 'pwsh',
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('names the Space, its root, the default profile and the shortcut', () => {
  render();
  expect(host.textContent).toContain('lut is empty');
  expect(host.textContent).toContain('/code/lut');
  expect(button('New tab')?.textContent).toContain('· PowerShell 7');
  expect(button('New tab')?.querySelector('[data-slot="kbd"]')).not.toBeNull();
});

it('opens a terminal with the default profile from its main button', () => {
  render();
  act(() => button('New tab')?.click());
  expect(onNewTab).toHaveBeenCalledOnce();
});

it('offers the other profiles, each opening its own', () => {
  render();
  expect(host.textContent).toContain('Other profiles');
  act(() => button('Git Bash')?.click());
  expect(onNewWithProfile).toHaveBeenCalledWith('bash');
  expect(button('Command Prompt')).toBeDefined();
});

it('starts one instance of each of the six agents with its saved command', () => {
  render();
  for (const label of ['Claude', 'Codex', 'Gemini', 'Pi', 'OpenCode', 'Grok']) expect(button(label)).toBeDefined();
  act(() => button('Codex')?.click());
  expect(onLaunchAgent).toHaveBeenCalledWith({ agent: 'codex', command: 'codex', instances: 1 });
});

it('shows the plain new tab until the profiles are listed', () => {
  listed.value = null;
  render();
  expect(button('New tab')?.textContent).not.toContain('·');
  expect(host.textContent).not.toContain('Other profiles');
});

it('shows one of the patterns behind', () => {
  render();
  expect(['truchet', 'boxes', 'prompts']).toContain(host.querySelector('[data-pattern]')?.getAttribute('data-pattern'));
});

it('shows a short version when the full one is taller than the workspace', () => {
  const tall = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'SECTION' ? 200 : 0;
  });
  const high = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
  try {
    render();
    const full = host.querySelector('[aria-hidden="true"][inert]');
    expect(full?.textContent).toContain('Open a terminal or start an agent');
    const groups = host.querySelectorAll('[data-slot="button-group"]');
    expect(groups).toHaveLength(2);
    expect(groups[0].textContent).toContain('New tab· PowerShell 7');
    expect(groups[0].querySelector('[aria-label="New tab with another profile"]')).not.toBeNull();
    expect(groups[1].querySelector('[aria-label="Start another agent"]')).not.toBeNull();
    act(() => groups[0].querySelector('button')?.click());
    expect(onNewTab).toHaveBeenCalledOnce();
    act(() => groups[1].querySelector('button')?.click());
    expect(onLaunchAgent).toHaveBeenCalledWith({ agent: 'claude', command: 'claude', instances: 1 });
  } finally {
    tall.mockRestore();
    high.mockRestore();
  }
});
