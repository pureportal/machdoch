use super::*;

fn test_directory() -> PathBuf {
    let mut nonce = [0_u8; 16];
    getrandom::fill(&mut nonce).unwrap();
    let root =
        std::env::temp_dir().join(format!("machdoch-codex-images-{:x}", Sha256::digest(nonce)));
    fs::create_dir_all(&root).unwrap();
    root.canonicalize().unwrap()
}

fn save_image(path: &Path, width: u32) {
    image::RgbaImage::new(width, 24).save(path).unwrap();
}

fn saved_width(bytes: &[u8]) -> u32 {
    provider_images::validate_image(bytes, "png", 0)
        .unwrap()
        .width
}

#[test]
fn collects_saved_images_without_a_reported_path() {
    let session = test_directory();
    save_image(&session.join("exec-1.png"), 32);
    let images = collect_images(&session, 1).unwrap();
    assert_eq!(images.len(), 1);
    assert_eq!(saved_width(&images[0]), 32);
    fs::remove_dir_all(session).unwrap();
}

#[test]
fn keeps_the_latest_images_in_generation_order() {
    let session = test_directory();
    let started = SystemTime::now();
    for (index, name) in ["exec-c.png", "exec-b.png", "exec-a.png"]
        .into_iter()
        .enumerate()
    {
        let path = session.join(name);
        save_image(&path, 10 + index as u32);
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(started + Duration::from_secs(index as u64))
            .unwrap();
    }
    let widths = collect_images(&session, 2)
        .unwrap()
        .iter()
        .map(|bytes| saved_width(bytes))
        .collect::<Vec<_>>();
    assert_eq!(widths, [11, 12]);
    fs::remove_dir_all(session).unwrap();
}

#[test]
fn rejects_missing_corrupt_and_incomplete_outputs() {
    let root = test_directory();
    assert_eq!(
        collect_images(&root.join("missing"), 1).unwrap_err(),
        "Codex saved 0 of 1 requested images"
    );
    save_image(&root.join("exec-1.png"), 32);
    assert_eq!(
        collect_images(&root, 2).unwrap_err(),
        "Codex saved 1 of 2 requested images"
    );
    fs::write(root.join("exec-2.png"), b"not an image").unwrap();
    assert!(collect_images(&root, 2).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn reads_the_reported_generation_error() {
    let root = test_directory();
    let report = root.join("output.json");
    assert_eq!(reported_error(&report), None);
    fs::write(&report, br#"{"error":null}"#).unwrap();
    assert_eq!(reported_error(&report), None);
    fs::write(&report, br#"{"error":"Image generation tool unavailable"}"#).unwrap();
    assert_eq!(
        reported_error(&report).as_deref(),
        Some("Image generation tool unavailable")
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn reads_session_identity_from_cli_events_without_scraping_messages() {
    assert_eq!(thread_id("{\"type\":\"thread.started\",\"thread_id\":\"session-1\"}\n{\"type\":\"turn.completed\"}").unwrap(), "session-1");
    assert!(thread_id("{\"type\":\"thread.started\",\"thread_id\":\"../other\"}").is_err());
    assert!(thread_id("{\"type\":\"item.completed\",\"item\":{\"text\":\"session-1\"}}").is_err());
}
