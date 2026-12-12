import type { ReactNode } from 'react';
import { type IconKind, IconPicker } from './IconPicker';
import { SettingRow } from './SettingRow';

type Props = {
  description?: ReactNode;
  /** The chosen icon: a built-in id, `emoji:<emoji>` or `image:<name>`; `undefined` when none is. */
  value: string | undefined;
  /** The icon as it shows where it is used. */
  trigger: ReactNode;
  kinds: readonly IconKind[];
  /** Gets the icon chosen; `undefined` goes back to the default. */
  onChoose: (icon: string | undefined) => void;
};

/** The icon of a Space or a Space group, as a setting: the icon picker on the row's right. */
export function IconSetting({ description, value, trigger, kinds, onChoose }: Props) {
  return (
    <SettingRow title="Icon" description={description}>
      <IconPicker value={value} trigger={trigger} kinds={kinds} onChoose={onChoose} />
    </SettingRow>
  );
}
