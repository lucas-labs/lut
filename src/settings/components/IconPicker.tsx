import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import {
  BUILT_IN_ICONS,
  ChosenIcon,
  EMOJI_ICON_PREFIX,
  EMOJIS,
  IMAGE_ICON_PREFIX,
  importIcon,
  MAX_ICON_BYTES,
  singleEmoji,
} from '@/modules/icons';
import { ArrowTurnBackIcon, ImageIcon, PlusIcon } from '@lut/lut-icons';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'];

/** A section of the picker: the emojis, or a group of the built-in icons. */
export type IconKind = 'emojis' | 'shells' | 'general';

const TITLES: Record<IconKind, string> = { emojis: 'Emoji', shells: 'Shells', general: 'General' };

type Props = {
  /** The chosen icon: a built-in id, `emoji:<emoji>` or `image:<name>`; `undefined` when none is. */
  value: string | undefined;
  /** What the picker's button shows: the icon as it looks where it is used. */
  trigger: ReactNode;
  /** The sections shown, in this order. */
  kinds: readonly IconKind[];
  /** Gets the icon chosen; `undefined` goes back to the default. */
  onChoose: (icon: string | undefined) => void;
};

/** An icon as a button that opens the sections in `kinds`, an image file and the default icon. */
export function IconPicker({ value, trigger, kinds, onChoose }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  /** The emoji being typed after **+**; `null` while the field is closed. */
  const [typed, setTyped] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** Puts the caret in the emoji field as **+** opens it. */
  const focusOnOpen = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
  /**
   * Counts the choices made: an image copied after another choice was made is not saved, nor one copied after the
   * picker left (another item was chosen), which a choice in the picker shown again would not count.
   */
  const choices = useRef(0);
  useEffect(
    () => () => {
      choices.current += 1;
    },
    [],
  );
  const search = query.trim().toLowerCase();
  const matching = (label: string) => !search || label.toLowerCase().includes(search);
  const chosenEmoji = value?.startsWith(EMOJI_ICON_PREFIX) ? value : undefined;
  const otherEmoji = chosenEmoji && !EMOJIS.some(({ emoji }) => `${EMOJI_ICON_PREFIX}${emoji}` === chosenEmoji);

  const openChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery('');
      setError(null);
      setTyped(null);
    }
  };

  const choose = (icon: string | undefined) => {
    choices.current += 1;
    openChange(false);
    onChoose(icon);
  };

  const chooseTyped = () => {
    const emoji = singleEmoji(typed ?? '');
    if (emoji) choose(`${EMOJI_ICON_PREFIX}${emoji}`);
    else setError('Type a single emoji.');
  };

  const chooseImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const extension = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(extension)) {
      setError(`${file.name}: choose a PNG, JPEG, GIF, WebP, SVG or ICO image.`);
      return;
    }
    if (file.size > MAX_ICON_BYTES) {
      setError(`${file.name}: images are limited to 1 MB.`);
      return;
    }
    setImporting(true);
    const choice = choices.current;
    await importIcon(file).then(
      (name) => {
        setImporting(false);
        if (choices.current === choice) choose(`${IMAGE_ICON_PREFIX}${name}`);
      },
      (failure: unknown) => {
        setImporting(false);
        if (choices.current === choice) {
          setError(`${file.name}: ${failure instanceof Error ? failure.message : String(failure)}`);
        }
      },
    );
  };

  const section = (kind: IconKind): ReactNode => {
    if (kind === 'emojis') {
      const emojis = EMOJIS.filter(({ label }) => matching(label));
      if (search && emojis.length === 0) return null;
      return (
        <>
          {emojis.map(({ emoji, label }) => (
            <Button
              key={emoji}
              variant="outline-hover"
              size="icon"
              aria-label={`${label} emoji`}
              title={label}
              aria-pressed={chosenEmoji === `${EMOJI_ICON_PREFIX}${emoji}`}
              onClick={() => choose(`${EMOJI_ICON_PREFIX}${emoji}`)}
            >
              <ChosenIcon icon={`${EMOJI_ICON_PREFIX}${emoji}`} size="md" fallback={null} />
            </Button>
          ))}
          <Button
            variant="outline-hover"
            size="icon"
            aria-label="Another emoji"
            title="Another emoji"
            aria-pressed={Boolean(otherEmoji)}
            onClick={() => {
              setError(null);
              setTyped('');
            }}
          >
            {otherEmoji ? <ChosenIcon icon={chosenEmoji} size="md" fallback={null} /> : <PlusIcon size="md" />}
          </Button>
        </>
      );
    }
    const icons = BUILT_IN_ICONS.filter((icon) => icon.group === kind && matching(icon.label));
    if (icons.length === 0) return null;
    return icons.map(({ id, label, Icon }) => (
      <Button
        key={id}
        variant="outline-hover"
        size="icon"
        aria-label={label}
        title={label}
        aria-pressed={value === id}
        onClick={() => choose(id)}
      >
        <Icon size="md" />
      </Button>
    ));
  };

  const sections = kinds.map((kind) => ({ kind, items: section(kind) })).filter(({ items }) => items !== null);

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Change icon" title="Change icon">
          {trigger}
        </Button>
      </PopoverTrigger>
      {/* It fits the window, 8 px in from its edges: the search stays on top and the image actions at the bottom,
          and the icons scroll between them, with an error after them so a long one never hides them. */}
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-73 gap-2 p-2"
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search icons"
          aria-label="Search icons"
        />
        {/* The focus ring of an icon at the edge stays inside the scroll. */}
        <div data-slot="icon-picker-icons" className="-m-1 flex min-h-0 flex-col gap-2 overflow-y-auto p-1">
          {sections.length === 0 ? (
            <p className="px-0.5 py-1 text-[12px] text-muted-foreground">No icons match.</p>
          ) : (
            sections.map(({ kind, items }) => (
              <div key={kind} className="flex flex-col gap-1.5">
                <h3 className="px-0.5 text-[11px] leading-3.5 text-muted-foreground">{TITLES[kind]}</h3>
                <div className="grid grid-cols-8 gap-1">{items}</div>
              </div>
            ))
          )}
          {error ? (
            <p role="alert" className="px-0.5 text-[12px] leading-4 text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        {typed === null ? null : (
          <Input
            ref={focusOnOpen}
            value={typed}
            onChange={(e) => {
              setError(null);
              setTyped(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                chooseTyped();
              }
            }}
            placeholder="Type or paste an emoji"
            aria-label="Emoji"
          />
        )}
        <Separator />
        <Button
          variant="ghost"
          className="justify-start"
          disabled={importing}
          onClick={() => fileInput.current?.click()}
        >
          <ImageIcon size="sm" />
          Choose image…
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_EXTENSIONS.map((extension) => `.${extension}`).join(',')}
          className="hidden"
          aria-label="Image file"
          onChange={(e) => {
            void chooseImage(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Button variant="ghost" className="justify-start" disabled={!value} onClick={() => choose(undefined)}>
          <ArrowTurnBackIcon size="sm" />
          Reset to default
        </Button>
      </PopoverContent>
    </Popover>
  );
}
