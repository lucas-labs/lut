//! Host paths and tool runtimes (ADR-009).
//!
//! Every path the frontend and the backend exchange is a **host path**: the path as the host OS sees it, in one
//! canonical spelling (`C:/dev/x`, `//wsl.localhost/Ubuntu/home/u/x`, `/home/u/x` on macOS and Linux). A host path
//! says which folder it is, so it is the identity used by caches, watchers and authorized roots.
//!
//! Where tools run (git, a formatter, a language server) is a separate question, answered by a [`ToolRuntime`]: a WSL
//! shell in `/mnt/c/dev/x` sits in `C:/dev/x`, yet its git lives inside the distro.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// The canonical prefix of a path inside a WSL distro. `\\wsl$\` names the same share; it is rewritten to this one.
pub const WSL_PREFIX: &str = "//wsl.localhost";

/// Where tools run: on the host, or inside a WSL distro.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ToolRuntime {
    #[default]
    Host,
    Wsl {
        distro: String,
    },
}

impl ToolRuntime {
    pub fn from_option(runtime: Option<Self>) -> Self {
        runtime.unwrap_or_default()
    }

    pub fn is_wsl(&self) -> bool {
        matches!(self, Self::Wsl { .. })
    }

    /// A stable key for per-runtime caches.
    pub fn cache_key(&self) -> String {
        match self {
            Self::Host => "host".into(),
            Self::Wsl { distro } => format!("wsl:{distro}"),
        }
    }
}

/// True for WSL distro names safe to splice into a UNC path. Real WSL distros are alphanumeric with `.`, `_`, `-`
/// separators (e.g. `Ubuntu-22.04`). Rejects anything that could traverse out of the `\\wsl.localhost\<distro>\`
/// prefix (`..`, `\`, `/`, `:`, `?`, `*`, control bytes) or empty names.
pub fn is_safe_distro_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 255 {
        return false;
    }
    if name.starts_with('.') {
        return false;
    }
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' '))
        && !name.contains("..")
}

/// The one spelling of a host path. Windows: `/` separators, no verbatim prefix, `\\wsl$\` and `\\wsl.localhost\` as
/// [`WSL_PREFIX`], an upper-case drive letter, no trailing `/` except at a drive root. Elsewhere the path is kept.
pub fn normalize_host_path(path: &str) -> String {
    if cfg!(windows) {
        normalize_windows(path)
    } else {
        path.to_string()
    }
}

// Pure so it is tested on every host.
fn normalize_windows(path: &str) -> String {
    let mut s = path.replace('\\', "/");
    if let Some(rest) = s.strip_prefix("//?/UNC/") {
        s = format!("//{rest}");
    } else if let Some(rest) = s.strip_prefix("//?/") {
        s = rest.to_string();
    }
    if let Some(rest) = s.strip_prefix("//") {
        let (host, tail) = rest.split_once('/').unwrap_or((rest, ""));
        if host.eq_ignore_ascii_case("wsl$") || host.eq_ignore_ascii_case("wsl.localhost") {
            s = if tail.is_empty() {
                WSL_PREFIX.to_string()
            } else {
                format!("{WSL_PREFIX}/{tail}")
            };
        }
        let trimmed = s.trim_end_matches('/');
        return trimmed.to_string();
    }
    let bytes = s.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let drive = (bytes[0] as char).to_ascii_uppercase();
        let rest = s[2..].trim_end_matches('/');
        return format!("{drive}:/{}", rest.trim_start_matches('/'));
    }
    if s.len() > 1 {
        s.trim_end_matches('/').to_string()
    } else {
        s
    }
}

/// The distro and the path inside it, for a host path in a WSL share.
pub fn wsl_location(path: &str) -> Option<(String, String)> {
    let normalized = normalize_windows(path);
    let rest = normalized.strip_prefix(WSL_PREFIX)?.strip_prefix('/')?;
    let (distro, tail) = rest.split_once('/').unwrap_or((rest, ""));
    if !is_safe_distro_name(distro) {
        return None;
    }
    Some((distro.to_string(), format!("/{tail}")))
}

/// A drive letter for a `/mnt/<letter>` drvfs path inside WSL, with the rest of the path.
fn drvfs_drive(path: &str) -> Option<(char, &str)> {
    let rest = path.strip_prefix("/mnt/")?;
    let (drive, tail) = rest.split_once('/').unwrap_or((rest, ""));
    let mut chars = drive.chars();
    let letter = chars.next()?;
    if chars.next().is_some() || !letter.is_ascii_alphabetic() {
        return None;
    }
    Some((letter, tail))
}

/// A path a shell inside `distro` reports, as a host path: `/mnt/c/x` is `C:/x`, anything else is in the distro's share.
pub fn linux_to_host(distro: &str, path: &str) -> Result<String, String> {
    if !is_safe_distro_name(distro) {
        return Err(format!("unsafe WSL distro name: {distro}"));
    }
    if let Some((letter, tail)) = drvfs_drive(path) {
        return Ok(normalize_windows(&format!("{letter}:/{tail}")));
    }
    let tail = path.trim_start_matches('/');
    Ok(normalize_windows(&format!("{WSL_PREFIX}/{distro}/{tail}")))
}

