use std::{
    fs::{self, File, OpenOptions},
    io::{BufReader, Read, Seek, SeekFrom, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use image::{ImageFormat, ImageReader, Limits};
use reqwest::{redirect::Policy, Client, Url};
use sha2::{Digest as _, Sha256};
use tokio::io::AsyncWriteExt as _;

use super::{database, svg, transform, MediaAssetImportResult, MediaResult, MediaRuntimePaths};

#[path = "ingest_audio.rs"]
mod audio;

#[path = "ingest_video.rs"]
mod video;
pub(crate) use video::import_video;

pub(super) const MAX_ENCODED_BYTES: u64 = 64 * 1024 * 1024;
const MAX_DIMENSION: u32 = 20_000;
const MAX_DECODED_PIXELS: u64 = 100_000_000;
const MAX_DECODE_ALLOC: u64 = 512 * 1024 * 1024;

pub(crate) fn import_asset(
    paths: &MediaRuntimePaths,
    source_path: &str,
) -> MediaResult<MediaAssetImportResult> {
    let source_path = validate_source_path(source_path)?;
    let staged = stage_and_hash(paths, &source_path)?;
    if source_path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("wav"))
    {
        let result = audio::import_audio(paths, &staged, &source_path, None);
        let _ = fs::remove_file(&staged.path);
        return result;
    }
    if source_path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("svg"))
    {
        let result = import_svg(
            paths,
            &staged,
            source_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("image.svg"),
        );
        let _ = fs::remove_file(&staged.path);
        return result;
    }
    let result = validate_staged_image(&staged.path).and_then(|validated| {
        promote_to_cas(paths, &staged).and_then(|relative_path| {
            database::record_imported_asset(
                paths,
                database::ImportedAssetRegistration {
                    digest: &staged.digest,
                    relative_path: &relative_path.to_string_lossy(),
                    byte_size: staged.byte_size,
                    mime_type: validated.mime_type,
                    width: validated.width,
                    height: validated.height,
                    import_kind: database::LocalImportKind::Raster {
                        source_file_name: source_path
                            .file_name()
                            .and_then(|name| name.to_str())
                            .unwrap_or("image"),
                    },
                },
            )
        })
    });

    if result.is_err() {
        let _ = fs::remove_file(&staged.path);
    }
    result
}

pub(crate) fn import_speech(
    paths: &MediaRuntimePaths,
    source_path: &str,
    provenance: serde_json::Value,
) -> MediaResult<MediaAssetImportResult> {
    let source_path = validate_source_path(source_path)?;
    let staged = stage_and_hash(paths, &source_path)?;
    let result = audio::import_audio(paths, &staged, &source_path, Some(provenance));
    fs::remove_file(&staged.path)
        .map_err(|error| format!("Speech import working file could not be removed: {error}"))?;
    result
}

fn validated_remote_image_url(source_url: &str) -> MediaResult<Url> {
    let source_url = source_url.trim();
    if source_url.is_empty() || source_url.chars().count() > 2_048 {
        return Err("Image URL must contain at most 2048 characters".to_string());
    }
    let url = Url::parse(source_url).map_err(|_| "Image URL is invalid".to_string())?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
    {
        return Err("Image URL must be a public HTTPS URL".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "Image URL must include a host".to_string())?;
    let normalized_host = host.trim_end_matches('.').to_ascii_lowercase();
    if normalized_host == "localhost"
        || normalized_host.ends_with(".localhost")
        || normalized_host.ends_with(".local")
    {
        return Err("Image URL must use a public host".to_string());
    }
    Ok(url)
}

fn is_public_ipv4(address: Ipv4Addr) -> bool {
    let [first, second, third, _] = address.octets();
    !(first == 0
        || first == 10
        || first == 127
        || first >= 224
        || (first == 100 && (64..=127).contains(&second))
        || (first == 169 && second == 254)
        || (first == 172 && (16..=31).contains(&second))
        || (first == 192 && second == 0 && third == 0)
        || (first == 192 && second == 0 && third == 2)
        || (first == 192 && second == 168)
        || (first == 198 && (second == 18 || second == 19))
        || (first == 198 && second == 51 && third == 100)
        || (first == 203 && second == 0 && third == 113))
}

fn is_public_ipv6(address: Ipv6Addr) -> bool {
    if let Some(mapped) = address.to_ipv4_mapped() {
        return is_public_ipv4(mapped);
    }
    let first = address.segments()[0];
    (0x2000..=0x3fff).contains(&first) && !(first == 0x2001 && address.segments()[1] == 0x0db8)
}

fn is_public_ip(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(address) => is_public_ipv4(address),
        IpAddr::V6(address) => is_public_ipv6(address),
    }
}

