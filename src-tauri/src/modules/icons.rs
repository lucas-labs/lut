//! Icons the user chose for profiles, Spaces and Space groups. An icon is a built-in id
//! (`shell-pwsh`), one emoji (`emoji:🚀`) or an image taken from the user's files
//! (`image:<name>`). lut keeps its own copy of an image in `icons/`, inside its app config dir, so
//! moving or deleting the original keeps the icon.

use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

use crate::modules::fs::atomic::write_atomic;

/// Folder of the copies, inside lut's app config dir.
pub const ICONS_DIR: &str = "icons";

/// An icon that is a copy: this prefix, then the copy's name.
pub const IMAGE_PREFIX: &str = "image:";

/// An icon that is an emoji: this prefix, then the emoji.
pub const EMOJI_PREFIX: &str = "emoji:";

pub const MAX_ICON_BYTES: usize = 1024 * 1024;

/// Longest emoji kept, in bytes: room for the longest sequences, such as a couple with two skin
/// tones (35 bytes), never a sentence.
const MAX_EMOJI_BYTES: usize = 64;

const EXTENSIONS: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"];

/// The app config dir, where `icons/` lives.
pub struct IconsState {
    pub dir: PathBuf,
}

/// A built-in icon id (`shell-pwsh`), `emoji:` and an emoji, or `image:` and the name of a copy.
/// The emoji is only checked loosely, so no text gets in: the picker takes exactly one.
pub fn is_valid_icon(value: &str) -> bool {
    if let Some(name) = value.strip_prefix(IMAGE_PREFIX) {
        return is_image_name(name);
    }
    if let Some(emoji) = value.strip_prefix(EMOJI_PREFIX) {
        return is_emoji_like(emoji);
    }
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Short, with no letters, spaces or control characters.
fn is_emoji_like(emoji: &str) -> bool {
    !emoji.is_empty()
        && emoji.len() <= MAX_EMOJI_BYTES
        && !emoji
            .chars()
            .any(|c| c.is_ascii_alphabetic() || c.is_whitespace() || c.is_control())
}

/// `<32 hex digits>.<extension>`, the names `import` gives: no name reaches outside the folder.
fn is_image_name(name: &str) -> bool {
    let Some((stem, extension)) = name.split_once('.') else {
        return false;
    };
    stem.len() == 32
        && stem
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        && EXTENSIONS.contains(&extension)
}

/// Copies an image into the icons folder and returns the copy's name.
fn import(dir: &Path, bytes: &[u8], extension: &str) -> Result<String, String> {
    let extension = extension.to_ascii_lowercase();
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!("unsupported image type: {extension}"));
    }
    if bytes.is_empty() {
        return Err("the image is empty".into());
    }
    if bytes.len() > MAX_ICON_BYTES {
        return Err("the image is larger than 1 MB".into());
    }
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    let stem: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let name = format!("{stem}.{extension}");
    let folder = dir.join(ICONS_DIR);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    write_atomic(&folder.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

fn read(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    if !is_image_name(name) {
        return Err("not an icon".into());
    }
    std::fs::read(dir.join(ICONS_DIR).join(name)).map_err(|e| e.to_string())
}

/// A store file that may name copies, and the start of the names it is moved aside under when it
/// cannot be used: a file moved aside may be fixed and put back by hand, so its copies stay too.
pub struct NamingFile {
    pub path: PathBuf,
    pub backup_prefix: Option<&'static str>,
}

/// Adds the copies a store file names: from its JSON strings, or from its text when it does not
/// parse, as a file moved aside may not.
fn collect_names_in_file(bytes: &[u8], names: &mut HashSet<String>) {
    match serde_json::from_slice::<serde_json::Value>(bytes) {
        Ok(value) => collect_image_names(&value, names),
        Err(_) => names.extend(image_names_in(&String::from_utf8_lossy(bytes))),
    }
}

/// Reads the copies the files and their backups name. An error when a file that exists could not
/// be read: its copies are unknown.
fn named_by(files: &[NamingFile]) -> io::Result<HashSet<String>> {
    let mut names = HashSet::new();
    for file in files {
        match std::fs::read(&file.path) {
            Ok(bytes) => collect_names_in_file(&bytes, &mut names),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        let (Some(prefix), Some(folder)) = (file.backup_prefix, file.path.parent()) else {
            continue;
        };
        let entries = match std::fs::read_dir(folder) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        for entry in entries {
            let entry = entry?;
            let is_backup = entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.starts_with(prefix));
            if is_backup {
                collect_names_in_file(&std::fs::read(entry.path())?, &mut names);
            }
        }
    }
    Ok(names)
}

/// Adds the copies named by every string in `value`, however the file escaped them.
fn collect_image_names(value: &serde_json::Value, names: &mut HashSet<String>) {
    match value {
        serde_json::Value::String(text) => {
            if let Some(name) = text
                .strip_prefix(IMAGE_PREFIX)
                .filter(|name| is_image_name(name))
            {
                names.insert(name.to_owned());
            }
        }
        serde_json::Value::Array(items) => {
            items
                .iter()
                .for_each(|item| collect_image_names(item, names));
        }
        serde_json::Value::Object(fields) => {
            fields
                .values()
                .for_each(|field| collect_image_names(field, names));
        }
        _ => {}
    }
}

fn image_names_in(text: &str) -> Vec<String> {
    text.match_indices(IMAGE_PREFIX)
        .map(|(at, _)| {
            text[at + IMAGE_PREFIX.len()..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '.')
                .collect::<String>()
        })
        .filter(|name| is_image_name(name))
        .collect()
}

/// Deletes the copies none of `files` names, nor the files they were moved aside as: a replaced or
/// reset icon, a deleted profile or Space. Only at startup, so a copy just imported, whose owner
/// is not saved yet, is never deleted; and not at all while one of the files cannot be read.
pub fn remove_unused(dir: &Path, files: &[NamingFile]) {
    let Ok(entries) = std::fs::read_dir(dir.join(ICONS_DIR)) else {
        return;
    };
    let keep = match named_by(files) {
        Ok(names) => names,
        Err(error) => {
            log::warn!("icons kept: a store naming them could not be read: {error}");
            return;
        }
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if is_image_name(name) && !keep.contains(name) {
            if let Err(error) = std::fs::remove_file(entry.path()) {
                log::warn!("unused icon {name} not deleted: {error}");
            }
        }
    }
}

/// The preferences store, which the frontend writes through the store plugin: the ephemeral Space's
/// icon lives there.
const SETTINGS_FILE: &str = "lut-settings.json";

/// Deletes the copies no profile, Space, Space group or ephemeral Space names: `remove_unused` over
/// every store that holds icons. Deletes nothing when a store's path cannot be resolved.
pub fn remove_unused_at_startup(app: &tauri::AppHandle, config_dir: &Path) {
    use crate::modules::{profiles::store as profiles, spaces};
    let resolve = |file| tauri_plugin_store::resolve_store_path(app, file);
    let (Ok(spaces_file), Ok(settings_file)) =
        (resolve(spaces::SPACES_FILE), resolve(SETTINGS_FILE))
    else {
        log::warn!("icons kept: the stores naming them could not be found");
        return;
    };
    remove_unused(
        config_dir,
        &[
            NamingFile {
                path: config_dir.join(profiles::PROFILES_FILE),
                backup_prefix: Some(profiles::BACKUP_PREFIX),
            },
            NamingFile {
                path: spaces_file,
                backup_prefix: Some(spaces::BACKUP_PREFIX),
            },
            NamingFile {
                path: settings_file,
                backup_prefix: None,
            },
        ],
    );
}

/// The image is the raw body, its extension the `x-icon-extension` header.
#[tauri::command]
pub async fn icon_import(
    state: State<'_, IconsState>,
    request: Request<'_>,
) -> Result<String, String> {
    let extension = request
        .headers()
        .get("x-icon-extension")
        .and_then(|value| value.to_str().ok())
        .ok_or("missing x-icon-extension header")?
        .to_owned();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the image as a raw body".into());
    };
    let (dir, bytes) = (state.dir.clone(), bytes.clone());
    tauri::async_runtime::spawn_blocking(move || import(&dir, &bytes, &extension))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn icon_read(state: State<'_, IconsState>, name: String) -> Result<Response, String> {
    let dir = state.dir.clone();
    tauri::async_runtime::spawn_blocking(move || read(&dir, &name).map(Response::new))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = "0123456789abcdef0123456789abcdef.png";

    fn files(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = std::fs::read_dir(dir.join(ICONS_DIR))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn naming(dir: &Path, file: &str, backup_prefix: Option<&'static str>) -> NamingFile {
        NamingFile {
            path: dir.join(file),
            backup_prefix,
        }
    }

    #[test]
    fn built_in_ids_emojis_and_copies_are_valid_icons() {
        for icon in [
            "terminal",
            "shell-pwsh",
            "agent-claude",
            "emoji:🚀",
            "emoji:👨‍💻",
            "emoji:🇦🇷",
            "emoji:1️⃣",
            "emoji:👩🏽‍❤️‍💋‍👨🏿",
            &format!("image:{NAME}"),
        ] {
            assert!(is_valid_icon(icon), "{icon}");
        }
    }

    #[test]
    fn paths_text_and_other_names_are_not_icons() {
        for icon in [
            "",
            "Shell-Pwsh",
            "C:\\icons\\a.png",
            "image:",
            "image:../profiles.json",
            "image:..\\0123456789abcdef0123456789abcdef.png",
            "image:0123456789abcdef0123456789abcdef.exe",
            "image:0123456789ABCDEF0123456789ABCDEF.png",
            "image:0123456789abcdef.png",
            "image:0123456789abcdef0123456789abcdef.png.png",
            "emoji:",
            "emoji:rocket",
            "emoji:🚀 🚀",
            "emoji:🚀\n",
            &format!("emoji:{}", "🚀".repeat(17)),
        ] {
            assert!(!is_valid_icon(icon), "{icon}");
        }
    }

    #[test]
    fn an_import_is_read_back_by_its_name() {
        let dir = tempfile::tempdir().unwrap();
        let name = import(dir.path(), b"<svg/>", "SVG").unwrap();
        assert!(is_valid_icon(&format!("{IMAGE_PREFIX}{name}")));
        assert!(name.ends_with(".svg"));
        assert_eq!(read(dir.path(), &name).unwrap(), b"<svg/>");
    }

    #[test]
    fn an_import_rejects_other_types_and_sizes() {
        let dir = tempfile::tempdir().unwrap();
        assert!(import(dir.path(), b"MZ", "exe").is_err());
        assert!(import(dir.path(), b"", "png").is_err());
        assert!(import(dir.path(), &vec![0; MAX_ICON_BYTES + 1], "png").is_err());
        assert!(import(dir.path(), &vec![0; MAX_ICON_BYTES], "png").is_ok());
    }

    #[test]
    fn a_read_stays_in_the_icons_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("profiles.json"), "{}").unwrap();
        assert!(read(dir.path(), "../profiles.json").is_err());
        assert!(
            read(dir.path(), NAME).is_err(),
            "a missing copy is an error"
        );
    }

    #[test]
    fn only_the_copies_no_store_names_are_removed() {
        let dir = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let profile_icon = import(dir.path(), b"a", "png").unwrap();
        let space_icon = import(dir.path(), b"b", "png").unwrap();
        let ephemeral_icon = import(dir.path(), b"c", "png").unwrap();
        let unused = import(dir.path(), b"d", "png").unwrap();
        std::fs::write(dir.path().join(ICONS_DIR).join("notes.txt"), "mine").unwrap();
        std::fs::write(
            dir.path().join("profiles.json"),
            format!(r#"{{"profiles":[{{"tab":{{"icon":"image:{profile_icon}"}}}}]}}"#),
        )
        .unwrap();
        std::fs::write(
            data.path().join("lut-spaces.json"),
            format!(r#"{{"spaces":[{{"icon":"image:{space_icon}"}}]}}"#),
        )
        .unwrap();
        std::fs::write(
            data.path().join("lut-settings.json"),
            format!(r#"{{"ephemeralSpace":{{"icon":"image:{ephemeral_icon}"}}}}"#),
        )
        .unwrap();
        remove_unused(
            dir.path(),
            &[
                naming(dir.path(), "profiles.json", Some("profiles.corrupt-")),
                naming(data.path(), "lut-spaces.json", Some("lut-spaces.corrupt-")),
                naming(data.path(), "lut-settings.json", None),
            ],
        );
        let mut expected = vec![
            profile_icon,
            space_icon,
            ephemeral_icon,
            "notes.txt".to_string(),
        ];
        expected.sort();
        assert_eq!(files(dir.path()), expected);
        assert!(!files(dir.path()).contains(&unused));
    }

    #[test]
    fn a_copy_named_with_json_escapes_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let kept = import(dir.path(), b"a", "png").unwrap();
        std::fs::write(
            dir.path().join("profiles.json"),
            format!(r#"{{"profiles":[{{"tab":{{"icon":"image\u003a{kept}"}}}}]}}"#),
        )
        .unwrap();
        remove_unused(dir.path(), &[naming(dir.path(), "profiles.json", None)]);
        assert_eq!(files(dir.path()), [kept]);
    }

    #[test]
    fn a_copy_a_parsing_backup_names_with_json_escapes_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let kept = import(dir.path(), b"a", "png").unwrap();
        std::fs::write(
            dir.path().join("profiles.corrupt-1.json"),
            format!(r#"{{"profiles":[{{"tab":{{"icon":"image\u003a{kept}"}}}}]}}"#),
        )
        .unwrap();
        remove_unused(
            dir.path(),
            &[naming(
                dir.path(),
                "profiles.json",
                Some("profiles.corrupt-"),
            )],
        );
        assert_eq!(files(dir.path()), [kept]);
    }

    #[test]
    fn copies_a_store_moved_aside_names_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let kept = import(dir.path(), b"a", "png").unwrap();
        let unused = import(dir.path(), b"b", "png").unwrap();
        std::fs::write(
            dir.path().join("lut-spaces.corrupt-1.json"),
            format!(r#"{{"spaces": [{{"icon": "image:{kept}"}}"#),
        )
        .unwrap();
        remove_unused(
            dir.path(),
            &[naming(
                dir.path(),
                "lut-spaces.json",
                Some("lut-spaces.corrupt-"),
            )],
        );
        assert_eq!(files(dir.path()), [kept]);
        assert!(!files(dir.path()).contains(&unused));
    }

    #[test]
    fn nothing_is_removed_while_a_store_cannot_be_read() {
        let dir = tempfile::tempdir().unwrap();
        let unused = import(dir.path(), b"a", "png").unwrap();
        // Folders by a store's and a backup's names: listed, but not readable as files.
        std::fs::create_dir(dir.path().join("lut-settings.json")).unwrap();
        remove_unused(dir.path(), &[naming(dir.path(), "lut-settings.json", None)]);
        assert_eq!(files(dir.path()), std::slice::from_ref(&unused));
        std::fs::create_dir(dir.path().join("profiles.corrupt-1.json")).unwrap();
        remove_unused(
            dir.path(),
            &[naming(
                dir.path(),
                "profiles.json",
                Some("profiles.corrupt-"),
            )],
        );
        assert_eq!(files(dir.path()), [unused]);
    }

    #[test]
    fn removing_without_a_folder_does_nothing() {
        let dir = tempfile::tempdir().unwrap();
        remove_unused(dir.path(), &[]);
        assert!(!dir.path().join(ICONS_DIR).exists());
    }
}
