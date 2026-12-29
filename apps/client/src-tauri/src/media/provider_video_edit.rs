use super::video_composition::{media_worker, publish_video_output, stage_media};
use super::*;

const MODEL_ID: &str = "local:kiwi-edit-5b";

pub(crate) struct VideoEditRequest<'a> {
    pub video_asset_id: &'a str,
    pub reference_asset_id: Option<&'a str>,
    pub prompt: &'a str,
    pub num_inference_steps: u32,
    pub seed: u64,
}

pub(crate) fn require_video_editor() -> MediaResult<()> {
    super::super::managed_models::installed_root(MODEL_ID).map(|_| ())
}

pub(crate) fn edit_video(
    app: &AppHandle,
    paths: &MediaRuntimePaths,
    run_id: &str,
    request: &VideoEditRequest<'_>,
) -> MediaResult<(serde_json::Value, GeneratedImageAsset)> {
    let model = installed_model(paths, MODEL_ID)?;
    let (script, python) = media_worker(app)?;
    let staging = create_staging_directory(paths)?;
    let video = stage_media(
        paths,
        &staging.0,
        request.video_asset_id,
        "video",
        "input.webm",
    )?;
    let reference = request
        .reference_asset_id
        .map(|id| stage_media(paths, &staging.0, id, "image", "reference"))
        .transpose()?;
    let payload = serde_json::json!({
        "inputPath": video,
        "referencePath": reference,
        "modelPath": model.path,
        "prompt": request.prompt,
        "numInferenceSteps": request.num_inference_steps,
        "seed": request.seed,
        "outputDirectory": staging.0.join("output"),
    });
    subject_cutout::release_session()?;
    let output = run_worker(
        &python,
        &script,
        "edit-video",
        Some(&serde_json::to_vec(&payload).map_err(|error| error.to_string())?),
        VIDEO_GENERATION_TIMEOUT,
        Some((paths, run_id)),
    )?;
    let result: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|error| {
        worker_failure_with_diagnostics(
            format!("Video editing returned invalid JSON: {error}"),
            &output.stderr,
        )
    })?;
    if !output.status.success() || result.get("error").is_some() {
        return Err(worker_failure_with_diagnostics(
            result["error"]
                .as_str()
                .unwrap_or("Video editing failed")
                .to_string(),
            &output.stderr,
        ));
    }
    publish_video_output(paths, &staging.0, result, false)
}
