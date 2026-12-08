use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use reqwest::{header, StatusCode};
use sha2::{Digest, Sha256};
use tokio_util::sync::CancellationToken;

use super::manifest::{EntryMethod, FileSpec};
use crate::atomic_file::rename_file_atomic;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TransferError {
    Retryable(String),
    Corrupt(String),
    Fatal(String),
    Stopped,
}

impl TransferError {
    fn io(context: &str, error: io::Error) -> Self {
        if error.raw_os_error() == Some(112) || error.kind() == io::ErrorKind::StorageFull {
            return Self::Fatal(format!("{context}: the disk is full"));
        }
        Self::Fatal(format!("{context}: {error}"))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Phase {
    Downloading(u64),
    Verifying,
}

pub(crate) type ProgressSink = dyn Fn(Phase) + Send + Sync;

pub(crate) fn part_path(destination: &Path) -> PathBuf {
    let mut name = destination.file_name().unwrap_or_default().to_os_string();
    name.push(".part");
    destination.with_file_name(name)
}

fn staging_path(destination: &Path) -> PathBuf {
    let mut name = destination.file_name().unwrap_or_default().to_os_string();
    name.push(".verify");
    destination.with_file_name(name)
}

pub(crate) fn hash_file(
    path: &Path,
    stop: Option<&CancellationToken>,
) -> io::Result<(u64, String)> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 1 << 20];
    let mut total = 0u64;
    loop {
        if stop.is_some_and(CancellationToken::is_cancelled) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                "verification stopped",
            ));
        }
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
        total += count as u64;
    }
    Ok((total, format!("{:x}", hasher.finalize())))
}

fn classify_status(status: StatusCode, url: &str) -> TransferError {
    let message = format!("{url} returned HTTP {}", status.as_u16());
    if status.is_server_error()
        || status == StatusCode::TOO_MANY_REQUESTS
        || status == StatusCode::REQUEST_TIMEOUT
    {
        TransferError::Retryable(message)
    } else {
        TransferError::Fatal(message)
    }
}

fn content_range_start(response: &reqwest::Response) -> Option<u64> {
    let value = response
        .headers()
        .get(header::CONTENT_RANGE)?
        .to_str()
        .ok()?;
    let range = value.strip_prefix("bytes ")?;
    range.split('-').next()?.parse().ok()
}

pub(crate) async fn transfer_with_retries(
    client: &reqwest::Client,
    file: &FileSpec,
    destination: &Path,
    stop: &CancellationToken,
    delays: &[std::time::Duration],
    progress: &ProgressSink,
    on_retry: &(dyn Fn(&str) + Send + Sync),
) -> Result<(), TransferError> {
    let mut attempt = 0;
    loop {
        match transfer(client, file, destination, stop, progress).await {
            Err(TransferError::Retryable(reason)) if attempt < delays.len() => {
                let delay = delays[attempt];
                attempt += 1;
                eprintln!("Retrying {} in {delay:?}: {reason}", file.path);
                on_retry(&reason);
                tokio::select! {
                    _ = stop.cancelled() => return Err(TransferError::Stopped),
                    _ = tokio::time::sleep(delay) => {}
                }
            }
            outcome => return outcome,
        }
    }
}

pub(crate) async fn transfer(
    client: &reqwest::Client,
    file: &FileSpec,
    destination: &Path,
    stop: &CancellationToken,
    progress: &ProgressSink,
) -> Result<(), TransferError> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| TransferError::io("Could not create the folder", error))?;
    }
    let part = part_path(destination);
    let expected = file.transfer_size();
    let mut received = fs::metadata(&part)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    if received > expected {
        fs::remove_file(&part)
            .map_err(|error| TransferError::io("Could not reset the partial file", error))?;
        received = 0;
    }
    progress(Phase::Downloading(received));
    let streamed_digest = if received < expected {
        download_range(client, file, &part, received, expected, stop, progress).await?
    } else {
        None
    };
    progress(Phase::Verifying);
    let verified = if file.entry.is_some() {
        let staging = staging_path(destination);
        let digest = tokio::task::block_in_place(|| inflate(file, &part, &staging, stop))?;
        (staging, digest)
    } else {
        let digest = match streamed_digest {
            Some(digest) => digest,
            None => {
                let (size, digest) = tokio::task::block_in_place(|| hash_file(&part, Some(stop)))
                    .map_err(|error| match error.kind() {
                    io::ErrorKind::Interrupted => TransferError::Stopped,
                    _ => TransferError::io("Could not verify the download", error),
                })?;
                if size != file.size {
                    let _ = fs::remove_file(&part);
                    return Err(TransferError::Corrupt(format!(
                        "received {size} bytes instead of {}",
                        file.size
                    )));
                }
                digest
            }
        };
        (part.clone(), digest)
    };
    let (path, digest) = verified;
    if digest != file.sha256 {
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(&part);
        return Err(TransferError::Corrupt(
            "the SHA-256 checksum did not match".to_string(),
        ));
    }
    #[cfg(unix)]
    if file.executable {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755))
            .map_err(|error| TransferError::io("Could not mark the file executable", error))?;
    }
    rename_file_atomic(&path, destination)
        .map_err(|error| TransferError::io("Could not move the verified file into place", error))?;
    if path != part {
        let _ = fs::remove_file(&part);
    }
    Ok(())
}

