import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogWarning,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { IS_WINDOWS } from '@/modules/platform';
import { editSpace, requestArchive, requestDelete, requestUnarchive, useSavedSpaces } from '@/modules/spaces';
import { spaceTint } from '@/modules/spaces/lib/spaceColor';
import type { SpaceMeta } from '@/modules/spaces/lib/store';
import { ArchiveIcon, DeleteIcon, UnarchiveIcon } from '@lut/lut-icons';
import { useState } from 'react';
import { ColorSetting } from '../components/ColorSetting';
import { SectionHeader } from '../components/SectionHeader';
import { SettingsGroup } from '../components/SettingsGroup';
import type { SectionProps } from '../sectionProps';
import { TextSetting } from './profiles/fields';
import { RootSetting, ToolsFollowSetting } from './spaceSettings';

/** Renders Archive or Unarchive, and Delete with a confirmation. Hides Archive and Delete on the last Space. */
function SpaceActions({ space, canRemove }: { space: SpaceMeta; canRemove: boolean }) {
  const [deleting, setDeleting] = useState(false);
  const removable = space.archived || canRemove;
  return (
    <>
      {space.archived ? (
        <Button variant="outline" onClick={() => void requestUnarchive(space.id)}>
          <UnarchiveIcon size="sm" />
          Unarchive
        </Button>
      ) : (
        canRemove && (
          <Button variant="outline" onClick={() => void requestArchive(space.id)}>
            <ArchiveIcon size="sm" />
            Archive
          </Button>
        )
      )}
      {removable && (
        <Button
          variant="ghost"
          tint="destructive"
          size="icon"
          aria-label="Delete space"
          title="Delete space"
          onClick={() => setDeleting(true)}
        >
          <DeleteIcon size="sm" />
        </Button>
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>Delete “{space.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {space.archived
                ? 'Its saved tabs and layout are lost. This cannot be undone.'
                : 'Its tabs close, and its saved tabs and layout are lost. This cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={() => void requestDelete(space.id)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SpaceForm({ space, canRemove }: { space: SpaceMeta; canRemove: boolean }) {
  const edit = (patch: Parameters<typeof editSpace>[1]) => void editSpace(space.id, patch);
  return (
    <SettingsGroup title={space.name} actions={<SpaceActions space={space} canRemove={canRemove} />}>
      <TextSetting
        title="Name"
        value={space.name}
        onCommit={(name) => {
          if (name.trim()) edit({ name });
        }}
      />
      <ColorSetting
        description="The Space's color, as a tab's."
        color={space.color ?? null}
        onChoose={(color) => edit({ color })}
      />
      <RootSetting value={space.root ?? ''} onCommit={(root) => edit({ root: root || null })} />
      <ToolsFollowSetting value={space.toolsFollow} onChange={(toolsFollow) => edit({ toolsFollow })} />
    </SettingsGroup>
  );
}

/** The saved Spaces (E18-02): the list on the left, the chosen one's settings on the right. */
export function SpacesSection({ openTab, item }: SectionProps) {
  const saved = useSavedSpaces();
  const spaces = saved?.spaces ?? null;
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
  const listed = spaces.filter((s) => !s.archived);
  const archived = spaces.filter((s) => s.archived);
  const entries = (group: SpaceMeta[]) =>
    group.map((space) => {
      const current = space.id === chosen.id;
      const tint = spaceTint(space);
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
            className={cn('size-2 shrink-0 rounded-full', !tint && 'bg-muted-foreground')}
            style={tint ? { backgroundColor: tint } : undefined}
          />
          <span className={cn('min-w-0 flex-1 truncate text-left', space.archived && 'text-muted-foreground')}>
            {space.name}
          </span>
        </Button>
      );
    });
  return (
    <div className="flex flex-col">
      {header}
      <div className="mt-6 flex items-start gap-6">
        <nav aria-label="Spaces" className="flex w-48 shrink-0 flex-col gap-0.5">
          {entries(listed)}
          {archived.length > 0 && (
            <>
              <h2 className="mt-4 mb-1 px-2.5 text-[12px] leading-4 text-muted-foreground first:mt-0">Archived</h2>
              {entries(archived)}
            </>
          )}
        </nav>
        <div className="min-w-0 flex-1">
          <SpaceForm key={chosen.id} space={chosen} canRemove={saved?.canRemove ?? false} />
        </div>
      </div>
    </div>
  );
}
