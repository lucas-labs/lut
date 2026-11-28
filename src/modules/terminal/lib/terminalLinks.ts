import { openExternalUrl } from '@/lib/external-link';
import { getLspNavigator } from '@/modules/lsp/lib/navigator';
import type { TerminalLinkHit } from '@/modules/terminal/ghostty/core/terminalLinks';
import {
  isLocalFileHost,
  isNetworkOrDevicePath,
  type LinkConfirmReason,
  type LinkPlan,
  pathCandidates,
  planLinkActivation,
  resolveLinkPath,
} from '@/modules/terminal/ghostty/core/terminalLinkTargets';
import { getWslHome, isWslPath, linuxToHostPath, type ToolRuntime } from '@/modules/workspace';
import { invoke } from '@tauri-apps/api/core';
import { homeDir } from '@tauri-apps/api/path';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { hostname } from '@tauri-apps/plugin-os';
import { toast } from 'sonner';

export type LinkActivationContext = {
  /** The pane's last reported working directory, a host path. */
  readonly cwd: string | null;
  readonly focus: () => void;
  /** Where the pane's shell runs: an absolute path it prints is that filesystem's. */
  readonly runtime: ToolRuntime;
  readonly isCurrent: () => boolean;
};

type StatKind = 'file' | 'dir' | 'symlink';

export type LinkActivationDeps = {
  openUrl(url: string, focus: () => void): Promise<void>;
  stat(path: string, localOnly: boolean): Promise<StatKind | null>;
  canonicalize(path: string, localOnly: boolean): Promise<string | null>;
  home(): Promise<string | null>;
  hostname(): Promise<string | null>;
  openInEditor(path: string, line: number): void;
  reveal(path: string): Promise<void>;
  inform(title: string, description?: string): void;
  confirm(prompt: { title: string; description: string; onConfirm: () => void }): void;
};

const CONFIRM_REASONS: Record<LinkConfirmReason, string> = {
  userinfo: 'This link carries a username or password.',
  punycode: 'This link uses an international domain name.',
  mismatch: 'The text shown for this link is not its address.',
  scheme: 'This opens another app.',
};

/** Cmd/Ctrl-click on a terminal link: open it, or say why it was not opened. */
export async function activateTerminalLink(
  hit: TerminalLinkHit,
  context: LinkActivationContext,
  deps: LinkActivationDeps = defaultDeps(context),
): Promise<void> {
  if (!context.isCurrent()) return;
  const plan = planLinkActivation(hit);
  try {
    await runPlan(plan, context, deps);
  } catch (error) {
    console.error('[lut] terminal link failed:', error);
    context.focus();
  }
}

async function runPlan(
  plan: LinkPlan,
  context: LinkActivationContext,
  deps: LinkActivationDeps,
): Promise<void> {
  switch (plan.type) {
    case 'open-url':
      await deps.openUrl(plan.url, context.focus);
      return;
    case 'confirm-url':
      deps.confirm({
        title: `Open ${plan.destination}?`,
        description: `${CONFIRM_REASONS[plan.reason]} ${truncate(plan.url)}`,
        onConfirm: () => {
          if (context.isCurrent()) void deps.openUrl(plan.url, context.focus);
        },
      });
      return;
    case 'block':
      deps.inform(
        plan.scheme ? `Blocked ${plan.scheme}: link` : 'Blocked link',
        plan.reason === 'length' ? 'The address is too long.' : undefined,
      );
      return;
    case 'file-uri': {
      const local = isLocalFileHost(plan.host, plan.host ? await deps.hostname() : null);
      if (!local) {
        deps.inform('Remote file link ignored', plan.host);
        return;
      }
      await openLocalPath(
        [shellPath(plan.path, context.runtime)],
        undefined,
        deps,
        context.isCurrent,
        true,
      );
      return;
    }
    case 'path': {
      const home = plan.path.startsWith('~') ? await deps.home() : null;
      const candidates = pathCandidates(plan.path)
        .map((candidate) => resolveLinkPath(candidate, { cwd: context.cwd, home }))
        .filter((candidate): candidate is string => candidate !== null)
        .map((candidate) => shellPath(candidate, context.runtime));
      if (candidates.length === 0) return;
      const opened = await openLocalPath(candidates, plan.line, deps, context.isCurrent);
      if (!opened && context.isCurrent()) deps.inform('File not found', truncate(plan.path));
      return;
    }
  }
}

async function openLocalPath(
  candidates: readonly string[],
  line: number | undefined,
  deps: LinkActivationDeps,
  isCurrent: () => boolean,
  localOnly = false,
): Promise<boolean> {
  for (const candidate of candidates) {
    if (!isCurrent()) return false;
    const target = await existingTarget(candidate, deps, localOnly);
    if (!isCurrent()) return false;
    if (!target) continue;
    if (target.kind === 'dir') await deps.reveal(target.path);
    else deps.openInEditor(target.path, line ?? 1);
    return true;
  }
  return false;
}

async function existingTarget(
  path: string,
  deps: LinkActivationDeps,
  localOnly: boolean,
): Promise<{ path: string; kind: 'file' | 'dir' } | null> {
  if (localOnly && isNetworkOrDevicePath(path)) return null;
  const kind = await deps.stat(path, localOnly);
  if (kind === null) return null;
  if (kind !== 'symlink' && !path.split('/').includes('..')) return { path, kind };
  const canonical = await deps.canonicalize(path, localOnly);
  if (!canonical || (localOnly && isNetworkOrDevicePath(canonical))) return null;
  const resolved = await deps.stat(canonical, localOnly);
  if (resolved === null) return null;
  return { path: canonical, kind: resolved === 'dir' ? 'dir' : 'file' };
}

/** A path the shell printed, as a host path: inside WSL an absolute `/…` path is the distro's. */
function shellPath(path: string, runtime: ToolRuntime): string {
  if (runtime.kind !== 'wsl' || !path.startsWith('/') || path.startsWith('//')) return path;
  return linuxToHostPath(runtime.distro, path);
}

function truncate(text: string, max = 200): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function defaultDeps(context: LinkActivationContext): LinkActivationDeps {
  const runtime = context.runtime;
  const navigator = getLspNavigator();
  return {
    openUrl: (url, focus) => openExternalUrl(url, focus),
    stat: async (path, localOnly) => {
      const stat = await invoke<{ kind: StatKind }>('fs_stat', {
        path,
        localOnly,
      }).catch(() => null);
      return stat?.kind ?? null;
    },
    canonicalize: (path, localOnly) =>
      invoke<string>('fs_canonicalize', { path, localOnly }).catch(() => null),
    home: async () => {
      try {
        return runtime.kind === 'wsl' ? await getWslHome(runtime.distro) : await homeDir();
      } catch {
        return null;
      }
    },
    hostname: () => hostname().catch(() => null),
    openInEditor: (path, line) => navigator?.openFile(path, line),
    reveal: async (path) => {
      if (isWslPath(path)) return;
      await revealItemInDir(/^[A-Za-z]:/.test(path) ? path.replace(/\//g, '\\') : path);
    },
    inform: (title, description) => toast(title, { description }),
    confirm: ({ title, description, onConfirm }) =>
      toast(title, {
        description,
        duration: 15_000,
        action: { label: 'Open', onClick: onConfirm },
      }),
  };
}
