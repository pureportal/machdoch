use std::{fs, path::Path};

use image::{DynamicImage, RgbImage};
use serde_json::json;
use tauri::AppHandle;
use tokio_util::sync::CancellationToken;

use super::{
    cancellation_watch, database, model_memory, provider_local_diffusers, subject_cutout, svg,
    transform, GenerateMediaImagesRequest, GenerateMediaSvgRequest, MediaResult, MediaRuntimePaths,
};
use crate::inference::{
    self, runtime,
    unlimited_svg::{self, Artist, Picture, Subject},
};

pub(crate) const MODEL_ID: &str = "local-svg:Unlimited-SVG";
pub(crate) const MAX_CANDIDATES: u32 = 6;
const PREVIEW_EDGE: u32 = 1_024;
const FAITHFUL_SCORE: f64 = 90.0;
const BALANCED_VERSIONS: u32 = 2;
const QUALITY_VERSIONS: u32 = 4;

struct Run<'a> {
    paths: &'a MediaRuntimePaths,
    id: &'a str,
    stop: CancellationToken,
}

impl Run<'_> {
    fn report(&self, stage: &str, fraction: f64) {
        let nodes = ["task.generate-image", "task.edit-image"];
        if let Err(error) =
            database::workflow::node_progress(self.paths, self.id, &nodes, stage, fraction)
        {
            eprintln!(
                "SVG generation could not record progress for run {}: {error}",
                self.id
            );
        }
    }
}

pub(crate) fn installed() -> bool {
    crate::install::installed(unlimited_svg::COMPONENT)
}

pub(crate) fn generate(
    app: &AppHandle,
    paths: &MediaRuntimePaths,
    request: &GenerateMediaSvgRequest,
    source: Option<Vec<u8>>,
) -> MediaResult<Vec<String>> {
    let root = inference::require_model(unlimited_svg::COMPONENT)?;
    let sources = match source {
        Some(source) => vec![source],
        None => generate_images(app, paths, request)?,
    };
    let pictures = sources
        .iter()
        .map(|source| picture(source, request.transparent_background))
        .collect::<MediaResult<Vec<_>>>()?;
    let run = Run {
        paths,
        id: &request.run_id,
        stop: CancellationToken::new(),
    };
    let _cancellation_watch = cancellation_watch::start(paths, run.id, &run.stop);
    model_memory::release_idle()?;
    subject_cutout::release_session()?;
    let _gpu = inference::claim_gpu();
    inference::release();
    draw(
        &root,
        &run,
        &sources,
        &pictures,
        versions(&request.model_policy, sources.len()),
    )
}

fn versions(model_policy: &str, pictures: usize) -> u32 {
    let drawings = match model_policy {
        "fast" => 1,
        "quality" => QUALITY_VERSIONS,
        _ => BALANCED_VERSIONS,
    };
    (drawings / pictures as u32).max(1)
}

fn picture(source: &[u8], transparent_background: bool) -> MediaResult<Picture> {
    let image = transform::decode_image_bytes(source)?;
    Ok(Picture {
        transparent: transparent_background || is_translucent(&image),
        image: over_white(&image),
    })
}

fn is_translucent(image: &DynamicImage) -> bool {
    image.color().has_alpha() && image.to_rgba8().pixels().any(|pixel| pixel[3] < u8::MAX)
}

fn over_white(image: &DynamicImage) -> RgbImage {
    let source = image.to_rgba8();
    RgbImage::from_fn(source.width(), source.height(), |x, y| {
        let [red, green, blue, alpha] = source.get_pixel(x, y).0.map(u32::from);
        image::Rgb(
            [red, green, blue]
                .map(|channel| ((channel * alpha + 255 * (255 - alpha) + 127) / 255) as u8),
        )
    })
}

