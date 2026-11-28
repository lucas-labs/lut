import { Button } from '@/components/ui/button';
import { ColorSwatch } from '@/components/ui/color-picker';
import { RadioGroup, RadioGroupSwatchItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';
import { editSpace, useSavedSpaces } from '@/modules/spaces';
import { accentFor, SPACE_COLOR_NAMES, SPACE_COLORS } from '@/modules/spaces/lib/spaceColor';
import type { SpaceMeta } from '@/modules/spaces/lib/store';
import { useState } from 'react';
import { SectionHeader } from '../components/SectionHeader';
import { SettingRow } from '../components/SettingRow';
import { SettingsGroup } from '../components/SettingsGroup';
import type { SectionProps } from '../sectionProps';
import { TextSetting } from './profiles/fields';
import { RootSetting, ToolsFollowSetting } from './spaceSettings';

function SpaceForm({ space }: { space: SpaceMeta }) {
  const edit = (patch: Parameters<typeof editSpace>[1]) => void editSpace(space.id, patch);
  return (
    <SettingsGroup title={space.name}>
      <TextSetting
        title="Name"
        value={space.name}
        onCommit={(name) => {
          if (name.trim()) edit({ name });
        }}
      />
      <SettingRow title="Color" description="The Space's accent.">
        {(a11y) => (
          <RadioGroup
            {...a11y}
            orientation="horizontal"
            className="flex w-auto gap-1"
            value={space.color === undefined ? 'none' : String(space.color)}
            onValueChange={(v) => edit({ color: v === 'none' ? null : Number(v) })}
          >
            <RadioGroupSwatchItem value="none" aria-label="Theme accent">
              <ColorSwatch kind="none" />
            </RadioGroupSwatchItem>
            {SPACE_COLORS.map((color, i) => (
              <RadioGroupSwatchItem key={color} value={String(i)} aria-label={SPACE_COLOR_NAMES[i]}>
                <ColorSwatch kind="color" color={color} />
              </RadioGroupSwatchItem>
            ))}
          </RadioGroup>
        )}
      </SettingRow>
      <RootSetting value={space.root ?? ''} onCommit={(root) => edit({ root: root || null })} />
      <ToolsFollowSetting value={space.toolsFollow} onChange={(toolsFollow) => edit({ toolsFollow })} />
    </SettingsGroup>
  );
}

/** The saved Spaces (E18-02): the list on the left, the chosen one's settings on the right. */
export function SpacesSection({ openTab, item }: SectionProps) {
  const spaces = useSavedSpaces();
  const [chosenId, setChosenId] = useState<string | null>(null);
  // A deep link (the Space menu's "Space settings…") picks the Space, until another one is chosen here.
  const [linked, setLinked] = useState(item);
  if (item !== linked) {
    setLinked(item);
    setChosenId(item ?? null);
  }

  const header = <SectionHeader title="Spaces" description="Each saved Space's name, color, root and tools." />;
  if (spaces === null) {
    return (
      <div className="flex flex-col">
        {header}
        <p className="mt-6 text-muted-foreground">Loading Spaces...</p>
      </div>
    );
  }
  if (spaces.length === 0) {
    return (
      <div className="flex flex-col">
        {header}
        <p className="mt-6 text-muted-foreground">
          No saved Spaces yet. The ephemeral Space is set up in{' '}
          <Button variant="link" size="inline" onClick={() => openTab('general')}>
            General
          </Button>
          .
        </p>
      </div>
    );
  }

  const chosen = spaces.find((s) => s.id === (chosenId ?? item)) ?? spaces[0];
  return (
    <div className="flex flex-col">
      {header}
      <div className="mt-6 flex items-start gap-6">
        <nav aria-label="Spaces" className="flex w-48 shrink-0 flex-col gap-0.5">
          {spaces.map((space) => {
            const current = space.id === chosen.id;
            return (
              <Button
                key={space.id}
                variant="ghost"
                aria-current={current ? 'true' : undefined}
                onClick={() => setChosenId(space.id)}
                className="w-full justify-start aria-[current=true]:bg-accent aria-[current=true]:text-foreground"
              >
                {/* A Space with no colour of its own shows a neutral dot, not the theme accent. */}
                <span
                  aria-hidden
                  className={cn('size-2 shrink-0 rounded-full', space.color === undefined && 'bg-muted-foreground')}
                  style={space.color === undefined ? undefined : { backgroundColor: accentFor(space) }}
                />
                <span className="min-w-0 flex-1 truncate text-left">{space.name}</span>
              </Button>
            );
          })}
        </nav>
        <div className="min-w-0 flex-1">
          <SpaceForm key={chosen.id} space={chosen} />
        </div>
      </div>
    </div>
  );
}
