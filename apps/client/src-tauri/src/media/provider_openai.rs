use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest as _, Sha256};
use tokio_util::sync::CancellationToken;

use super::{
    flow::RemoteImageEditFlowPlan,
    provider_images::{
        publish_image, GeneratedImageBatch, ImageGenerationFailure, MAX_IMAGE_BYTES,
    },
    GenerateMediaImagesRequest, MediaProviderPolicySnapshot, MediaResult, MediaRuntimePaths,
};
use crate::ai_kit::{self, AiKitCall, AiKitFailure, AiKitLimits, AiKitRequest};

pub(super) const OPENAI_IMAGE_MODEL: &str = "gpt-image-2.5-sunburst-2026-09-08";
const ADAPTER_ID: &str = "openai.images";
const ADAPTER_VERSION: &str = "3.0.0";
const ENDPOINT_VERSION: &str = OPENAI_IMAGE_MODEL;
const IMAGE_TIMEOUT_MS: u64 = 300_000;
const KIT_LIMITS: AiKitLimits = AiKitLimits {
    output_bytes: 360 * 1024 * 1024,
    timeout: Duration::from_secs(320),
};

#[derive(Debug, Serialize)]
struct BilledImageRequest<'a> {
    model: &'static str,
    prompt: &'a str,
    n: u32,
    size: &'static str,
    quality: &'static str,
    output_format: &'a str,
    background: &'static str,
}

#[derive(Debug, Serialize)]
struct BilledImageEditRequest<'a> {
    #[serde(flatten)]
    request: BilledImageRequest<'a>,
    images: Vec<BilledImageEditSource<'a>>,
}

#[derive(Debug, Serialize)]
struct BilledImageEditSource<'a> {
    upload_digest: &'a str,
    upload_byte_size: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KitImageResult {
    #[serde(default)]
    images: Vec<KitImage>,
    request_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct KitImage {
    data: String,
}

pub(crate) async fn generate(
    paths: &MediaRuntimePaths,
    request: &GenerateMediaImagesRequest,
    api_key: &str,
) -> Result<GeneratedImageBatch, ImageGenerationFailure> {
    let images = submit(&generate_request(request), api_key, request.output_count).await?;
    publish(
        paths,
        images,
        &request.output_format,
        request.transparent_background,
        &request.subject_cutout_model_priority,
    )
    .await
}

pub(crate) async fn edit(
    paths: &MediaRuntimePaths,
    plan: &mut RemoteImageEditFlowPlan,
    api_key: &str,
) -> Result<GeneratedImageBatch, ImageGenerationFailure> {
    let request = edit_request(plan);
    let images = submit(&request, api_key, plan.output_count).await?;
    publish(
        paths,
        images,
        &plan.output_format,
        plan.transparent_background,
        &plan.subject_cutout_model_priority,
    )
    .await
}

struct DecodedImages {
    images: Vec<Vec<u8>>,
    provider_request_id: Option<String>,
}

async fn submit(
    request: &AiKitRequest,
    api_key: &str,
    output_count: u32,
) -> Result<DecodedImages, ImageGenerationFailure> {
    let result = ai_kit::call(request, api_key, KIT_LIMITS, &CancellationToken::new()).await;
    decode_images(result, output_count)
}

fn kit_request(billed: &BilledImageRequest<'_>, images: Vec<Value>) -> AiKitRequest {
    let mut request = json!({
        "model": billed.model,
        "prompt": billed.prompt,
        "count": billed.n,
        "size": billed.size,
        "quality": billed.quality,
        "format": billed.output_format,
        "background": billed.background,
        "timeoutMs": IMAGE_TIMEOUT_MS,
        "retry": false,
    });
    if !images.is_empty() {
        request["images"] = Value::Array(images);
    }
    AiKitRequest {
        call: AiKitCall::Image,
        provider: "openai",
        request,
    }
}

fn generate_request(request: &GenerateMediaImagesRequest) -> AiKitRequest {
    kit_request(&billed_request(request), Vec::new())
}

fn edit_request(plan: &mut RemoteImageEditFlowPlan) -> AiKitRequest {
    let images = plan
        .sources
        .iter_mut()
        .map(|source| {
            json!({
                "mediaType": "image/png",
                "data": BASE64_STANDARD.encode(std::mem::take(&mut source.upload_bytes)),
            })
        })
        .collect();
    kit_request(&billed_edit(plan), images)
}

fn decode_images(
    result: Result<Value, AiKitFailure>,
    output_count: u32,
) -> Result<DecodedImages, ImageGenerationFailure> {
    let parsed = serde_json::from_value::<KitImageResult>(result.map_err(kit_failure)?).map_err(
        |error| {
            ImageGenerationFailure::unknown(
                format!("OpenAI provider failed to return a valid image response: {error}"),
                None,
            )
        },
    )?;
    let provider_request_id = parsed.request_id;
    if parsed.images.len() != output_count as usize {
        return Err(ImageGenerationFailure::unknown(
            format!(
                "OpenAI provider failed to return the requested image count: received {} after requesting {}",
                parsed.images.len(),
                output_count
            ),
            provider_request_id,
        ));
    }
    let mut images = Vec::with_capacity(parsed.images.len());
    for (index, image) in parsed.images.into_iter().enumerate() {
        let encoded = image.data.trim();
        if encoded.len() > max_base64_len(MAX_IMAGE_BYTES) {
            return Err(ImageGenerationFailure::unknown(
                format!(
                    "OpenAI provider failed output validation: output {} exceeds the {} MB image limit",
                    index + 1,
                    MAX_IMAGE_BYTES / 1024 / 1024
                ),
                provider_request_id,
            ));
        }
        let bytes = BASE64_STANDARD.decode(encoded).map_err(|error| {
            ImageGenerationFailure::unknown(
                format!(
                    "OpenAI provider failed output validation for image {}: {error}",
                    index + 1
                ),
                provider_request_id.clone(),
            )
        })?;
        if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
            return Err(ImageGenerationFailure::unknown(
                format!(
                    "OpenAI provider failed output validation: output {} has an invalid encoded size",
                    index + 1
                ),
                provider_request_id,
            ));
        }
        images.push(bytes);
    }
    Ok(DecodedImages {
        images,
        provider_request_id,
    })
}

