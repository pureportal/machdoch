use std::{
    fs,
    io::Read,
    path::{Component, Path},
    process::{Command, Stdio},
    sync::Arc,
    time::Duration,
};

use tokio_util::sync::CancellationToken;

use super::manager::{DerivedHandler, DerivedJob};

pub(crate) fn extract_tar_gz(
    archive: &Path,
    destination: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let file =
        fs::File::open(archive).map_err(|error| format!("{}: {error}", archive.display()))?;
    let mut entries = tar::Archive::new(flate2::read::GzDecoder::new(file));
    fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    for entry in entries.entries().map_err(|error| error.to_string())? {
        if stop.is_cancelled() {
            return Err("Preparation was stopped".to_string());
        }
        let mut entry = entry.map_err(|error| error.to_string())?;
        let path = entry
            .path()
            .map_err(|error| error.to_string())?
            .into_owned();
        if path.components().any(|part| {
            matches!(
                part,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        }) {
            return Err(format!(
                "The archive contains an unsafe path: {}",
                path.display()
            ));
        }
        entry
            .unpack_in(destination)
            .map_err(|error| format!("Could not extract {}: {error}", path.display()))?;
    }
    Ok(())
}

fn extract_tar_xz_files(
    archive: &Path,
    destination: &Path,
    files: &serde_json::Map<String, serde_json::Value>,
    stop: &CancellationToken,
) -> Result<(), String> {
    let unpacked = destination.with_extension("tar");
    let mut input = std::io::BufReader::new(
        fs::File::open(archive).map_err(|error| format!("{}: {error}", archive.display()))?,
    );
    let mut output = std::io::BufWriter::new(
        fs::File::create(&unpacked).map_err(|error| format!("{}: {error}", unpacked.display()))?,
    );
    lzma_rs::xz_decompress(&mut input, &mut output)
        .map_err(|error| format!("Could not decompress {}: {error}", archive.display()))?;
    drop(output);
    let result = (|| {
        fs::create_dir_all(destination).map_err(|error| error.to_string())?;
        let file = fs::File::open(&unpacked).map_err(|error| error.to_string())?;
        let mut remaining = files.len();
        for entry in tar::Archive::new(file)
            .entries()
            .map_err(|error| error.to_string())?
        {
            if stop.is_cancelled() {
                return Err("Preparation was stopped".to_string());
            }
            let mut entry = entry.map_err(|error| error.to_string())?;
            let path = entry
                .path()
                .map_err(|error| error.to_string())?
                .to_string_lossy()
                .into_owned();
            let Some(target) = files.get(&path).and_then(|value| value.as_str()) else {
                continue;
            };
            if Path::new(target).components().count() != 1 {
                return Err(format!("The archive target {target} is not a file name"));
            }
            entry
                .unpack(destination.join(target))
                .map_err(|error| format!("Could not extract {path}: {error}"))?;
            remaining -= 1;
        }
        match remaining {
            0 => Ok(()),
            _ => Err(format!("{} is missing expected files", archive.display())),
        }
    })();
    let _ = fs::remove_file(&unpacked);
    result
}

pub(crate) fn run(command: &mut Command, stop: &CancellationToken) -> Result<(), String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let program = command.get_program().to_string_lossy().into_owned();
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start {program}: {error}"))?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or("The preparation step did not open its error output")?;
    let reader = std::thread::spawn(move || {
        let mut output = Vec::new();
        let _ = stderr.read_to_end(&mut output);
        output
    });
    let status = loop {
        if stop.is_cancelled() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Preparation was stopped".to_string());
        }
        match child.try_wait().map_err(|error| error.to_string())? {
            Some(status) => break status,
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    };
    let output = reader.join().unwrap_or_default();
    if status.success() {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&output);
    let tail: String = text
        .chars()
        .rev()
        .take(2000)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    Err(format!("{program} failed ({status}): {}", tail.trim()))
}

pub(crate) fn handlers() -> Vec<(&'static str, DerivedHandler)> {
    let extract: DerivedHandler = Arc::new(|job: &DerivedJob| {
        let archive = job
            .spec
            .inputs
            .first()
            .ok_or("The archive input is missing")?;
        extract_tar_gz(&job.location.join(archive), &job.output, &job.stop)
    });
    let extract_files: DerivedHandler = Arc::new(|job: &DerivedJob| {
        let archive = job
            .spec
            .inputs
            .first()
            .ok_or("The archive input is missing")?;
        let files = job
            .spec
            .options
            .get("files")
            .and_then(|value| value.as_object())
            .ok_or("The files option is missing")?;
        extract_tar_xz_files(&job.location.join(archive), &job.output, files, &job.stop)
    });
    let content: DerivedHandler = Arc::new(|job: &DerivedJob| {
        let text = job
            .spec
            .options
            .get("content")
            .and_then(|value| value.as_str())
            .ok_or("The content option is missing")?;
        if let Some(parent) = job.output.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::write(&job.output, text).map_err(|error| error.to_string())
    });
    vec![
        ("content", content),
        ("extract-tar-gz", extract),
        ("extract-tar-xz", extract_files),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_selected_files_from_a_tar_xz_archive() {
        let root = std::env::temp_dir().join(format!("machdoch-xz-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let mut builder = tar::Builder::new(Vec::new());
        for (name, body) in [
            ("build/bin/ffmpeg", b"tool".as_slice()),
            ("build/doc/readme", b"docs"),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o755);
            header.set_cksum();
            builder.append_data(&mut header, name, body).unwrap();
        }
        let tarball = builder.into_inner().unwrap();
        let mut compressed = Vec::new();
        lzma_rs::xz_compress(&mut tarball.as_slice(), &mut compressed).unwrap();
        let archive = root.join("tools.tar.xz");
        fs::write(&archive, compressed).unwrap();
        let files: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(r#"{"build/bin/ffmpeg": "ffmpeg"}"#).unwrap();
        let destination = root.join("tools");
        extract_tar_xz_files(&archive, &destination, &files, &CancellationToken::new()).unwrap();
        assert_eq!(fs::read(destination.join("ffmpeg")).unwrap(), b"tool");
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 1);
        assert!(!destination.with_extension("tar").exists());
        let missing: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(r#"{"build/bin/ffprobe": "ffprobe"}"#).unwrap();
        assert!(extract_tar_xz_files(
            &archive,
            &root.join("other"),
            &missing,
            &CancellationToken::new()
        )
        .is_err());
        let _ = fs::remove_dir_all(root);
    }
}