async fn remote_image_client(url: &Url) -> MediaResult<Client> {
    let host = url
        .host_str()
        .ok_or_else(|| "Image URL must include a host".to_string())?;
    let addresses = tokio::net::lookup_host((host, 443))
        .await
        .map_err(|error| format!("Image host could not be resolved: {error}"))?
        .collect::<Vec<_>>();
    if addresses.is_empty() || addresses.iter().any(|address| !is_public_ip(address.ip())) {
        return Err("Image URL must resolve only to public addresses".to_string());
    }
    let address = SocketAddr::new(addresses[0].ip(), 443);
    Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(45))
        .user_agent("machdoch-media-studio/1.0")
        .resolve(host, address)
        .build()
        .map_err(|error| format!("failed to prepare image download: {error}"))
}

pub(crate) async fn import_image_url(
    paths: MediaRuntimePaths,
    source_url: &str,
) -> MediaResult<MediaAssetImportResult> {
    let url = validated_remote_image_url(source_url)?;
    let client = remote_image_client(&url).await?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("Image download failed: {error}"))?;
    if response.status().is_redirection() {
        return Err("Image URL redirected; use the final image URL".to_string());
    }
    if !response.status().is_success() {
        return Err(format!(
            "Image download returned HTTP {}",
            response.status()
        ));
    }
    if response
        .content_length()
        .is_some_and(|size| size == 0 || size > MAX_ENCODED_BYTES)
    {
        return Err(format!(
            "Image download must be between 1 byte and {} MB",
            MAX_ENCODED_BYTES / 1024 / 1024
        ));
    }

    let staging_directory = paths.blobs.join(".staging");
    tokio::fs::create_dir_all(&staging_directory)
        .await
        .map_err(|error| format!("failed to prepare image download: {error}"))?;
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let staging_path =
        staging_directory.join(format!("download-{}-{unique}.partial", std::process::id()));
    let mut file = tokio::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&staging_path)
        .await
        .map_err(|error| format!("failed to create image download: {error}"))?;
    let download_result: MediaResult<()> = async {
        let mut byte_size = 0_u64;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| format!("failed while downloading image: {error}"))?
        {
            byte_size = byte_size.saturating_add(chunk.len() as u64);
            if byte_size > MAX_ENCODED_BYTES {
                return Err(format!(
                    "Image download exceeded the {} MB limit",
                    MAX_ENCODED_BYTES / 1024 / 1024
                ));
            }
            file.write_all(&chunk)
                .await
                .map_err(|error| format!("failed to write image download: {error}"))?;
        }
        if byte_size == 0 {
            return Err("Image download was empty".to_string());
        }
        file.sync_all()
            .await
            .map_err(|error| format!("failed to flush image download: {error}"))?;
        Ok(())
    }
    .await;
    drop(file);
    if let Err(error) = download_result {
        let _ = tokio::fs::remove_file(&staging_path).await;
        return Err(error);
    }
    let import_path = staging_path.clone();
    let import_paths = paths.clone();
    let worker_result = tauri::async_runtime::spawn_blocking(move || {
        import_asset(&import_paths, import_path.to_string_lossy().as_ref())
    })
    .await;
    let _ = tokio::fs::remove_file(staging_path).await;
    worker_result.map_err(|error| format!("image import worker could not be joined: {error}"))?
}