async fn publish(
    paths: &MediaRuntimePaths,
    decoded: DecodedImages,
    output_format: &str,
    transparent_background: bool,
    subject_cutout_model_priority: &[String],
) -> Result<GeneratedImageBatch, ImageGenerationFailure> {
    let provider_request_id = decoded.provider_request_id;
    let mut assets = Vec::with_capacity(decoded.images.len());
    for (index, bytes) in decoded.images.into_iter().enumerate() {
        let asset = publish_image(
            paths,
            bytes,
            output_format,
            index,
            transparent_background,
            subject_cutout_model_priority,
        )
        .await
        .map_err(|diagnostic| {
            ImageGenerationFailure::unknown(diagnostic, provider_request_id.clone())
        })?;
        assets.push(asset);
    }
    Ok(GeneratedImageBatch {
        assets,
        provider_request_id,
    })
}

fn kit_failure(failure: AiKitFailure) -> ImageGenerationFailure {
    let message = match failure.status {
        Some(status) => format!("{status}: {}", failure.message),
        None => failure.message,
    };
    let diagnostic = match failure.code.as_str() {
        "quota_exceeded" => format!("OpenAI provider quota exceeded: {message}"),
        "rate_limited" => format!("OpenAI provider rate limit reached: {message}"),
        _ if failure.uncertain => format!(
            "OpenAI request acceptance is unknown; retry could create a duplicate provider charge: {message}"
        ),
        _ => format!("OpenAI provider rejected the image request: {message}"),
    };
    if failure.uncertain {
        ImageGenerationFailure::unknown(diagnostic, failure.request_id)
    } else {
        ImageGenerationFailure::rejected(diagnostic, failure.request_id)
    }
}

