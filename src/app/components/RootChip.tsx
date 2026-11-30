import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { readRoot } from '@/modules/spaces';
import { FolderIcon } from '@lut/lut-icons';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';

type Props = {
  /** The Space's root; null when it has none. */
  root: string | null;
  onCommit: (root: string | null) => void;
};

/**
 * Where the Space's new tabs start: its root, or "No root". A click turns it into a field and Browse, to set it there;
 * a path that is not a folder is not saved and says so, and empty clears it (as Settings › Spaces does).
 */
export function RootChip({ root, onCommit }: Props) {
  const [editing, setEditing] = useState(false);
  const [missing, setMissing] = useState(false);
  const browsing = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  // Bumped when the field closes or the chip goes: a check still running then is dropped, not saved.
  const edit = useRef(0);

  useEffect(
    () => () => {
      edit.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  const close = () => {
    edit.current += 1;
    setEditing(false);
    setMissing(false);
  };

  const save = async (typed: string) => {
    const current = edit.current;
    const next = await readRoot(typed);
    if (current !== edit.current) return;
    if (next === 'missing') {
      setMissing(true);
      return;
    }
    if (next !== root) onCommit(next);
    close();
  };

  const browse = async () => {
    browsing.current = true;
    const picked = await openDialog({ directory: true, defaultPath: root ?? undefined }).catch(() => null);
    browsing.current = false;
    if (typeof picked === 'string') await save(picked);
  };

  if (!editing) {
    return (
      <Button
        variant="outline-subtle"
        size="sm"
        title="New tabs start here"
        className="max-w-full font-mono"
        onClick={() => setEditing(true)}
      >
        <FolderIcon size="xs" className="text-muted-foreground" />
        {root ? (
          <span className="truncate text-muted-foreground">{root}</span>
        ) : (
          <span className="font-sans text-muted-foreground">No root</span>
        )}
      </Button>
    );
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void save(e.currentTarget.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  // Leaving the field cancels, unless focus moves to Browse or its folder picker is open.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (browsing.current || e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    close();
  };

  return (
    <div className="flex w-full flex-col gap-1" onBlur={onBlur}>
      <div className="flex items-center gap-1.5">
        <Input
          size="sm"
          aria-label="Space root"
          aria-invalid={missing ? true : undefined}
          defaultValue={root ?? ''}
          placeholder="No root"
          className="font-mono"
          ref={field}
          onKeyDown={onKeyDown}
          onChange={() => setMissing(false)}
        />
        <Button variant="outline" size="sm" onClick={() => void browse()}>
          Browse…
        </Button>
      </div>
      {missing ? (
        <p role="alert" className="text-[12px] leading-4 text-destructive">
          There is no folder at this path.
        </p>
      ) : null}
    </div>
  );
}
