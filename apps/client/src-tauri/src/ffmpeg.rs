use std::path::PathBuf;

pub(crate) const COMPONENT: &str = "runtime-ffmpeg";

pub(crate) fn tool(name: &str) -> Result<PathBuf, String> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    Ok(crate::install::require(COMPONENT)?
        .join("runtimes/ffmpeg")
        .join(crate::install::manifest::current_platform())
        .join(file))
}

#[cfg(test)]
pub(crate) fn use_installed_ffmpeg() {
    static READY: std::sync::Once = std::sync::Once::new();
    READY.call_once(|| crate::install::use_installed_components(&[COMPONENT]));
}