fn billed_request(request: &GenerateMediaImagesRequest) -> BilledImageRequest<'_> {
    BilledImageRequest {
        model: OPENAI_IMAGE_MODEL,
        prompt: &request.prompt,
        n: request.output_count,
        size: image_size(&request.aspect_ratio),
        quality: image_quality(&request.model_policy),
        output_format: &request.output_format,
        background: "opaque",
    }
}

pub(crate) fn request_digest(request: &GenerateMediaImagesRequest) -> MediaResult<String> {
    let encoded = serde_json::to_vec(&json!({
        "providerRequest": billed_request(request),
        "subjectCutout": request.transparent_background,
        "subjectCutoutModelPriority": &request.subject_cutout_model_priority,
    }))
    .map_err(|error| format!("failed to canonicalize OpenAI image request: {error}"))?;
    Ok(format!("{:x}", Sha256::digest(encoded)))
}

pub(crate) fn edit_request_digest(plan: &RemoteImageEditFlowPlan) -> MediaResult<String> {
    let encoded = serde_json::to_vec(&json!({
        "providerRequest": billed_edit_digest(plan),
        "subjectCutoutModelPriority": &plan.subject_cutout_model_priority,
    }))
    .map_err(|error| format!("failed to canonicalize OpenAI image edit request: {error}"))?;
    Ok(format!("{:x}", Sha256::digest(encoded)))
}

fn billed_edit(plan: &RemoteImageEditFlowPlan) -> BilledImageRequest<'_> {
    BilledImageRequest {
        model: OPENAI_IMAGE_MODEL,
        prompt: &plan.provider_prompt,
        n: plan.output_count,
        size: image_size(&plan.aspect_ratio),
        quality: image_quality(&plan.model_policy),
        output_format: &plan.output_format,
        background: "opaque",
    }
}

fn billed_edit_digest(plan: &RemoteImageEditFlowPlan) -> BilledImageEditRequest<'_> {
    BilledImageEditRequest {
        request: billed_edit(plan),
        images: plan
            .sources
            .iter()
            .map(|source| BilledImageEditSource {
                upload_digest: &source.upload_digest,
                upload_byte_size: source.upload_byte_size,
            })
            .collect(),
    }
}

pub(crate) fn policy_snapshot() -> MediaProviderPolicySnapshot {
    MediaProviderPolicySnapshot {
        adapter_id: ADAPTER_ID.to_string(),
        adapter_version: ADAPTER_VERSION.to_string(),
        endpoint_version: ENDPOINT_VERSION.to_string(),
        region: "OpenAI-managed".to_string(),
        idempotency_mode: "none".to_string(),
        retry_policy: "The Images API does not document an idempotency key or request lookup for this operation. Possible acceptance is quarantined for explicit review and never resubmitted automatically.".to_string(),
        cancellation_semantics: "The synchronous Images API request cannot be cancelled after provider acceptance; a completed response is ingested immediately.".to_string(),
        input_retention_seconds: None,
        output_retention_seconds: None,
        output_visibility: "inline-base64-response".to_string(),
        public_links: false,
        no_store_requested: false,
        upload_asset_count: 0,
        upload_bytes: 0,
        contains_personal_data: false,
        remote_upload_allowed: true,
    }
}

pub(crate) fn edit_policy_snapshot(plan: &RemoteImageEditFlowPlan) -> MediaProviderPolicySnapshot {
    let mut policy = policy_snapshot();
    policy.upload_asset_count = plan.sources.len() as u32;
    policy.upload_bytes = plan.upload_bytes;
    policy
}

fn image_size(aspect_ratio: &str) -> &'static str {
    match aspect_ratio {
        "4:5" => "1024x1280",
        "16:9" => "1536x864",
        "9:16" => "864x1536",
        _ => "1024x1024",
    }
}

fn image_quality(model_policy: &str) -> &'static str {
    match model_policy {
        "fast" => "low",
        "quality" => "high",
        _ => "medium",
    }
}

fn max_base64_len(decoded_size: usize) -> usize {
    decoded_size.div_ceil(3).saturating_mul(4)
}

#[cfg(test)]
#[path = "provider_openai_tests.rs"]
mod tests;