async fn download_range(
    client: &reqwest::Client,
    file: &FileSpec,
    part: &Path,
    mut received: u64,
    expected: u64,
    stop: &CancellationToken,
    progress: &ProgressSink,
) -> Result<Option<String>, TransferError> {
    let base = file.entry.as_ref().map_or(0, |entry| entry.offset);
    let mut request = client.get(&file.url);
    if file.entry.is_some() || received > 0 {
        let end = if file.entry.is_some() {
            (base + expected - 1).to_string()
        } else {
            String::new()
        };
        request = request.header(header::RANGE, format!("bytes={}-{end}", base + received));
    }
    let response = tokio::select! {
        biased;
        _ = stop.cancelled() => return Err(TransferError::Stopped),
        response = request.send() => response.map_err(|error| TransferError::Retryable(format!("Could not reach {}: {error}", file.url)))?,
    };
    let status = response.status();
    if !status.is_success() {
        return Err(classify_status(status, &file.url));
    }
    let mut skip = 0u64;
    if status == StatusCode::PARTIAL_CONTENT {
        if content_range_start(&response) != Some(base + received) {
            return Err(TransferError::Retryable(format!(
                "{} returned an unexpected byte range",
                file.url
            )));
        }
    } else {
        received = 0;
        skip = base;
    }
    let mut hasher = file.entry.is_none().then(Sha256::new);
    if received > 0 {
        if let Some(hasher) = hasher.as_mut() {
            tokio::task::block_in_place(|| hash_prefix(part, received, hasher, stop))?;
        }
    }
    let mut output = OpenOptions::new()
        .create(true)
        .write(true)
        .append(received > 0)
        .truncate(received == 0)
        .open(part)
        .map_err(|error| TransferError::io("Could not open the partial file", error))?;
    let mut response = response;
    loop {
        let chunk = tokio::select! {
            biased;
            _ = stop.cancelled() => {
                output.sync_all().map_err(|error| TransferError::io("Could not save the partial file", error))?;
                return Err(TransferError::Stopped);
            }
            chunk = response.chunk() => chunk.map_err(|error| TransferError::Retryable(format!("The download from {} was interrupted: {error}", file.url)))?,
        };
        let Some(mut chunk) = chunk else {
            break;
        };
        if skip > 0 {
            let skipped = skip.min(chunk.len() as u64);
            skip -= skipped;
            chunk = chunk.slice(skipped as usize..);
        }
        let room = expected - received;
        let take = room.min(chunk.len() as u64) as usize;
        output
            .write_all(&chunk[..take])
            .map_err(|error| TransferError::io("Could not write the download", error))?;
        if let Some(hasher) = hasher.as_mut() {
            hasher.update(&chunk[..take]);
        }
        received += take as u64;
        progress(Phase::Downloading(received));
        if received == expected {
            break;
        }
    }
    output
        .sync_all()
        .map_err(|error| TransferError::io("Could not save the download", error))?;
    if received < expected {
        return Err(TransferError::Retryable(format!(
            "{} ended after {received} of {expected} bytes",
            file.url
        )));
    }
    Ok(hasher.map(|hasher| format!("{:x}", hasher.finalize())))
}

fn hash_prefix(
    part: &Path,
    length: u64,
    hasher: &mut Sha256,
    stop: &CancellationToken,
) -> Result<(), TransferError> {
    let file = File::open(part)
        .map_err(|error| TransferError::io("Could not read the partial file", error))?;
    let mut reader = file.take(length);
    let mut buffer = vec![0; 1 << 20];
    let mut total = 0u64;
    loop {
        if stop.is_cancelled() {
            return Err(TransferError::Stopped);
        }
        let count = reader
            .read(&mut buffer)
            .map_err(|error| TransferError::io("Could not read the partial file", error))?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
        total += count as u64;
    }
    if total == length {
        Ok(())
    } else {
        Err(TransferError::Retryable(
            "the partial file changed while resuming".to_string(),
        ))
    }
}

fn inflate(
    file: &FileSpec,
    part: &Path,
    staging: &Path,
    stop: &CancellationToken,
) -> Result<String, TransferError> {
    let entry = file.entry.as_ref().expect("archive entry");
    let source = File::open(part)
        .map_err(|error| TransferError::io("Could not open the archive entry", error))?;
    let mut reader: Box<dyn Read> = match entry.method {
        EntryMethod::Store => Box::new(source),
        EntryMethod::Deflate => Box::new(flate2::read::DeflateDecoder::new(source)),
    };
    let mut output = File::create(staging)
        .map_err(|error| TransferError::io("Could not create the extracted file", error))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 1 << 20];
    let mut total = 0u64;
    loop {
        if stop.is_cancelled() {
            drop(output);
            let _ = fs::remove_file(staging);
            return Err(TransferError::Stopped);
        }
        let count = match reader.read(&mut buffer) {
            Ok(count) => count,
            Err(error) => {
                drop(output);
                let _ = fs::remove_file(staging);
                let _ = fs::remove_file(part);
                return Err(TransferError::Corrupt(format!(
                    "the archive entry is damaged: {error}"
                )));
            }
        };
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > file.size {
            drop(output);
            let _ = fs::remove_file(staging);
            let _ = fs::remove_file(part);
            return Err(TransferError::Corrupt(
                "the extracted file is larger than pinned".to_string(),
            ));
        }
        hasher.update(&buffer[..count]);
        output
            .write_all(&buffer[..count])
            .map_err(|error| TransferError::io("Could not write the extracted file", error))?;
    }
    output
        .sync_all()
        .map_err(|error| TransferError::io("Could not save the extracted file", error))?;
    if total != file.size {
        let _ = fs::remove_file(staging);
        let _ = fs::remove_file(part);
        return Err(TransferError::Corrupt(format!(
            "extracted {total} bytes instead of {}",
            file.size
        )));
    }
    Ok(format!("{:x}", hasher.finalize()))
}
