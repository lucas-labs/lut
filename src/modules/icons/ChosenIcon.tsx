import { cn } from '@/lib/utils';
import { LUT_ICON_SIZES, type LutIconSize } from '@lut/lut-icons';
import { type ReactNode, useEffect, useState } from 'react';
import { builtInIcon } from './catalog';
import { readIcon } from './commands';
import { readIconValue } from './value';

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
};

/** This window's images, by copy name: a URL, or `null` when the copy could not be read. */
const loading = new Map<string, Promise<string | null>>();
const loaded = new Map<string, string | null>();

function loadImage(name: string): Promise<string | null> {
  let image = loading.get(name);
  if (!image) {
    const type = MEDIA_TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? '';
    image = readIcon(name)
      .then((bytes) => URL.createObjectURL(new Blob([bytes], { type })))
      // A missing or unreadable copy shows the fallback, without telling.
      .catch(() => null)
      .then((url) => {
        loaded.set(name, url);
        return url;
      });
    loading.set(name, image);
  }
  return image;
}

/**
 * Returns the URL of an image icon, once read; `null` while reading or when it cannot be shown. An image this window
 * read already shows from the first render.
 */
function useImage(name: string | null): string | null {
  const [image, setImage] = useState(() => (name ? { name, url: loaded.get(name) ?? null } : null));
  useEffect(() => {
    if (!name) return;
    let alive = true;
    void loadImage(name).then((url) => {
      if (alive) setImage({ name, url });
    });
    return () => {
      alive = false;
    };
  }, [name]);
  return image?.name === name ? image.url : null;
}

type Props = {
  /** The stored icon: a built-in id, `emoji:<emoji>` or `image:<name>`. */
  icon: string | undefined;
  size?: LutIconSize;
  className?: string;
  /** Shown when there is no icon, or it is unknown or cannot be read. */
  fallback: ReactNode;
};

/** A chosen icon, emoji, built-in or image, at an icon size; `fallback` when there is none to show. */
export function ChosenIcon({ icon, size = 'sm', className, fallback }: Props) {
  const value = readIconValue(icon);
  const url = useImage(value?.kind === 'image' ? value.name : null);
  const [broken, setBroken] = useState<string | null>(null);
  const px = LUT_ICON_SIZES[size].px;
  if (value?.kind === 'emoji') {
    return (
      <span
        aria-hidden
        className={cn('inline-block shrink-0 text-center', className)}
        style={{ fontSize: px, lineHeight: `${px}px`, width: px }}
      >
        {value.emoji}
      </span>
    );
  }
  if (value?.kind === 'image') {
    if (!url || url === broken) return fallback;
    return (
      <img
        src={url}
        alt=""
        width={px}
        height={px}
        draggable={false}
        onError={() => setBroken(url)}
        className={cn('shrink-0 object-contain', className)}
      />
    );
  }
  const Icon = value ? builtInIcon(value.id)?.Icon : undefined;
  return Icon ? <Icon size={size} className={className} /> : fallback;
}
