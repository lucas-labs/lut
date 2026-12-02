fn main() {
    configure_sidecar();
    skip_conpty_outside_release();
    // tauri-build embeds the window and executable icons from icons/ but only reruns when the config
    // changes, so a replaced icon would keep the old one in the binary until a clean build.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}

/// The bundled ConPTY (ADR-010) is copied next to the executable by tauri-build on every run of this script. In
/// development lut dev keeps `OpenConsole.exe` running and `conpty.dll` loaded, so copying them again fails ("file in
/// use") and breaks `cargo check`, clippy and tests while lut dev is open. Outside release builds they are left out;
/// `scripts/dev-conpty.mjs` puts them next to the dev executable instead. The installer takes them from the config.
fn skip_conpty_outside_release() {
    let windows = std::env::var("TARGET").is_ok_and(|target| target.contains("windows"));
    if !windows || std::env::var("PROFILE").as_deref() == Ok("release") {
        return;
    }
    let mut config = std::env::var("TAURI_CONFIG")
        .map(|value| serde_json::from_str(&value).expect("parse TAURI_CONFIG"))
        .unwrap_or_else(|_| serde_json::json!({}));
    // A null removes the key: TAURI_CONFIG is merged into the config files as a JSON merge patch. A list of resources
    // passed there replaces the config's map instead, so it is left as given.
    let resources = &mut config["bundle"]["resources"];
    if !(resources.is_null() || resources.is_object()) {
        return;
    }
    for file in ["vendor/conpty/conpty.dll", "vendor/conpty/OpenConsole.exe"] {
        resources[file] = serde_json::Value::Null;
    }
    std::env::set_var(
        "TAURI_CONFIG",
        serde_json::to_string(&config).expect("serialize TAURI_CONFIG"),
    );
}

fn configure_sidecar() {
    let Ok(target) = std::env::var("TARGET") else {
        return;
    };
    let extension = if target.contains("windows") {
        ".exe"
    } else {
        ""
    };
    let path = std::path::PathBuf::from("binaries").join(format!("lut-cli-{target}{extension}"));
    let valid =
        std::fs::metadata(&path).is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0);
    if valid {
        return;
    }
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        panic!(
            "release sidecar {} is missing or empty; run pnpm build:cli before packaging",
            path.display()
        );
    }

    let mut config = std::env::var("TAURI_CONFIG")
        .map(|value| serde_json::from_str(&value).expect("parse TAURI_CONFIG"))
        .unwrap_or_else(|_| serde_json::json!({}));
    config["bundle"]["externalBin"] = serde_json::json!([]);
    std::env::set_var(
        "TAURI_CONFIG",
        serde_json::to_string(&config).expect("serialize TAURI_CONFIG"),
    );
}