fn import_svg(
    paths: &MediaRuntimePaths,
    staged: &StagedAsset,
    source_file_name: &str,
) -> MediaResult<MediaAssetImportResult> {
    let bytes = fs::read(&staged.path).map_err(|error| error.to_string())?;
    let document = svg::validate_and_canonicalize_svg(&bytes)?;
    let digest = format!("{:x}", Sha256::digest(&document.bytes));
    let relative_path = transform::cas_relative_path(&digest);
    transform::publish_cas_bytes(paths, &relative_path, &digest, &document.bytes)?;
    let operation_json = serde_json::json!({
        "kind": "local-import", "mediaType": "svg", "sourceFileName": source_file_name,
        "sanitizerVersion": svg::SANITIZER_VERSION,
        "resourcePolicy": "no-external-or-embedded-images",
    })
    .to_string();
    database::record_imported_asset(
        paths,
        database::ImportedAssetRegistration {
            digest: &digest,
            relative_path: &relative_path.to_string_lossy(),
            byte_size: document.bytes.len() as u64,
            mime_type: "image/svg+xml",
            width: document.width,
            height: document.height,
            import_kind: database::LocalImportKind::Svg {
                operation_json: &operation_json,
            },
        },
    )
}

struct StagedAsset {
    path: PathBuf,
    digest: String,
    byte_size: u64,
}

struct ValidatedImage {
    mime_type: &'static str,
    width: u32,
    height: u32,
}

fn validate_source_path(source_path: &str) -> MediaResult<PathBuf> {
    if source_path.is_empty() || source_path.len() > 32_768 || source_path.contains('\0') {
        return Err("Asset import path is invalid".to_string());
    }
    let source_path = PathBuf::from(source_path);
    let metadata = fs::symlink_metadata(&source_path)
        .map_err(|error| format!("failed to inspect selected asset: {error}"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("Selected asset must be a regular file, not a link or device".to_string());
    }
    if metadata.len() == 0 {
        return Err("Selected asset is empty".to_string());
    }
    if metadata.len() > MAX_ENCODED_BYTES {
        return Err(format!(
            "Selected asset exceeds the {} MB encoded-byte limit",
            MAX_ENCODED_BYTES / 1024 / 1024
        ));
    }
    source_path
        .canonicalize()
        .map_err(|error| format!("failed to resolve selected asset: {error}"))
}

fn stage_and_hash(paths: &MediaRuntimePaths, source_path: &Path) -> MediaResult<StagedAsset> {
    let staging_directory = paths.blobs.join(".staging");
    fs::create_dir_all(&staging_directory)
        .map_err(|error| format!("failed to create asset staging directory: {error}"))?;
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let staging_path =
        staging_directory.join(format!("import-{}-{unique}.partial", std::process::id()));

    let result = (|| -> MediaResult<StagedAsset> {
        let mut source = File::open(source_path)
            .map_err(|error| format!("failed to open selected asset: {error}"))?;
        let mut destination = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging_path)
            .map_err(|error| format!("failed to create asset staging file: {error}"))?;
        let mut digest = Sha256::new();
        let mut buffer = [0_u8; 64 * 1024];
        let mut byte_size = 0_u64;
        loop {
            let bytes_read = source
                .read(&mut buffer)
                .map_err(|error| format!("failed while reading selected asset: {error}"))?;
            if bytes_read == 0 {
                break;
            }
            byte_size = byte_size.saturating_add(bytes_read as u64);
            if byte_size > MAX_ENCODED_BYTES {
                return Err(format!(
                    "Selected asset changed while importing and now exceeds the {} MB limit",
                    MAX_ENCODED_BYTES / 1024 / 1024
                ));
            }
            digest.update(&buffer[..bytes_read]);
            destination
                .write_all(&buffer[..bytes_read])
                .map_err(|error| format!("failed while staging selected asset: {error}"))?;
        }
        destination
            .sync_all()
            .map_err(|error| format!("failed to flush staged asset: {error}"))?;
        Ok(StagedAsset {
            path: staging_path.clone(),
            digest: format!("{:x}", digest.finalize()),
            byte_size,
        })
    })();

    if result.is_err() {
        let _ = fs::remove_file(&staging_path);
    }
    result
}

