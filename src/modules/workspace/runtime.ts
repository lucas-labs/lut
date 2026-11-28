import { create } from 'zustand';
import { wslDistroOf } from './paths';

/**
 * Where tools run (ADR-009): git, an external formatter and a language server run on the host or inside a WSL
 * distro. A host path says which folder it is, not where its tools live: a WSL shell in `/mnt/c/dev/x` sits in
 * `C:/dev/x`, yet its git is the distro's.
 */
export type ToolRuntime = { kind: 'host' } | { kind: 'wsl'; distro: string };

export const HOST_RUNTIME: ToolRuntime = { kind: 'host' };

/** A stable key for caches and scopes that depend on where tools run. */
export function runtimeKey(runtime: ToolRuntime): string {
  return runtime.kind === 'wsl' ? `wsl:${runtime.distro}` : 'host';
}

function sameRuntime(a: ToolRuntime, b: ToolRuntime): boolean {
  return runtimeKey(a) === runtimeKey(b);
}

/**
 * Where the tools for `path` run: a folder inside a WSL distro always uses that distro (Windows git over the WSL share
 * is slow and refuses repos it does not own); any other folder uses the runtime of the pane that sets the context.
 */
export function toolsRuntime(
  path: string | null | undefined,
  pane: ToolRuntime | null | undefined,
): ToolRuntime {
  const distro = path ? wslDistroOf(path) : null;
  if (distro) return { kind: 'wsl', distro };
  return pane ?? HOST_RUNTIME;
}

type RuntimeState = {
  /** Each started terminal's runtime, by pane (leaf) id, as `pty_open` resolved it. */
  panes: Record<number, ToolRuntime>;
  /** The runtime of the pane that sets the tools' context: the focused one, or the Space's last focused. */
  context: ToolRuntime;
};

export const useToolRuntimes = create<RuntimeState>(() => ({ panes: {}, context: HOST_RUNTIME }));

export function setPaneRuntime(leafId: number, runtime: ToolRuntime): void {
  const current = useToolRuntimes.getState().panes[leafId];
  if (current && sameRuntime(current, runtime)) return;
  useToolRuntimes.setState((s) => ({ panes: { ...s.panes, [leafId]: runtime } }));
}

export function forgetPaneRuntime(leafId: number): void {
  if (!(leafId in useToolRuntimes.getState().panes)) return;
  useToolRuntimes.setState((s) => {
    const panes = { ...s.panes };
    delete panes[leafId];
    return { panes };
  });
}

export function setContextRuntime(runtime: ToolRuntime): void {
  if (sameRuntime(useToolRuntimes.getState().context, runtime)) return;
  useToolRuntimes.setState({ context: runtime });
}

/** Where the tools for `path` run now, from the context pane. */
export function runtimeFor(path: string | null | undefined): ToolRuntime {
  return toolsRuntime(path, useToolRuntimes.getState().context);
}

/** The context's runtime key, reactive: what scopes keyed by where tools run follow. */
export function useContextRuntimeKey(path: string | null | undefined): string {
  return useToolRuntimes((s) => runtimeKey(toolsRuntime(path, s.context)));
}
