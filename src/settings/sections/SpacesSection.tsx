import { DropLine } from '@/components/DropLine';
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
import { type DropEdge, placeBeside, usePointerDrag } from '@/lib/usePointerDrag';
import { cn } from '@/lib/utils';
import { ChosenIcon } from '@/modules/icons';
import { IS_WINDOWS } from '@/modules/platform';
import {
  editGroup,
  editSpace,
  NewSpaceGroupDialog,
  requestArchive,
  requestArchiveGroup,
  requestCreateGroup,
  requestDelete,
  requestDeleteGroup,
  requestReorderGroups,
  requestUnarchive,
  requestUnarchiveGroup,
  SpaceIcon,
  useSavedSpaces,
} from '@/modules/spaces';
import { spaceTint } from '@/modules/spaces/lib/spaceColor';
import type { SpaceGroup, SpaceMeta } from '@/modules/spaces/lib/store';
import { ArchiveIcon, DeleteIcon, PlusIcon, SpacesIcon, UnarchiveIcon } from '@lut/lut-icons';
import { Fragment, type ReactNode, useState } from 'react';
import { ColorSetting } from '../components/ColorSetting';
import type { IconKind } from '../components/IconPicker';
import { IconSetting } from '../components/IconSetting';
import { SectionHeader } from '../components/SectionHeader';
import { SettingsGroup } from '../components/SettingsGroup';
import type { SectionProps } from '../sectionProps';
import { TextSetting } from './profiles/fields';
import { GroupSetting, RootSetting, ToolsFollowSetting } from './spaceSettings';

/** The icon sections a Space or a group chooses from. */
const ICON_KINDS: readonly IconKind[] = ['emojis', 'shells', 'general'];

