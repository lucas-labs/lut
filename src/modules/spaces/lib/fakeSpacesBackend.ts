import { applyOps, type SpacesDoc, type SpacesOp } from './doc';
import type { RecoveredFile, SpaceGroup, SpaceMeta } from './store';
import type { ArchivedSpaces } from './view';

type Handler = (event: { payload: unknown }) => void;

type Apply = { batch: string; ops: SpacesOp[]; baseRevision: number | null };

/**
 * A stand-in for the backend's Spaces store and Tauri's IPC, for tests. It applies batches as the backend does,
 * sends each to every listener, and records what the windows asked for. Mock `@tauri-apps/api/core`,
 * `@tauri-apps/api/event` and `@tauri-apps/api/webviewWindow` with `tauriCore`, `tauriEvent` and `tauriWindow`.
 */
function createSpacesBackend() {
  const handlers = new Map<string, Set<Handler>>();
  const held: (() => void)[] = [];
  const backend = {
    doc: {} as SpacesDoc,
    revision: 0,
    blocked: false,
    notice: null as RecoveredFile | null,
    /** What moving the file aside answers; null after it was done once. */
    moveAside: {
      backupPath: '/data/lut-spaces.corrupt-1.json',
      reason: '',
    } as RecoveredFile | null,
    /** What copying the file aside answers; null after it was done once. */
    copyAside: {
      backupPath: '/data/lut-spaces.corrupt-2.json',
      reason: '',
    } as RecoveredFile | null,
    /** Every batch applied, in order. */
    applied: [] as SpacesOp[][],
    flushes: 0,
    /** Set to refuse the next batches with this error. */
    refuse: null as unknown,
    /** Set to keep this window's batches until `release`, as a slow answer would. */
    holding: false,
    flushError: null as unknown,
    /** The requests Settings sent, and the lists windows sent it. */
    requests: [] as unknown[],
    lists: [] as unknown[],
    /** Other commands, answered with undefined. */
    calls: [] as string[],
    /** Each runs once, before the next batch is applied, as a slow write would; one that throws refuses it. */
    beforeApply: [] as ((ops: SpacesOp[]) => unknown)[],
    /** Each runs once, before the next flush writes; one that throws fails it. */
    beforeFlush: [] as (() => unknown)[],
    /** Runs once, right after the next load is answered: what another window does meanwhile. */
    afterLoad: null as (() => void) | null,

    /** Starts over with this document, as a new process would. */
    reset(doc: SpacesDoc = {}) {
      backend.doc = doc;
      backend.revision = 0;
      backend.blocked = false;
      backend.notice = null;
      backend.moveAside = { backupPath: '/data/lut-spaces.corrupt-1.json', reason: '' };
      backend.copyAside = { backupPath: '/data/lut-spaces.corrupt-2.json', reason: '' };
      backend.applied = [];
      backend.flushes = 0;
      backend.refuse = null;
      backend.holding = false;
      backend.flushError = null;
      backend.requests = [];
      backend.lists = [];
      backend.calls = [];
      backend.afterLoad = null;
      backend.beforeApply = [];
      backend.beforeFlush = [];
      held.length = 0;
    },

    /** Applies a batch as another window would. */
    applyFrom(origin: string, ops: SpacesOp[]) {
      backend.apply(origin, {
        batch: `${origin}-${backend.applied.length}`,
        ops,
        baseRevision: null,
      });
    },

    apply(origin: string, { batch, ops, baseRevision }: Apply): number {
      if (baseRevision !== null && baseRevision !== backend.revision) throw 'stale';
      backend.doc = applyOps(backend.doc, ops);
      backend.revision += 1;
      backend.applied.push(ops);
      backend.emit('lut://spaces-changed', { revision: backend.revision, origin, batch, ops });
      return backend.revision;
    },

    /** Lets the held batches through, in the order they were sent. */
    release() {
      backend.holding = false;
      for (const run of held.splice(0)) run();
    },

    emit(event: string, payload: unknown) {
      for (const handler of handlers.get(event) ?? []) handler({ payload });
    },

    listen(event: string, handler: Handler) {
      const set = handlers.get(event) ?? new Set();
      set.add(handler);
      handlers.set(event, set);
      return () => set.delete(handler);
    },

    async invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
      switch (command) {
        case 'spaces_load': {
          const notice = backend.notice;
          backend.notice = null;
          const loaded = {
            doc: backend.doc,
            revision: backend.revision,
            blocked: backend.blocked,
            notice,
          };
          const after = backend.afterLoad;
          backend.afterLoad = null;
          after?.();
          return loaded;
        }
        case 'spaces_move_aside': {
          const recovered = backend.moveAside && { ...backend.moveAside, reason: args.reason };
          if (backend.moveAside) {
            backend.blocked ||= !backend.moveAside.backupPath;
            backend.moveAside = null;
            backend.doc = {};
            backend.revision += 1;
          }
          return { recovered, revision: backend.revision, blocked: backend.blocked };
        }
        case 'spaces_copy_aside': {
          const recovered = backend.copyAside && { ...backend.copyAside, reason: args.reason };
          if (backend.copyAside) backend.blocked ||= !backend.copyAside.backupPath;
          backend.copyAside = null;
          return { recovered, revision: backend.revision, blocked: backend.blocked };
        }
        case 'spaces_apply': {
          if (backend.refuse !== null) throw backend.refuse;
          const apply = args as Apply;
          // Without a hook the batch lands at once, as the backend's in-memory copy takes it.
          const before = backend.beforeApply.shift();
          if (before) await before(apply.ops);
          if (!backend.holding) return backend.apply('main', apply);
          return new Promise((resolve, reject) => {
            held.push(() => {
              try {
                resolve(backend.apply('main', apply));
              } catch (error) {
                reject(error);
              }
            });
          });
        }
        case 'spaces_flush': {
          const beforeFlush = backend.beforeFlush.shift();
          if (beforeFlush) await beforeFlush();
          if (backend.flushError !== null) throw backend.flushError;
          backend.flushes += 1;
          return undefined;
        }
        case 'spaces_request':
          backend.requests.push(args.request);
          return undefined;
        case 'spaces_settings_list':
          backend.lists.push(args.list);
          return undefined;
        default:
          backend.calls.push(command);
          return undefined;
      }
    },
  };
  return backend;
}