/// A host path as `distro` sees it: `C:/x` is `/mnt/c/x`, its own share is `/…`. A folder of another distro, or of
/// a network share, is not reachable from inside it.
pub fn host_to_linux(distro: &str, path: &str) -> Result<String, String> {
    let normalized = normalize_windows(path);
    if let Some((owner, inner)) = wsl_location(&normalized) {
        if owner.eq_ignore_ascii_case(distro) {
            return Ok(inner);
        }
        return Err(format!(
            "{normalized} is in the WSL distro {owner}, not {distro}"
        ));
    }
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        let rest = normalized[2..].trim_start_matches('/');
        return Ok(if rest.is_empty() {
            format!("/mnt/{drive}")
        } else {
            format!("/mnt/{drive}/{rest}")
        });
    }
    Err(format!(
        "{normalized} is not reachable from the WSL distro {distro}"
    ))
}

/// The path to hand the OS for I/O on a host path. On Windows a WSL share falls back to `\\wsl$\` when the system has
/// no `\\wsl.localhost\`.
pub fn host_path(path: &str) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some((distro, inner)) = wsl_location(path) {
            return wsl_share_path(&distro, &inner);
        }
        PathBuf::from(path.replace('/', "\\"))
    }
    #[cfg(not(windows))]
    {
        PathBuf::from(path)
    }
}

#[cfg(windows)]
fn wsl_share_path(distro: &str, inner: &str) -> PathBuf {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};

    // Whether `\\wsl.localhost\<distro>\` answers, per distro: older systems only have `\\wsl$\`.
    static LOCALHOST: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    let cache = LOCALHOST.get_or_init(|| Mutex::new(HashMap::new()));
    let tail = inner.trim_start_matches('/').replace('/', "\\");
    let localhost = {
        let mut known = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(found) = known.get(distro) {
            *found
        } else {
            let found = PathBuf::from(format!(r"\\wsl.localhost\{distro}\")).exists();
            // Only a positive answer is kept: a distro that is not running yet may answer later.
            if found {
                known.insert(distro.to_string(), true);
            }
            found
        }
    };
    let host = if localhost { "wsl.localhost" } else { "wsl$" };
    PathBuf::from(format!(r"\\{host}\{distro}\{tail}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_separators_drive_and_trailing_slash() {
        assert_eq!(normalize_windows(r"c:\Users\x\"), "C:/Users/x");
        assert_eq!(normalize_windows("C:/"), "C:/");
        assert_eq!(normalize_windows("c:"), "C:/");
        assert_eq!(normalize_windows(r"\\?\C:\Users"), "C:/Users");
    }

    #[test]
    fn rewrites_both_wsl_prefixes_to_one() {
        assert_eq!(
            normalize_windows(r"\\wsl$\Ubuntu\home\u"),
            "//wsl.localhost/Ubuntu/home/u"
        );
        assert_eq!(
            normalize_windows("//WSL.LocalHost/Ubuntu/home/u/"),
            "//wsl.localhost/Ubuntu/home/u"
        );
        assert_eq!(
            normalize_windows(r"\\?\UNC\wsl$\Ubuntu\x"),
            "//wsl.localhost/Ubuntu/x"
        );
        assert_eq!(normalize_windows(r"\\server\share\x"), "//server/share/x");
    }

    #[test]
    fn finds_the_distro_of_a_wsl_path() {
        assert_eq!(
            wsl_location("//wsl.localhost/Ubuntu/home/u"),
            Some(("Ubuntu".into(), "/home/u".into()))
        );
        assert_eq!(
            wsl_location(r"\\wsl$\Ubuntu"),
            Some(("Ubuntu".into(), "/".into()))
        );
        assert_eq!(wsl_location("C:/x"), None);
        assert_eq!(wsl_location("//wsl.localhost/../Windows"), None);
    }

    #[test]
    fn maps_linux_paths_to_host_paths() {
        assert_eq!(linux_to_host("Ubuntu", "/mnt/c/dev/x").unwrap(), "C:/dev/x");
        assert_eq!(linux_to_host("Ubuntu", "/mnt/c").unwrap(), "C:/");
        assert_eq!(
            linux_to_host("Ubuntu", "/mnt/cc/x").unwrap(),
            "//wsl.localhost/Ubuntu/mnt/cc/x"
        );
        assert_eq!(
            linux_to_host("Ubuntu", "/a/b").unwrap(),
            "//wsl.localhost/Ubuntu/a/b"
        );
        assert_eq!(
            linux_to_host("Ubuntu", "/").unwrap(),
            "//wsl.localhost/Ubuntu"
        );
        assert!(linux_to_host("../x", "/a").is_err());
    }

    #[test]
    fn maps_host_paths_into_a_distro() {
        assert_eq!(host_to_linux("Ubuntu", "C:/dev/x").unwrap(), "/mnt/c/dev/x");
        assert_eq!(host_to_linux("Ubuntu", "C:/").unwrap(), "/mnt/c");
        assert_eq!(
            host_to_linux("Ubuntu", r"\\wsl$\Ubuntu\home\u").unwrap(),
            "/home/u"
        );
        assert_eq!(
            host_to_linux("ubuntu", "//wsl.localhost/Ubuntu").unwrap(),
            "/"
        );
        assert!(host_to_linux("Ubuntu", "//wsl.localhost/Debian/home").is_err());
        assert!(host_to_linux("Ubuntu", "//server/share").is_err());
    }

    #[test]
    fn runtime_keys_name_the_distro() {
        assert_eq!(ToolRuntime::Host.cache_key(), "host");
        assert_eq!(
            ToolRuntime::Wsl {
                distro: "Ubuntu".into()
            }
            .cache_key(),
            "wsl:Ubuntu"
        );
    }
}