fn validate_staged_image(path: &Path) -> MediaResult<ValidatedImage> {
    let reader = ImageReader::open(path)
        .map_err(|error| format!("failed to inspect staged asset: {error}"))?
        .with_guessed_format()
        .map_err(|error| format!("failed to identify staged asset format: {error}"))?;
    let format = reader
        .format()
        .ok_or_else(|| "Selected file is not a recognized image".to_string())?;
    let mime_type = match format {
        ImageFormat::Png => "image/png",
        ImageFormat::Jpeg => "image/jpeg",
        ImageFormat::WebP => "image/webp",
        _ => return Err("Only PNG, JPEG, and still WebP imports are supported".to_string()),
    };
    reject_animation(path, format)?;
    let (width, height) = reader
        .into_dimensions()
        .map_err(|error| format!("failed to read selected asset dimensions: {error}"))?;
    if width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err(format!(
            "Selected asset dimensions {width}x{height} exceed the {MAX_DIMENSION}px per-axis limit"
        ));
    }
    let decoded_pixels = u64::from(width) * u64::from(height);
    if decoded_pixels > MAX_DECODED_PIXELS {
        return Err(format!(
            "Selected asset has {decoded_pixels} decoded pixels; the limit is {MAX_DECODED_PIXELS}"
        ));
    }
    let mut decode_reader = ImageReader::open(path)
        .map_err(|error| format!("failed to reopen staged asset: {error}"))?;
    decode_reader.set_format(format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(MAX_DECODE_ALLOC);
    decode_reader.limits(limits);
    let decoded = decode_reader
        .decode()
        .map_err(|error| format!("selected asset failed bounded decode validation: {error}"))?;
    if (decoded.width(), decoded.height()) != (width, height) {
        return Err("Selected asset dimensions changed during decode validation".to_string());
    }
    Ok(ValidatedImage {
        mime_type,
        width,
        height,
    })
}

fn reject_animation(path: &Path, format: ImageFormat) -> MediaResult<()> {
    match format {
        ImageFormat::Png if png_has_animation(path)? => {
            Err("Animated PNG imports are not supported as still images".to_string())
        }
        ImageFormat::WebP if webp_has_animation(path)? => {
            Err("Animated WebP imports are not supported as still images".to_string())
        }
        _ => Ok(()),
    }
}

fn png_has_animation(path: &Path) -> MediaResult<bool> {
    let mut file = BufReader::new(
        File::open(path).map_err(|error| format!("failed to inspect PNG chunks: {error}"))?,
    );
    let mut signature = [0_u8; 8];
    file.read_exact(&mut signature)
        .map_err(|error| format!("failed to read PNG signature: {error}"))?;
    if signature != [137, 80, 78, 71, 13, 10, 26, 10] {
        return Ok(false);
    }
    loop {
        let mut header = [0_u8; 8];
        if file.read_exact(&mut header).is_err() {
            return Ok(false);
        }
        let chunk_size = u32::from_be_bytes(header[0..4].try_into().unwrap()) as u64;
        let chunk_type = &header[4..8];
        if chunk_type == b"acTL" {
            return Ok(true);
        }
        if chunk_type == b"IEND" {
            return Ok(false);
        }
        file.seek(SeekFrom::Current((chunk_size + 4) as i64))
            .map_err(|error| format!("failed to scan PNG chunks: {error}"))?;
    }
}