export const spacesBackend = createSpacesBackend();

/** The saved Spaces, by id, as the backend holds them. */
export function savedSpaces(): Record<string, unknown>[] {
  return (spacesBackend.doc.spaces ?? []) as Record<string, unknown>[];
}

/** The batches that saved one Space's tabs, as a window writes them before archiving. */
export function stateSaves(): { id: string; state: { tabs: unknown[]; activeTabIndex: number } }[] {
  return spacesBackend.applied.flatMap((ops) => {
    const [op] = ops;
    return ops.length === 1 && op.op === 'setState'
      ? [{ id: op.id, state: op.state as { tabs: unknown[]; activeTabIndex: number } }]
      : [];
  });
}

/** The saved groups as the backend holds them. */
export function savedGroups(): Record<string, unknown>[] {
  return (spacesBackend.doc.groups ?? []) as Record<string, unknown>[];
}

const listen = async (event: string, handler: Handler) => spacesBackend.listen(event, handler);

export const tauriCore = {
  invoke: (command: string, args?: Record<string, unknown>) => spacesBackend.invoke(command, args),
};
export const tauriEvent = {
  listen,
  emit: async (event: string, payload?: unknown) => spacesBackend.emit(event, payload),
};
export const tauriWindow = { getCurrentWebviewWindow: () => ({ label: 'main', listen }) };

/** Starts the backend over with this document and has this window load it. */
export async function loadSpaces(doc: SpacesDoc = {}): Promise<void> {
  spacesBackend.reset(doc);
  const { loadAll } = await import('./store');
  await loadAll();
}

/**
 * Saves these Spaces (the ephemeral ones aside) and the archived ones in the backend, has this window load them and
 * shows them, as boot does. Takes `hydrate`'s arguments.
 */
export async function showSpaces(
  spaces: SpaceMeta[],
  activeId: string | null,
  initialActiveIndex: Record<string, number> = {},
  archived: ArchivedSpaces = { spaces: [], states: new Map() },
  groups: SpaceGroup[] = [{ id: 'default', name: 'Default' }],
): Promise<void> {
  const states = Object.fromEntries([...archived.states].map(([id, s]) => [`state:${id}`, s]));
  await loadSpaces({
    spaces: [...spaces.filter((s) => s.ephemeral === undefined), ...archived.spaces],
    groups,
    ...states,
  });
  const { useSpaces } = await import('./useSpaces');
  useSpaces.getState().hydrate(spaces, activeId, initialActiveIndex, archived, groups);
}
