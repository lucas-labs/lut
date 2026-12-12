import { ChosenIcon } from '@/modules/icons';
import type { LutIconSize } from '@lut/lut-icons';
import type { SpaceMeta } from './lib/store';

/** A Space's mark when it has no icon: the first character of its name, upper-cased; an emoji stays whole. */
export function spaceInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '?';
}

type Props = {
  space: Pick<SpaceMeta, 'name' | 'icon'>;
  size?: LutIconSize;
};

/** What stands for a Space: its chosen icon, or the initial of its name. */
export function SpaceIcon({ space, size = 'sm' }: Props) {
  return <ChosenIcon icon={space.icon} size={size} fallback={spaceInitial(space.name)} />;
}