/** Renders a delete button and the confirmation it opens. */
function DeleteButton({
  label,
  title,
  description,
  onDelete,
}: {
  label: string;
  title: ReactNode;
  description: string;
  onDelete: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        tint="destructive"
        size="icon"
        aria-label={label}
        title={label}
        onClick={() => setDeleting(true)}
      >
        <DeleteIcon size="sm" />
      </Button>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogWarning />
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter actionFirst={IS_WINDOWS}>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={onDelete}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Renders Archive or Unarchive, and Delete with a confirmation. Hides Archive and Delete on a Space lut needs; a
 * Space of an archived group comes back with its group only.
 */
function SpaceActions({ space, removable, shelved }: { space: SpaceMeta; removable: boolean; shelved: boolean }) {
  const archived = space.archived || shelved;
  return (
    <>
      {archived
        ? !shelved && (
            <Button variant="outline" onClick={() => void requestUnarchive(space.id)}>
              <UnarchiveIcon size="sm" />
              Unarchive
            </Button>
          )
        : removable && (
            <Button variant="outline" onClick={() => void requestArchive(space.id)}>
              <ArchiveIcon size="sm" />
              Archive
            </Button>
          )}
      {(archived || removable) && (
        <DeleteButton
          label="Delete space"
          title={<>Delete “{space.name}”?</>}
          description={
            archived
              ? 'Its saved tabs and layout are lost. This cannot be undone.'
              : 'Its tabs close, and its saved tabs and layout are lost. This cannot be undone.'
          }
          onDelete={() => void requestDelete(space.id)}
        />
      )}
    </>
  );
}

function SpaceForm({
  space,
  removable,
  shelved,
  groups,
}: {
  space: SpaceMeta;
  removable: boolean;
  /** Its group is archived. */
  shelved: boolean;
  /** The live groups it can move to, and its own group when that one is archived. */
  groups: SpaceGroup[];
}) {
  const edit = (patch: Parameters<typeof editSpace>[1]) => void editSpace(space.id, patch);
  return (
    <SettingsGroup title={space.name} actions={<SpaceActions space={space} removable={removable} shelved={shelved} />}>
      <TextSetting
        title="Name"
        value={space.name}
        onCommit={(name) => {
          if (name.trim()) edit({ name });
        }}
      />
      <IconSetting
        description="What stands for the Space in the compact sidebar; its initial by default."
        value={space.icon}
        trigger={<SpaceIcon space={space} size="md" />}
        kinds={ICON_KINDS}
        onChoose={(icon) => edit({ icon: icon ?? null })}
      />
      <GroupSetting value={space.groupId} groups={groups} onChange={(groupId) => edit({ groupId })} />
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

/** Returns the count of Spaces in words: "3 Spaces", "1 Space". */
const spacesCount = (n: number) => `${n} ${n === 1 ? 'Space' : 'Spaces'}`;

/**
 * Renders a group's Archive or Unarchive, and Delete with a confirmation that counts its Spaces. Hides Archive and
 * Delete on the last live group.
 */
function GroupActions({
  group,
  spaces,
  ephemeral,
  removable,
}: {
  group: SpaceGroup;
  spaces: number;
  /** It holds the ephemeral Space, whose tabs close with it. */
  ephemeral: boolean;
  removable: boolean;
}) {
  return (
    <>
      {group.archived ? (
        <Button variant="outline" onClick={() => void requestUnarchiveGroup(group.id)}>
          <UnarchiveIcon size="sm" />
          Unarchive
        </Button>
      ) : (
        removable && (
          <Button variant="outline" onClick={() => void requestArchiveGroup(group.id)}>
            <ArchiveIcon size="sm" />
            Archive
          </Button>
        )
      )}
      {(group.archived || removable) && (
        <DeleteButton
          label="Delete group"
          title={
            spaces > 0 ? (
              <>
                Delete group “{group.name}” and its {spacesCount(spaces)}?
              </>
            ) : (
              <>Delete group “{group.name}”?</>
            )
          }
          description={
            spaces > 0
              ? 'Their tabs close, and their saved tabs and layouts are lost. This cannot be undone.'
              : ephemeral
                ? "Its ephemeral Space's tabs close. This cannot be undone."
                : 'This cannot be undone.'
          }
          onDelete={() => void requestDeleteGroup(group.id)}
        />
      )}
    </>
  );
}

function GroupForm({
  group,
  spaces,
  ephemeral,
  removable,
}: {
  group: SpaceGroup;
  spaces: number;
  ephemeral: boolean;
  removable: boolean;
}) {
  return (
    <SettingsGroup
      title={group.name}
      actions={<GroupActions group={group} spaces={spaces} ephemeral={ephemeral} removable={removable} />}
    >
      <TextSetting
        title="Name"
        value={group.name}
        onCommit={(name) => {
          if (name.trim()) void editGroup(group.id, { name });
        }}
      />
      <IconSetting
        description="What stands for the group at the top of the compact sidebar; lut's logo by default."
        value={group.icon}
        trigger={<ChosenIcon icon={group.icon} size="md" fallback={<SpacesIcon size="md" />} />}
        kinds={ICON_KINDS}
        onChoose={(icon) => void editGroup(group.id, { icon: icon ?? null })}
      />
    </SettingsGroup>
  );
}

/** Renders "New group" and the dialog it opens; the group is created without becoming active. */
function NewGroupButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <NewSpaceGroupDialog
        open={open}
        onOpenChange={setOpen}
        onCreate={(name) => void requestCreateGroup(name)}
        description="A group holds its own Spaces."
        trigger={
          <Button variant="ghost" className="mt-2 w-full justify-start">
            <PlusIcon size="sm" />
            New group
          </Button>
        }
      />
    </>
  );
}

/** What the list shows the settings of: a Space or a group. */
type Chosen = { kind: 'space' | 'group'; id: string };

/** Where a dragged group lands. */
type GroupDrop = { groupId: string; edge: DropEdge };

const ENTRY = 'w-full justify-start aria-[current=true]:bg-accent aria-[current=true]:text-foreground';

/** Lists the Spaces under their groups, then the archived ones, and shows the chosen one's settings. */
export function SpacesSection({ openTab, item }: SectionProps) {
  const saved = useSavedSpaces();
  const spaces = saved?.spaces ?? null;
  const [chosen, setChosen] = useState<Chosen | null>(null);
  // A deep link picks the Space, until another one is chosen here.
  const [linked, setLinked] = useState(item);
  if (item !== linked) {
    setLinked(item);
    setChosen(item ? { kind: 'space', id: item } : null);
  }
  const groups = saved?.groups ?? [];
  const live = groups.filter((g) => !g.archived);
  const drag = usePointerDrag<string, GroupDrop>({
    target: (hit, edge, id) => {
      const groupId = hit.getAttribute('data-drop') === 'group' ? hit.getAttribute('data-group-id') : null;
      return groupId && groupId !== id ? { groupId, edge } : null;
    },
    onDrop: (id, { groupId, edge }) => {
      const order = placeBeside(
        live.map((g) => g.id),
        id,
        groupId,
        edge,
      );
      if (order) void requestReorderGroups(order);
    },
  });

  const header = (
    <SectionHeader
      title="Spaces"
      description="Each saved Space's name, group, color, root and tools, and the groups."
    />
  );
  if (spaces === null) {
    return (
      <div className="flex flex-col">
        {header}
        <p className="mt-6 text-muted-foreground">Loading Spaces...</p>
      </div>
    );
  }
  if (spaces.length === 0 && groups.length < 2) {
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
        <div className="w-48">
          <NewGroupButton />
        </div>
      </div>
    );
  }

  const pick = chosen ?? (item ? { kind: 'space' as const, id: item } : null);
  const chosenGroup = pick?.kind === 'group' ? groups.find((g) => g.id === pick.id) : undefined;
  const chosenSpace = chosenGroup ? undefined : (spaces.find((s) => s.id === pick?.id) ?? spaces[0] ?? undefined);
  const archivedGroups = new Set(groups.filter((g) => g.archived).map((g) => g.id));
  const inGroup = (id: string) => spaces.filter((s) => s.groupId === id);
  const listedIn = (id: string) => inGroup(id).filter((s) => !s.archived);
  const archivedOwn = spaces.filter((s) => s.archived && !archivedGroups.has(s.groupId));

  const spaceEntries = (list: SpaceMeta[]) =>
    list.map((space) => {
      const tint = spaceTint(space);
      return (
        <Button
          key={space.id}
          variant="ghost"
          aria-current={space.id === chosenSpace?.id ? 'true' : undefined}
          onClick={() => setChosen({ kind: 'space', id: space.id })}
          className={ENTRY}
        >
          {/* A Space with no colour of its own shows a neutral dot, not the theme accent. */}
          <span
            aria-hidden
            className={cn('size-2 shrink-0 rounded-full', !tint && 'bg-muted-foreground')}
            style={tint ? { backgroundColor: tint } : undefined}
          />
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-left',
              (space.archived || archivedGroups.has(space.groupId)) && 'text-muted-foreground',
            )}
          >
            {space.name}
          </span>
        </Button>
      );
    });

  // A live group's entry is dragged to reorder the groups.
  const groupEntry = (group: SpaceGroup) => (
    <div key={group.id} className="relative" data-drop={group.archived ? undefined : 'group'} data-group-id={group.id}>
      <Button
        variant="ghost"
        aria-current={group.id === chosenGroup?.id ? 'true' : undefined}
        onClick={() => setChosen({ kind: 'group', id: group.id })}
        onPointerDown={group.archived ? undefined : (e) => drag.onPointerDown(e, group.id)}
        onPointerMove={drag.onPointerMove}
        onPointerUp={(e) => drag.onPointerUp(e)}
        onPointerCancel={drag.onPointerCancel}
        className={cn(ENTRY, 'mt-2 font-medium', group.archived && 'text-muted-foreground')}
      >
        <SpacesIcon size="sm" />
        <span className="min-w-0 flex-1 truncate text-left">{group.name}</span>
      </Button>
      {drag.drop?.groupId === group.id && <DropLine edge={drag.drop.edge} />}
    </div>
  );

  const withSpaces = (group: SpaceGroup) => (
    <Fragment key={group.id}>
      {groupEntry(group)}
      {spaceEntries(group.archived ? inGroup(group.id) : listedIn(group.id))}
    </Fragment>
  );
  const archivedList = groups.filter((g) => g.archived);

  return (
    <div className="flex flex-col">
      {header}
      <div className="mt-6 flex items-start gap-6">
        <nav aria-label="Spaces" className="flex w-48 shrink-0 flex-col gap-0.5">
          {live.map(withSpaces)}
          <NewGroupButton />
          {(archivedList.length > 0 || archivedOwn.length > 0) && (
            <>
              <h2 className="mt-4 mb-1 px-2.5 text-[12px] leading-4 text-muted-foreground">Archived</h2>
              {archivedList.map(withSpaces)}
              {spaceEntries(archivedOwn)}
            </>
          )}
        </nav>
        <div className="min-w-0 flex-1">
          {chosenGroup ? (
            <GroupForm
              key={chosenGroup.id}
              group={chosenGroup}
              spaces={inGroup(chosenGroup.id).length}
              ephemeral={saved?.ephemeralGroupIds.includes(chosenGroup.id) ?? false}
              removable={live.length > 1}
            />
          ) : chosenSpace ? (
            <SpaceForm
              key={chosenSpace.id}
              space={chosenSpace}
              removable={saved?.removable.includes(chosenSpace.id) ?? false}
              shelved={archivedGroups.has(chosenSpace.groupId)}
              groups={groups.filter((g) => !g.archived || g.id === chosenSpace.groupId)}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