fn draw(
    root: &Path,
    run: &Run,
    sources: &[Vec<u8>],
    pictures: &[Picture],
    versions: u32,
) -> MediaResult<Vec<String>> {
    run.report("Reading image", 0.02);
    let subjects = unlimited_svg::study(root, runtime::current()?, pictures, &run.stop)?;
    run.report("Loading SVG model", 0.05);
    let mut artist = Artist::load(root)?;
    let share = 0.9 / subjects.len() as f64;
    subjects
        .iter()
        .zip(sources)
        .enumerate()
        .map(|(index, (subject, source))| {
            let mut report = |drawn: f64| {
                run.report("Drawing SVG", 0.1 + share * (index as f64 + drawn));
            };
            best_drawing(
                &mut artist,
                subject,
                source,
                versions,
                &run.stop,
                &mut report,
            )
        })
        .collect()
}

fn best_drawing(
    artist: &mut Artist,
    subject: &Subject,
    source: &[u8],
    versions: u32,
    stop: &CancellationToken,
    report: &mut dyn FnMut(f64),
) -> MediaResult<String> {
    let mut best: Option<(f64, String)> = None;
    let mut failure = String::new();
    for version in 0..QUALITY_VERSIONS {
        if version >= versions && best.is_some() {
            break;
        }
        let planned = f64::from(versions.max(version + 1));
        let drawing = artist
            .draw(subject, version, stop, &mut |drawn| {
                report((f64::from(version) + drawn) / planned);
            })
            .and_then(|drawing| Ok((fidelity(&drawing, source)?, drawing)));
        match drawing {
            Ok(drawing) => {
                let faithful = drawing.0 >= FAITHFUL_SCORE;
                if best.as_ref().is_none_or(|best| drawing.0 > best.0) {
                    best = Some(drawing);
                }
                if faithful {
                    break;
                }
            }
            Err(error) if stop.is_cancelled() => return Err(error),
            Err(error) => failure = error,
        }
    }
    best.map(|(_, drawing)| drawing).ok_or(failure)
}

fn fidelity(drawing: &str, source: &[u8]) -> MediaResult<f64> {
    let document = svg::validate_and_canonicalize_svg(drawing.as_bytes())?;
    let preview = svg::evaluate_svg(&document, PREVIEW_EDGE)?.png_bytes;
    svg::score_raster_fidelity(source, &preview)
}

fn generate_images(
    app: &AppHandle,
    paths: &MediaRuntimePaths,
    request: &GenerateMediaSvgRequest,
) -> MediaResult<Vec<Vec<u8>>> {
    provider_local_diffusers::generate(app, paths, &image_request(request)?, None)?
        .assets
        .iter()
        .map(|asset| {
            fs::read(paths.blobs.join(&asset.relative_path))
                .map_err(|error| format!("Could not read the generated image: {error}"))
        })
        .collect()
}

