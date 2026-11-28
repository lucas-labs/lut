import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ToolsFollow } from '@/modules/spaces/lib/toolsFollow';
import { normalizeHostPath } from '@/modules/workspace/paths';
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useState } from 'react';
import { SettingRow } from '../components/SettingRow';
import { useDraft } from './profiles/fields';

const ROOT_DESCRIPTION =
  "The Space's folder: new tabs open there, and its tools look there when they follow the Space. Empty: the default profile's starting directory.";

/** Whether `path` names a folder lut can open. */
async function isFolder(path: string): Promise<boolean> {
  const stat = await invoke<{ kind: string }>('fs_stat', { path }).catch(() => null);
  return stat?.kind === 'dir';
}

/**
 * A Space's root, the same for a saved Space and the ephemeral one (E16-13): typed, or picked with Browse. A path
 * that is not a folder is not saved and says so; empty clears it.
 */
export function RootSetting({
  value,
  onCommit,
  note,
}: {
  value: string;
  onCommit: (root: string) => void;
  /** Said after the description, for what applies to one Space only. */
  note?: string;
}) {
  const [missing, setMissing] = useState(false);
  const save = async (typed: string): Promise<boolean> => {
    const root = typed.trim();
    if (root && !(await isFolder(root))) {
      setMissing(true);
      return false;
    }
    setMissing(false);
    onCommit(root && normalizeHostPath(root));
    return true;
  };
  const draft = useDraft(value, save);
  const browse = async () => {
    const picked = await openDialog({ directory: true, defaultPath: value || undefined }).catch(() => null);
    if (typeof picked === 'string') void save(picked);
  };
  return (
    <SettingRow
      title="Root"
      description={note ? `${ROOT_DESCRIPTION} ${note}` : ROOT_DESCRIPTION}
      details={
        missing ? (
          <p role="alert" className="text-[12px] leading-4 text-destructive">
            There is no folder at this path.
          </p>
        ) : undefined
      }
    >
      {(a11y) => (
        <div className="flex items-center gap-1.5">
          <Input
            {...a11y}
            {...draft}
            type="text"
            aria-invalid={missing ? true : undefined}
            className="w-55 font-mono"
          />
          <Button variant="outline" onClick={() => void browse()}>
            Browse…
          </Button>
        </div>
      )}
    </SettingRow>
  );
}

const TOOLS_FOLLOW: { value: ToolsFollow; label: string }[] = [
  { value: 'pane', label: 'Pane' },
  { value: 'space', label: 'Space root' },
];

/** Where a Space's tools look: the focused pane's folder or the root. */
export function ToolsFollowSetting({
  value,
  onChange,
}: {
  value: ToolsFollow;
  onChange: (value: ToolsFollow) => void;
}) {
  return (
    <SettingRow
      title="Tools follow"
      description="Where Files, Git, the editor and language servers look: the focused terminal pane's folder, or the Space's root."
    >
      {(a11y) => (
        <Select value={value} onValueChange={(v) => onChange(v as ToolsFollow)}>
          <SelectTrigger {...a11y} value={value}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TOOLS_FOLLOW.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </SettingRow>
  );
}
