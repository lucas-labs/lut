# ADR-012: Icons shared by profiles, Spaces and Space groups

- **Status:** Proposed
- **Date:** 2026-12-09
- **Issue:** E26-15

## Context

Profiles choose an icon: a built-in id or an image the user picked, copied by lut. E26-15 gives Spaces and Space groups
the same choice, plus an emoji for all three. Until now the copies lived in `profile-icons/`, through the
`profile_icon_import` and `profile_icon_read` commands, and the startup cleanup deleted every copy no profile named.
Spaces live in `lut-spaces.json` and the ephemeral Space's settings in `lut-settings.json`, which the frontend writes
through the store plugin, so a copy only a Space named would have been deleted at the next start. lut has no stable
release yet.

## Decision

- **One value.** An icon is stored as a string: a built-in id (`shell-pwsh`), `emoji:` and one emoji (`emoji:🚀`), or
  `image:` and a copy's name (`image:<32 hex>.<ext>`). Native checks the emoji loosely (short, no letters, spaces or
  control characters); the picker takes exactly one.
- **One folder and two commands.** The copies live in `icons/` in the app config dir, through `icon_import` and
  `icon_read` (`src-tauri/src/modules/icons.rs`).
- **Cleanup owned by the icons module.** At startup it keeps every copy named in `profiles.json`, `lut-spaces.json`,
  `lut-settings.json` and the files they were moved aside as. A store's names are read from its JSON strings, or from
  its text when it does not parse; nothing is deleted while one of these files cannot be read.
- **No migration.** `profile-icons/` is neither moved nor read. A profile with an image chosen before shows its default
  icon until one is chosen again.

## Rejected options

- **Keeping `profile-icons/` and the profile command names.** Spaces and groups would store their images in a folder
  and through commands named after profiles: two names for one concept.
- **A copy folder per owner.** The same image chosen twice would be copied twice, and each owner would need its own
  cleanup.
- **Moving `profile-icons/` once.** lut has no stable release; the few images chosen in betas are picked again.
- **Emojis as plain values without a prefix.** An emoji and a future built-in id could not be told apart by their
  shape, and the stores could not drop an unknown value safely.

## Consequences

- Contracts: `icon_import` and `icon_read` replace the profile icon commands.
- Persisted data: `tab.icon` of a profile, `icon` of a Space and of a group in `lut-spaces.json`, and `icon` of the
  ephemeral Space in `lut-settings.json` share the value above. An unknown value falls back: a profile to its default
  icon, a Space to its initial, a group to no icon.
- A store the frontend adds later that names icons must be added to the cleanup's list.