fn image_request(request: &GenerateMediaSvgRequest) -> MediaResult<GenerateMediaImagesRequest> {
    let model_id = request
        .image_model_id
        .as_deref()
        .ok_or("Choose an image model")?;
    let node_id = request
        .plan_snapshot
        .nodes
        .iter()
        .find(|node| node.r#type == "task.generate-image")
        .map(|node| node.id.as_str())
        .ok_or("This flow has no step that generates an image")?;
    let mut images: GenerateMediaImagesRequest = serde_json::from_value(json!({
        "schemaVersion": 1,
        "runId": request.run_id,
        "flowId": request.flow_id,
        "flowRevisionId": request.flow_revision_id,
        "flowName": request.flow_name,
        "planId": request.plan_id,
        "planSnapshot": request.plan_snapshot,
        "prompt": image_prompt(request),
        "modelId": model_id,
        "modelLabel": model_id,
        "outputCount": request.candidate_count,
        "diagnosticCount": 0,
        "aspectRatio": request.aspect_ratio,
        "outputFormat": "png",
        "modelPolicy": request.model_policy,
        "transparentBackground": false,
        "referenceImages": [],
        "outputBranches": [{
            "id": node_id,
            "outputNodeId": node_id,
            "format": "png",
            "quality": 95,
            "jpegBackground": "#ffffff",
            "operations": [],
        }],
    }))
    .map_err(|error| format!("Could not prepare the image for this SVG: {error}"))?;
    images.validate()?;
    images.resolve_seed()?;
    Ok(images)
}

fn image_prompt(request: &GenerateMediaSvgRequest) -> String {
    let style = match request.style.as_str() {
        "icon" => "a simple flat icon with a few bold shapes, centered",
        "logo" => "a clean flat logo with bold geometric shapes, centered",
        "diagram" => "a clean diagram with simple shapes, thin lines and even spacing",
        "technical" => "a precise technical drawing with clean outlines",
        _ => "a flat vector illustration with clean shapes and solid colors",
    };
    let text = if request.text_policy == "avoid" {
        ", without any text"
    } else {
        ""
    };
    format!(
        "{}\n\nDraw it as {style}, on a plain white background{text}.",
        request.prompt
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::model_import;

    #[test]
    fn several_pictures_share_the_planned_drawings() {
        assert_eq!(versions("fast", 1), 1);
        assert_eq!(versions("balanced", 1), 2);
        assert_eq!(versions("quality", 1), 4);
        assert_eq!(versions("quality", 2), 2);
        assert_eq!(versions("quality", 6), 1);
    }

    fn text_request(prompt: &str, image_model_id: &str) -> GenerateMediaSvgRequest {
        let mut request: GenerateMediaSvgRequest = serde_json::from_value(json!({
            "schemaVersion": 1,
            "runId": "run-1",
            "flowId": "flow-1",
            "flowRevisionId": "revision-1",
            "flowName": "Badge",
            "planId": "plan-1",
            "prompt": prompt,
            "modelId": MODEL_ID,
            "modelLabel": "Unlimited SVG",
            "imageModelId": image_model_id,
            "outputCount": 1,
            "candidateCount": 2,
            "diagnosticCount": 0,
            "aspectRatio": "1:1",
            "modelPolicy": "balanced",
            "transparentBackground": true,
            "mode": "generate",
            "autoCrop": true,
            "targetSize": 1024,
            "style": "logo",
            "textPolicy": "avoid",
            "criticEnabled": false,
            "planSnapshot": {
                "schemaVersion": 1,
                "planId": "plan-1",
                "flowId": "flow-1",
                "flowFingerprint": "0".repeat(64),
                "compiledAt": "2026-12-27T00:00:00Z",
                "nodes": [{
                    "id": "draw",
                    "type": "task.generate-image",
                    "label": "Draw SVG",
                    "layer": "task",
                }],
                "steps": [{
                    "id": "draw-svg",
                    "sourceNodeId": "draw",
                    "kind": "generate-svg",
                    "label": "Draw SVG",
                    "target": "local",
                    "cacheable": false,
                }],
            },
        }))
        .unwrap();
        request.validate().unwrap();
        request
    }

    #[test]
    fn a_text_request_becomes_one_local_image_request() {
        let mut request = text_request("a fox reading a book", "local:z-image-turbo");
        let images = image_request(&request).unwrap();
        assert!(images.seed.is_some());
        assert_eq!(images.output_branches[0].output_node_id, "draw");
        assert_eq!(images.run_id, "run-1");
        assert_eq!(images.model_id, "local:z-image-turbo");
        assert_eq!((images.output_count, images.output_branches.len()), (2, 1));
        assert_eq!(images.aspect_ratio, "1:1");
        assert!(!images.transparent_background);
        assert!(images.prompt.starts_with("a fox reading a book"));
        assert!(images.prompt.contains("logo") && images.prompt.ends_with("without any text."));
        request.image_model_id = None;
        assert_eq!(
            image_request(&request).unwrap_err(),
            "Choose an image model"
        );
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires MACHDOCH_COMPONENTS_DIR with Unlimited SVG and the media runtime, and MACHDOCH_IMAGE_MODEL with a Diffusers folder"]
    fn a_text_becomes_drawings() {
        crate::install::use_installed_components(&[unlimited_svg::COMPONENT]);
        let app = tauri::Builder::default()
            .any_thread()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let root =
            std::env::temp_dir().join(format!("machdoch-text-to-svg-{}", std::process::id()));
        let paths = MediaRuntimePaths {
            _storage_lease: None,
            database: root.join("media.sqlite3"),
            blobs: root.join("blobs").join("sha256"),
        };
        database::initialize(&paths).unwrap();
        let folder = std::env::var("MACHDOCH_IMAGE_MODEL").unwrap();
        let inspection = model_import::inspect(&folder).unwrap();
        let model = model_import::import_reviewed(
            &paths,
            &serde_json::from_value(json!({
                "sourcePath": inspection.source_path,
                "reviewToken": inspection.review_token,
                "displayName": "Image model",
                "architecture": inspection.detected_architecture.unwrap(),
                "acceptLicense": true,
            }))
            .unwrap(),
        )
        .unwrap();
        let request = text_request("a red apple with a green leaf", &model.model_id);
        database::open(&paths)
            .unwrap()
            .execute(
                "INSERT INTO runs(id, flow_id, flow_name, plan_id, status, created_at, updated_at, prompt,
                   model_label, output_count, diagnostic_count, current_step, executor, aspect_ratio)
                 VALUES(?1, 'flow-1', 'Badge', 'plan-1', 'running', '', '', ?2, '', 1, 0, '', '', '1:1')",
                [&request.run_id, &request.prompt],
            )
            .unwrap();
        let started = std::time::Instant::now();
        let drawings = generate(app.handle(), &paths, &request, None).unwrap();
        eprintln!(
            "{} drawings in {:.1?}: {}",
            drawings.len(),
            started.elapsed(),
            root.display()
        );
        assert_eq!(drawings.len(), request.candidate_count as usize);
        for (index, drawing) in drawings.iter().enumerate() {
            svg::validate_and_canonicalize_svg(drawing.as_bytes()).unwrap();
            fs::write(root.join(format!("drawing-{index}.svg")), drawing).unwrap();
        }
    }

    #[test]
    fn transparent_sources_are_read_over_white() {
        let mut source = image::RgbaImage::from_pixel(2, 1, image::Rgba([0, 0, 0, 255]));
        source.put_pixel(1, 0, image::Rgba([0, 0, 0, 0]));
        let source = DynamicImage::ImageRgba8(source);
        assert!(is_translucent(&source));
        assert_eq!(over_white(&source).as_raw(), &[0, 0, 0, 255, 255, 255]);
        assert!(!is_translucent(&DynamicImage::ImageRgb8(over_white(
            &source
        ))));
    }

    #[test]
    #[ignore = "requires MACHDOCH_COMPONENTS_DIR with Unlimited SVG and MACHDOCH_SVG_SOURCES with PNG files"]
    fn drawings_resemble_the_given_images() {
        crate::install::use_installed_components(&[unlimited_svg::COMPONENT]);
        let root = inference::require_model(unlimited_svg::COMPONENT).unwrap();
        let folder = std::path::PathBuf::from(std::env::var("MACHDOCH_SVG_SOURCES").unwrap());
        let mut files: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.extension().is_some_and(|extension| extension == "png"))
            .collect();
        files.sort();
        let sources: Vec<_> = files.iter().map(|path| fs::read(path).unwrap()).collect();
        let pictures: Vec<_> = sources
            .iter()
            .map(|source| picture(source, false).unwrap())
            .collect();
        let stop = CancellationToken::new();
        let started = std::time::Instant::now();
        let subjects =
            unlimited_svg::study(&root, runtime::current().unwrap(), &pictures, &stop).unwrap();
        eprintln!(
            "read {} images in {:.1?}",
            subjects.len(),
            started.elapsed()
        );
        let started = std::time::Instant::now();
        let mut artist = Artist::load(&root).unwrap();
        eprintln!("loaded in {:.1?}", started.elapsed());
        for ((path, source), subject) in files.iter().zip(&sources).zip(&subjects) {
            let started = std::time::Instant::now();
            let drawing = best_drawing(
                &mut artist,
                subject,
                source,
                BALANCED_VERSIONS,
                &stop,
                &mut |_| {},
            )
            .unwrap();
            let score = fidelity(&drawing, source).unwrap();
            eprintln!(
                "{}: {score:.1} in {:.1?}",
                path.display(),
                started.elapsed()
            );
            fs::write(path.with_extension("svg"), drawing).unwrap();
            assert!(score > 25.0);
        }
    }
}
