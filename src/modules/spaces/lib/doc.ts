/**
 * The operations that change the Spaces document, as the backend applies them
 * (`src-tauri/src/modules/spaces/doc.rs`). They know nothing about Spaces: they add, change, remove, move and reorder items
 * of a list by id, and set top-level values.
 */

/** The store file's JSON object. */
export type SpacesDoc = Readonly<Record<string, unknown>>;

type ListKey = 'spaces' | 'groups';

type Item = { id: string } & Record<string, unknown>;

export type SpacesOp =
  /** Adds an item at `index`, or last; an id already in the list refuses the batch. */
  | { op: 'insert'; list: ListKey; item: Item; index?: number }
  /** Sets the item's top-level fields; `null` removes one. A missing item is skipped. */
  | { op: 'patch'; list: ListKey; id: string; fields: Record<string, unknown> }
  /** Removes the item; a missing one is skipped. */
  | { op: 'remove'; list: ListKey; id: string }
  /** Moves the item to the end of its list; a missing one is skipped. */
  | { op: 'moveLast'; list: ListKey; id: string }
  /** Puts these items, in this order, in the places they hold; the others keep theirs. */
  | { op: 'reorder'; list: ListKey; ids: string[] }
  | { op: 'setState'; id: string; state: unknown }
  | { op: 'removeState'; id: string }
  /** Sets a top-level value that is neither a list nor a Space's tabs; `null` removes it. */
  | { op: 'set'; key: string; value: unknown };

const idOf = (item: unknown): unknown =>
  typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : undefined;

/** Returns the list under `list`, empty when missing; throws when it is not a list. */
function listOf(doc: Record<string, unknown>, list: ListKey): unknown[] {
  const value = doc[list] ?? [];
  if (!Array.isArray(value)) throw new Error(`${list} is not a list`);
  return value;
}

/** Returns `fields` with every undefined value as null, so the field is removed rather than dropped from the JSON. */
export function patchFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, v === undefined ? null : v]),
  );
}

function applyOne(doc: Record<string, unknown>, op: SpacesOp): void {
  switch (op.op) {
    case 'insert': {
      if (typeof op.item.id !== 'string') throw new Error('an inserted item needs a string id');
      const items = [...listOf(doc, op.list)];
      if (items.some((i) => idOf(i) === op.item.id))
        throw new Error(`${op.list} already has ${op.item.id}`);
      items.splice(Math.min(op.index ?? items.length, items.length), 0, op.item);
      doc[op.list] = items;
      return;
    }
    case 'patch': {
      if ('id' in op.fields) throw new Error("an item's id cannot change");
      doc[op.list] = listOf(doc, op.list).map((item) => {
        if (idOf(item) !== op.id || typeof item !== 'object' || item === null) return item;
        const next: Record<string, unknown> = { ...item };
        for (const [key, value] of Object.entries(op.fields)) {
          if (value === null) delete next[key];
          else next[key] = value;
        }
        return next;
      });
      return;
    }
    case 'remove':
      doc[op.list] = listOf(doc, op.list).filter((item) => idOf(item) !== op.id);
      return;
    case 'moveLast': {
      const items = listOf(doc, op.list);
      const moving = items.find((item) => idOf(item) === op.id);
      if (moving !== undefined) doc[op.list] = [...items.filter((i) => i !== moving), moving];
      return;
    }
    case 'reorder': {
      const items = [...listOf(doc, op.list)];
      const places: number[] = [];
      const moved: unknown[] = [];
      for (const id of op.ids) {
        const at = items.findIndex((item) => idOf(item) === id);
        if (at >= 0 && !places.includes(at)) {
          places.push(at);
          moved.push(items[at]);
        }
      }
      places.sort((a, b) => a - b);
      places.forEach((at, k) => {
        items[at] = moved[k];
      });
      doc[op.list] = items;
      return;
    }
    case 'setState':
      doc[`state:${op.id}`] = op.state;
      return;
    case 'removeState':
      delete doc[`state:${op.id}`];
      return;
    case 'set':
      if (op.key === 'spaces' || op.key === 'groups' || op.key.startsWith('state:'))
        throw new Error(`${op.key} is not a value to set`);
      if (op.value === null) delete doc[op.key];
      else doc[op.key] = op.value;
  }
}

/** Returns the document with every operation applied; throws, changing nothing, when one is refused. */
export function applyOps(doc: SpacesDoc, ops: readonly SpacesOp[]): SpacesDoc {
  const next: Record<string, unknown> = { ...doc };
  for (const op of ops) applyOne(next, op);
  return next;
}
