/// release-please writes the release number to the repository's `version.txt`.
const VERSION_TXT: &str = include_str!("../../version.txt");

pub static VERSION: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| VERSION_TXT.trim().to_string());

/// Dev images name their branch build in `ACTIVSYNC_BUILD`.
pub fn display_version() -> String {
    std::env::var("ACTIVSYNC_BUILD")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| VERSION.clone())
}