fn webp_has_animation(path: &Path) -> MediaResult<bool> {
    let mut file = BufReader::new(
        File::open(path).map_err(|error| format!("failed to inspect WebP chunks: {error}"))?,
    );
    let mut header = [0_u8; 12];
    file.read_exact(&mut header)
        .map_err(|error| format!("failed to read WebP header: {error}"))?;
    if &header[0..4] != b"RIFF" || &header[8..12] != b"WEBP" {
        return Ok(false);
    }
    loop {
        let mut chunk = [0_u8; 8];
        if file.read_exact(&mut chunk).is_err() {
            return Ok(false);
        }
        if &chunk[0..4] == b"ANIM" || &chunk[0..4] == b"ANMF" {
            return Ok(true);
        }
        let chunk_size = u32::from_le_bytes(chunk[4..8].try_into().unwrap()) as u64;
        let padded_size = chunk_size + (chunk_size % 2);
        file.seek(SeekFrom::Current(padded_size as i64))
            .map_err(|error| format!("failed to scan WebP chunks: {error}"))?;
    }
}

fn promote_to_cas(paths: &MediaRuntimePaths, staged: &StagedAsset) -> MediaResult<PathBuf> {
    let relative_path = Path::new(&staged.digest[0..2])
        .join(&staged.digest[2..4])
        .join(&staged.digest);
    let destination = paths.blobs.join(&relative_path);
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("failed to create imported CAS shard: {error}"))?;
    }
    let registered: bool = database::open(paths)?
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM blobs WHERE digest = ?1)",
            [&staged.digest],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not check imported content: {error}"))?;
    if registered || fs::symlink_metadata(&destination).is_ok() {
        transform::verify_cas_blob(paths, &relative_path, &staged.digest, staged.byte_size)?;
        fs::remove_file(&staged.path)
            .map_err(|error| format!("failed to discard deduplicated staging file: {error}"))?;
        return Ok(relative_path);
    }
    match fs::rename(&staged.path, &destination) {
        Ok(()) => Ok(relative_path),
        Err(_) if destination.exists() => {
            transform::verify_cas_blob(paths, &relative_path, &staged.digest, staged.byte_size)?;
            let _ = fs::remove_file(&staged.path);
            Ok(relative_path)
        }
        Err(error) => Err(format!(
            "failed to atomically publish imported asset: {error}"
        )),
    }
}

