import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ToolsFollow } from '@/modules/spaces/lib/toolsFollow';
import { SettingRow } from '../components/SettingRow';
import { TextSetting } from './profiles/fields';

const ROOT_DESCRIPTION =
  "The Space's folder: new tabs open there, and its tools look there when they follow the Space. Empty: the default profile's starting directory.";

/** A Space's root, the same for a saved Space and the ephemeral one (E16-13). */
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
  return (
    <TextSetting
      title="Root"
      description={note ? `${ROOT_DESCRIPTION} ${note}` : ROOT_DESCRIPTION}
      value={value}
      onCommit={(root) => onCommit(root.trim())}
      mono
    />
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
