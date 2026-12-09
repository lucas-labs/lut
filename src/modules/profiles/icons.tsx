import { builtInIcon, ChosenIcon } from '@/modules/icons';
import { type LutIconSize, TerminalIcon } from '@lut/lut-icons';
import type { TerminalProfile } from './model';

/** Icons of the shells lut detects, by detected id source and by executable name. */
const SHELL_ICONS: Record<string, string> = {
  pwsh: 'shell-pwsh',
  powershell: 'shell-pwsh',
  cmd: 'shell-cmd',
  'git-bash': 'shell-gitbash',
  bash: 'shell-bash',
  zsh: 'shell-zsh',
  fish: 'shell-fish',
  nu: 'shell-nu',
  wsl: 'shell-wsl',
};

const DETECTED_PREFIX = 'detected:';

type IconSource = Pick<TerminalProfile, 'id' | 'executable' | 'environment'>;

/** The icon of a profile with none chosen: its distro's, its shell's, or the terminal. */
export function defaultIconId(profile: IconSource): string {
  if (profile.environment.kind === 'wsl') {
    const distro = profile.environment.distro?.toLowerCase();
    if (!distro) return 'shell-wsl';
    if (distro.startsWith('ubuntu')) return 'shell-ubuntu';
    if (distro.startsWith('debian')) return 'shell-debian';
    return 'shell-linux';
  }
  if (profile.id.startsWith(DETECTED_PREFIX)) {
    const byId = SHELL_ICONS[profile.id.slice(DETECTED_PREFIX.length)];
    if (byId) return byId;
  }
  const program = profile.executable
    ?.split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.exe$/, '');
  return (program && SHELL_ICONS[program]) || 'terminal';
}

type ProfileIconProps = {
  profile: IconSource & Pick<TerminalProfile, 'tab'>;
  size?: LutIconSize;
  className?: string;
};

/** A profile's chosen icon, emoji, built-in or image, or its default one. */
export function ProfileIcon({ profile, size = 'sm', className }: ProfileIconProps) {
  const Default = builtInIcon(defaultIconId(profile))?.Icon ?? TerminalIcon;
  return (
    <ChosenIcon
      icon={profile.tab.icon}
      size={size}
      className={className}
      fallback={<Default size={size} className={className} />}
    />
  );
}
