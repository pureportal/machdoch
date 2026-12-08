use std::{fs, path::Path, process::Command, sync::Arc};

use crate::install::{
    self,
    manager::{DerivedHandler, DerivedJob},
    prepare,
};

pub(crate) fn python(runtime: &Path) -> std::path::PathBuf {
    runtime.join(if cfg!(windows) {
        "python.exe"
    } else {
        "bin/python3"
    })
}

pub(crate) const VULKAN_LOADER: &str = "runtime-vulkan-loader";

pub(crate) fn component_for(provider: &str) -> Option<&'static str> {
    match provider {
        "whisper" => Some("speech-whisper-base"),
        "whisper-tiny" => Some("speech-whisper-tiny"),
        "whistle" | "whistle-tiny" => Some("speech-whistle"),
        "phonon2" => Some("speech-phonon2"),
        _ => None,
    }
}

pub(crate) fn speech_root(provider: &str) -> Result<std::path::PathBuf, String> {
    let component = component_for(provider).ok_or("Choose a local speech model.")?;
    Ok(install::require(component)?.join("speech"))
}

fn prepare_python(job: &DerivedJob) -> Result<(), String> {
    let archive = job.location.join(
        job.spec
            .inputs
            .first()
            .ok_or("The Python archive input is missing")?,
    );
    let wheels = job
        .spec
        .options
        .get("wheels")
        .and_then(|value| value.as_str())
        .ok_or("The wheel folder option is missing")?;
    let staging = job.output.with_extension("extract");
    if staging.exists() {
        fs::remove_dir_all(&staging).map_err(|error| error.to_string())?;
    }
    prepare::extract_tar_gz(&archive, &staging, &job.stop)?;
    fs::rename(staging.join("python"), &job.output)
        .map_err(|error| format!("Could not place the Python runtime: {error}"))?;
    fs::remove_dir_all(&staging).map_err(|error| error.to_string())?;
    let mut command = Command::new(python(&job.output));
    command.env("PYTHONDONTWRITEBYTECODE", "1").args([
        "-I",
        "-m",
        "pip",
        "--isolated",
        "install",
        "--disable-pip-version-check",
        "--no-index",
        "--no-deps",
        "--no-compile",
    ]);
    let mut count = 0;
    for file in &job.component.files {
        if file.path.starts_with(wheels) && file.path.ends_with(".whl") {
            command.arg(job.location.join(&file.path));
            count += 1;
        }
    }
    if count == 0 {
        return Err("No Python packages are pinned for this device".to_string());
    }
    prepare::run(&mut command, &job.stop)
}

fn unpack_phonon2(job: &DerivedJob) -> Result<(), String> {
    let archive = job.location.join(
        job.spec
            .inputs
            .first()
            .ok_or("The Phonon-2 archive input is missing")?,
    );
    let runtime = job.location.join("speech/runtime");
    prepare::run(
        Command::new(python(&runtime))
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .args(["-I", "-c", "import sys; from pathlib import Path; from fermion._speech.fetch import _unpack; _unpack(Path(sys.argv[1]), Path(sys.argv[2]))"])
            .arg(archive)
            .arg(&job.output),
        &job.stop,
    )?;
    for name in ["config.json", "packed_manifest.json", "model.fermion"] {
        if !job.output.join(name).is_file() {
            return Err(format!("The unpacked Phonon-2 model is missing {name}"));
        }
    }
    Ok(())
}

pub(crate) fn handlers() -> Vec<(&'static str, DerivedHandler)> {
    let python: DerivedHandler = Arc::new(prepare_python);
    let phonon2: DerivedHandler = Arc::new(unpack_phonon2);
    vec![("speech-python", python), ("phonon2-unpack", phonon2)]
}
