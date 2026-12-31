use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::{managed_models, model_import::pipeline_architecture, MediaResult};

const KREA_QWEN3_VL_REVISION: &str = "ebb281ec70b05090aa6165b016eac8ec08e71b17";
const KREA_QWEN_IMAGE_REVISION: &str = "75e0b4be04f60ec59a75f475837eced720f823b6";
const QWEN21_REVISION: &str = "790c92633540aa0cb11d9abf19eb46d861714758";
const IP_ADAPTER_FOLDER: &str = "models/parts/ip-adapter";

fn config_parts(architecture: &str) -> Option<(&'static str, &'static str)> {
    Some(match architecture {
        "sd-turbo" => ("model-parts-sd-turbo", "models/parts/sd-turbo"),
        "wan-2.2-ti2v" => ("model-parts-wan2.2-ti2v", "models/parts/wan2.2-ti2v"),
        "krea-2" | "krea-2-raw" | "krea-2-turbo" => ("model-parts-krea", "models/parts/krea"),
        "qwen-image-2.1" => ("model-parts-qwen-image-2.1", "models/parts/qwen-image-2.1"),
        architecture => match pipeline_architecture(architecture) {
            "stable-diffusion-1" => ("model-parts-sd15", "models/parts/sd15"),
            "stable-diffusion-xl" => ("model-parts-sdxl", "models/parts/sdxl"),
            _ => return None,
        },
    })
}

pub(super) fn missing_config_bytes(architecture: &str) -> u64 {
    config_parts(architecture)
        .filter(|(component, _)| !crate::install::installed(component))
        .and_then(|(component, _)| crate::install::manifest::canonical().component(component))
        .map_or(0, |spec| spec.disk_bytes())
}

pub(super) fn ensure_config_license_accepted(architecture: &str) -> MediaResult<()> {
    match config_parts(architecture) {
        Some((component, _)) => crate::install::ensure_license_accepted(component),
        None => Ok(()),
    }
}

pub(super) fn start_config(architecture: &str, license_accepted: bool) -> MediaResult<()> {
    if let Some((component, _)) = config_parts(architecture) {
        crate::install::start(component, license_accepted)?;
    }
    Ok(())
}

fn write_descriptor(config_root: &Path, name: &str, descriptor: &Value) -> MediaResult<PathBuf> {
    super::runtime_setup::installer::validate_directory(config_root)?;
    crate::atomic_file::write_file_atomic(
        &config_root.join(name),
        &serde_json::to_vec_pretty(descriptor)
            .map_err(|error| format!("failed to encode {name}: {error}"))?,
        crate::atomic_file::AtomicWriteOptions::default(),
    )
    .map_err(|error| format!("failed to publish {name}: {error}"))?;
    Ok(config_root.to_path_buf())
}

pub(super) fn model_config(
    package_root: &Path,
    architecture: &str,
) -> MediaResult<Option<PathBuf>> {
    let Some((component, folder)) = config_parts(architecture) else {
        return Ok(None);
    };
    let parts = managed_models::parts_root(component, folder)?;
    let config_root = package_root.join("config");
    Ok(Some(match component {
        "model-parts-krea" => write_descriptor(
            &config_root,
            "krea-runtime.json",
            &json!({
                "schemaVersion": 1,
                "runtimeRoot": parts,
                "textEncoder": {
                    "repository": "Qwen/Qwen3-VL-4B-Instruct",
                    "revision": KREA_QWEN3_VL_REVISION,
                    "relativePath": "qwen3-vl"
                },
                "vae": {
                    "repository": "Qwen/Qwen-Image",
                    "revision": KREA_QWEN_IMAGE_REVISION,
                    "relativePath": "qwen-image/vae"
                }
            }),
        )?,
        "model-parts-qwen-image-2.1" => write_descriptor(
            &config_root,
            "qwen21-runtime.json",
            &json!({
                "schemaVersion": 1,
                "runtimeRoot": parts,
                "repository": "Qwen/Qwen-Image-2.1",
                "revision": QWEN21_REVISION
            }),
        )?,
        _ => parts,
    }))
}

pub(super) fn ensure_ip_adapter(architecture: &str) -> MediaResult<PathBuf> {
    let component = match architecture {
        "stable-diffusion-1" => "model-parts-ip-adapter-sd15",
        "stable-diffusion-xl" | "pony" => "model-parts-ip-adapter-sdxl",
        _ => return Err("Unsupported image adapter family".to_string()),
    };
    managed_models::install_parts_blocking(component, IP_ADAPTER_FOLDER)
}