#[cfg(test)]
#[path = "import_integrity_tests.rs"]
mod import_integrity_tests;

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use image::{DynamicImage, Rgba, RgbaImage};

    use super::*;

    fn test_root(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "machdoch-ingest-{label}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    #[test]
    fn remote_image_urls_require_public_https_hosts() {
        assert!(validated_remote_image_url("https://images.example.com/sample.webp").is_ok());
        assert!(validated_remote_image_url("http://images.example.com/sample.webp").is_err());
        assert!(validated_remote_image_url("https://localhost/sample.webp").is_err());
        assert!(!is_public_ip("127.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("192.168.1.4".parse().unwrap()));
        assert!(!is_public_ip("2001:db8::1".parse().unwrap()));
        assert!(is_public_ip("1.1.1.1".parse().unwrap()));
        assert!(is_public_ip("2606:4700:4700::1111".parse().unwrap()));
    }

    #[test]
    fn detects_apng_animation_control_chunk() {
        let root = test_root("apng");
        fs::create_dir_all(&root).unwrap();
        let path = root.join("animated.png");
        let mut bytes = vec![137, 80, 78, 71, 13, 10, 26, 10];
        bytes.extend_from_slice(&8_u32.to_be_bytes());
        bytes.extend_from_slice(b"acTL");
        bytes.extend_from_slice(&[0; 12]);
        fs::write(&path, bytes).unwrap();
        assert!(png_has_animation(&path).unwrap());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn valid_png_is_streamed_validated_and_registered() {
        let root = test_root("png");
        fs::create_dir_all(&root).unwrap();
        let source = root.join("source.png");
        let image = RgbaImage::from_pixel(80, 48, Rgba([12, 34, 56, 255]));
        let mut encoded = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .write_to(&mut encoded, ImageFormat::Png)
            .unwrap();
        fs::write(&source, encoded.into_inner()).unwrap();
        let paths = MediaRuntimePaths {
            _storage_lease: None,
            database: root.join("runtime").join("media.sqlite3"),
            blobs: root.join("runtime").join("blobs"),
        };
        database::ensure_initialized(&paths).unwrap();

        let result = import_asset(&paths, source.to_str().unwrap()).unwrap();
        let detail = &result.detail;

        assert_eq!(detail.run.status, "completed");
        assert_eq!(detail.run.executor, "local-import");
        assert_eq!(detail.assets.len(), 1);
        assert!(!detail.assets[0].fixture);
        assert_eq!((detail.assets[0].width, detail.assets[0].height), (80, 48));
        assert!(detail
            .events
            .iter()
            .any(|event| event.kind == "asset_imported"));
        let asset = &detail.assets[0];
        assert!(paths
            .blobs
            .join(&asset.digest[0..2])
            .join(&asset.digest[2..4])
            .join(&asset.digest)
            .exists());
        assert!(!result.deduplicated);

        let duplicate = import_asset(&paths, source.to_str().unwrap()).unwrap();
        assert!(duplicate.deduplicated);
        assert_eq!(duplicate.asset.id, result.asset.id);
        assert_eq!(database::list_assets(&paths, 10).unwrap().len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn svg_import_preserves_the_sanitized_vector_and_filename() {
        let root = test_root("svg");
        fs::create_dir_all(&root).unwrap();
        let source = root.join("source.svg");
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64">
          <rect width="96" height="64" rx="8" fill="#0ea5e9"/>
          <circle cx="48" cy="32" r="18" fill="#f8fafc"/>
        </svg>"##;
        fs::write(&source, svg).unwrap();
        let source_digest = format!("{:x}", Sha256::digest(svg.as_bytes()));
        let paths = MediaRuntimePaths {
            _storage_lease: None,
            database: root.join("runtime").join("media.sqlite3"),
            blobs: root.join("runtime").join("blobs"),
        };
        database::ensure_initialized(&paths).unwrap();

        let result = import_asset(&paths, source.to_str().unwrap()).unwrap();
        let detail = &result.detail;

        assert_eq!(detail.run.executor, "local-svg");
        assert_eq!(detail.assets.len(), 1);
        let asset = &detail.assets[0];
        assert_eq!(asset.mime_type, "image/svg+xml");
        assert_eq!(asset.kind, "vector");
        assert_eq!((asset.width, asset.height), (96, 64));
        assert_ne!(asset.digest, source_digest);
        let operation = asset.operation.as_ref().unwrap();
        assert_eq!(operation["kind"], "local-import");
        assert_eq!(operation["sourceFileName"], "source.svg");
        assert_eq!(operation["sanitizerVersion"], svg::SANITIZER_VERSION);
        let published = fs::read(
            paths
                .blobs
                .join(&asset.digest[0..2])
                .join(&asset.digest[2..4])
                .join(&asset.digest),
        )
        .unwrap();
        assert_eq!(String::from_utf8(published).unwrap().trim(), svg.trim());
        assert!(!paths
            .blobs
            .join(&source_digest[0..2])
            .join(&source_digest[2..4])
            .join(&source_digest)
            .exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejected_svg_does_not_publish_an_asset_or_active_markup() {
        let root = test_root("svg-script");
        fs::create_dir_all(&root).unwrap();
        let source = root.join("source.svg");
        fs::write(
            &source,
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><script>alert(1)</script></svg>"#,
        )
        .unwrap();
        let paths = MediaRuntimePaths {
            _storage_lease: None,
            database: root.join("runtime").join("media.sqlite3"),
            blobs: root.join("runtime").join("blobs"),
        };
        database::ensure_initialized(&paths).unwrap();

        let error = import_asset(&paths, source.to_str().unwrap()).unwrap_err();

        assert!(error.contains("<script>"));
        assert!(database::list_assets(&paths, 10).unwrap().is_empty());
        assert!(fs::read_dir(paths.blobs.join(".staging"))
            .unwrap()
            .next()
            .is_none());
        let _ = fs::remove_dir_all(root);
    }
}
