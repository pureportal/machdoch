use base64::Engine;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

const ORPHAN_AGE: Duration = Duration::from_secs(24 * 3600);

struct Transfer {
    path: PathBuf,
    download: bool,
    touched: Instant,
}

#[derive(Default)]
pub(crate) struct FleetTransferState(Mutex<HashMap<String, Transfer>>);

pub(crate) fn require_transfer_path(
    app: &tauri::AppHandle,
    path: &str,
    download: bool,
) -> Result<(), String> {
    let state = app.state::<FleetTransferState>();
    let mut transfers = state
        .0
        .lock()
        .map_err(|_| "Transfer state is unavailable.")?;
    let transfer = transfers
        .values_mut()
        .find(|transfer| {
            transfer.path == PathBuf::from(path)
                && transfer.download == download
                && transfer.touched.elapsed() <= Duration::from_secs(3600)
        })
        .ok_or("File transfer expired. Select the file again.")?;
    transfer.touched = Instant::now();
    Ok(())
}

fn remove_orphans(
    root: &Path,
    transfers: &HashMap<String, Transfer>,
    minimum_age: Duration,
) -> std::io::Result<()> {
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let path = entry.path();
        let metadata = entry.metadata()?;
        let abandoned = metadata.is_file()
            && metadata
                .modified()?
                .elapsed()
                .is_ok_and(|age| age >= minimum_age)
            && !transfers.values().any(|transfer| transfer.path == path);
        if abandoned {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

pub(super) fn execute(app: &tauri::AppHandle, command: &str, args: &Value) -> Result<Value, Value> {
    execute_inner(app, command, args).map_err(|error| json!(error))
}

fn execute_inner(app: &tauri::AppHandle, command: &str, args: &Value) -> Result<Value, String> {
    let id = args
        .get("id")
        .and_then(Value::as_str)
        .ok_or("Expected transfer ID.")?;
    if id.len() != 36
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
    {
        return Err("Invalid transfer ID.".into());
    }
    let state = app.state::<FleetTransferState>();
    let mut transfers = state
        .0
        .lock()
        .map_err(|_| "Transfer state is unavailable.")?;
    let expired: Vec<String> = transfers
        .iter()
        .filter(|(_, item)| item.touched.elapsed() > Duration::from_secs(3600))
        .map(|(id, _)| id.clone())
        .collect();
    for id in expired {
        if let Some(item) = transfers.remove(&id) {
            if item.path.exists() {
                if let Err(error) = fs::remove_file(&item.path) {
                    eprintln!("Could not remove an expired transfer: {error}");
                }
            }
        }
    }
    if command == "media_create_transfer" {
        if transfers.len() >= 1024 {
            return Err("Too many file transfers. Finish an import or download first.".into());
        }
        if transfers.contains_key(id) {
            return Err("Transfer ID is already in use.".into());
        }
        let name = args
            .get("name")
            .and_then(Value::as_str)
            .ok_or("Expected filename.")?;
        if name.is_empty()
            || name.len() > 200
            || name.contains(['/', '\\', ':'])
            || name.starts_with('.')
            || name.chars().any(char::is_control)
        {
            return Err("Invalid filename.".into());
        }
        let root = super::MediaRuntimePaths::resolve(app)?
            .database
            .parent()
            .ok_or("Media directory is unavailable.")?
            .join("fleet-transfers");
        fs::create_dir_all(&root).map_err(|error| error.to_string())?;
        if let Err(error) = remove_orphans(&root, &transfers, ORPHAN_AGE) {
            eprintln!("Could not remove abandoned transfers: {error}");
        }
        let path = root.join(format!("{id}-{name}"));
        match args.get("direction").and_then(Value::as_str) {
            Some("upload") => {
                OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&path)
                    .map_err(|error| error.to_string())?;
            }
            Some("download") if !path.exists() => {}
            Some("download") => return Err("Transfer destination already exists.".into()),
            _ => return Err("Choose upload or download for the transfer.".into()),
        }
        transfers.insert(
            id.to_string(),
            Transfer {
                path: path.clone(),
                download: args["direction"] == "download",
                touched: Instant::now(),
            },
        );
        return Ok(json!({ "path": path.to_string_lossy() }));
    }
    let transfer = transfers
        .get_mut(id)
        .ok_or("File transfer expired. Select the file again.")?;
    transfer.touched = Instant::now();
    if command == "media_remove_transfer" {
        if transfer.path.exists() {
            fs::remove_file(&transfer.path).map_err(|error| error.to_string())?;
        }
        transfers.remove(id);
        return Ok(Value::Null);
    }
    let offset = args
        .get("offset")
        .and_then(Value::as_u64)
        .ok_or("Expected transfer offset.")?;
    if offset > 32 * 1024 * 1024 * 1024 {
        return Err("File transfer exceeds 32 GB.".into());
    }
    if command == "media_write_transfer" {
        let data = args
            .get("data")
            .and_then(Value::as_str)
            .ok_or("Expected file data.")?;
        if data.len() > 524_288 {
            return Err("File chunk is too large.".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|error| error.to_string())?;
        if offset + bytes.len() as u64 > 32 * 1024 * 1024 * 1024 {
            return Err("File transfer exceeds 32 GB.".into());
        }
        let mut file = OpenOptions::new()
            .write(true)
            .open(&transfer.path)
            .map_err(|error| error.to_string())?;
        if file.metadata().map_err(|error| error.to_string())?.len() != offset {
            return Err("File transfer offset changed. Select the file again.".into());
        }
        file.seek(SeekFrom::Start(offset))
            .and_then(|_| file.write_all(&bytes))
            .map_err(|error| error.to_string())?;
        Ok(json!({ "offset": offset + bytes.len() as u64 }))
    } else if command == "media_read_transfer" {
        let mut file = fs::File::open(&transfer.path).map_err(|error| error.to_string())?;
        let total = file.metadata().map_err(|error| error.to_string())?.len();
        if offset > total {
            return Err("Invalid file transfer offset.".into());
        }
        file.seek(SeekFrom::Start(offset))
            .map_err(|error| error.to_string())?;
        let mut bytes = vec![0; (total - offset).min(393_216) as usize];
        file.read_exact(&mut bytes)
            .map_err(|error| error.to_string())?;
        Ok(
            json!({ "data": base64::engine::general_purpose::STANDARD.encode(bytes), "total": total }),
        )
    } else {
        Err("Unknown file transfer operation.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abandoned_files_are_removed_without_touching_active_transfers() {
        let root =
            std::env::temp_dir().join(format!("machdoch-fleet-transfers-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let active = root.join("active.png");
        let abandoned = root.join("abandoned.png");
        fs::write(&active, b"active").unwrap();
        fs::write(&abandoned, b"abandoned").unwrap();
        let transfers = HashMap::from([(
            "active".to_string(),
            Transfer {
                path: active.clone(),
                download: false,
                touched: Instant::now(),
            },
        )]);
        remove_orphans(&root, &transfers, ORPHAN_AGE).unwrap();
        assert!(abandoned.exists());
        remove_orphans(&root, &transfers, Duration::ZERO).unwrap();
        assert!(active.exists());
        assert!(!abandoned.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
