use super::{
    flow::{MediaFlowDocument, MediaFlowNode},
    MediaResult,
};
use serde_json::Value;

pub(crate) fn validate_node(node: &MediaFlowNode) -> MediaResult<()> {
    let keys: &[&str] = match node.r#type.as_str() {
        "operation.video-sequence" | "operation.video-audio" => &["audioStartSeconds"],
        "operation.lip-sync" => &[
            "modelPath",
            "audioStartSeconds",
            "cropShift",
            "batchSize",
            "seed",
        ],
        "operation.image-mask" => &["channel", "invert"],
        "operation.mask-composite" => &["operation"],
        "operation.canny" => &["lowThreshold", "highThreshold"],
        "operation.depth-map" | "operation.video-cutout" => &[],
        "operation.edit-video" => &["numInferenceSteps", "seed"],
        "operation.controlnet" => &["kind", "strength", "start", "end"],
        "operation.visual-check" => &[
            "criteria",
            "modelPath",
            "maxPixels",
            "maxTokens",
            "reviewPasses",
            "compareReference",
        ],
        "operation.prepare-mask" => &["editMask", "grow", "feather", "region", "boundaryWidth"],
        "operation.segment" => &[
            "query",
            "selection",
            "invert",
            "modelPath",
            "grow",
            "feather",
        ],
        "operation.upscale" => &[
            "modelPath",
            "sizeMode",
            "scale",
            "minWidth",
            "minHeight",
            "minLongEdge",
            "minShortEdge",
            "tileMode",
            "tileSize",
            "tileFactor",
            "creativity",
        ],
        "operation.upscale-video" => &[
            "modelPath",
            "sizeMode",
            "scale",
            "minWidth",
            "minHeight",
            "minLongEdge",
            "minShortEdge",
            "tileMode",
            "tileSize",
            "tileFactor",
            "frameRate",
        ],
        "task.generate-prompt" => &["instructions", "modelPath", "maxTokens"],
        "control.repeat" => &[
            "startNodeId",
            "maxIterations",
            "seedStep",
            "feedback",
            "inputMode",
            "stopOnRepeatedImage",
        ],
        _ => return Err("Unknown workflow node".into()),
    };
    if node.config.keys().any(|key| !keys.contains(&key.as_str())) {
        return Err(format!("{} has an unknown setting", node.label));
    }
    for key in keys {
        if matches!(
            *key,
            "inputMode"
                | "editMask"
                | "reviewPasses"
                | "compareReference"
                | "region"
                | "boundaryWidth"
                | "stopOnRepeatedImage"
        ) && !node.config.contains_key(*key)
        {
            continue;
        }
        let value = node
            .config
            .get(*key)
            .ok_or_else(|| format!("{} requires {key}", node.label))?;
        let valid = match *key {
            "audioStartSeconds" => in_range(value, 0.0, 86400.0, false),
            "cropShift" => in_range(value, -64.0, 64.0, true),
            "batchSize" => in_range(value, 1.0, 8.0, true),
            "seed" => in_range(value, 0.0, 4294967295.0, true),
            "numInferenceSteps" => in_range(value, 10.0, 60.0, true),
            "channel" => value.as_str().is_some_and(|channel| {
                ["alpha", "luminance", "red", "green", "blue"].contains(&channel)
            }),
            "operation" => value
                .as_str()
                .is_some_and(|operation| ["add", "subtract", "multiply"].contains(&operation)),
            "kind" => value
                .as_str()
                .is_some_and(|kind| ["canny", "depth"].contains(&kind)),
            "lowThreshold" => in_range(value, 0.0, 254.0, true),
            "highThreshold" => in_range(value, 1.0, 255.0, true),
            "strength" => in_range(value, 0.0, 2.0, false),
            "start" | "end" => in_range(value, 0.0, 1.0, false),
            "editMask" => {
                value.is_null()
                    || serde_json::from_value::<super::MediaImageMask>(value.clone()).is_ok_and(
                        |mut mask| super::normalize_media_image_mask(&mut mask, None).is_ok(),
                    )
            }
            "criteria" => value.as_str().is_some_and(|v| v.chars().count() <= 4000),
            "inputMode" => value
                .as_str()
                .is_some_and(|v| ["original", "previous"].contains(&v)),
            "modelPath" => value
                .as_str()
                .is_some_and(|v| v.len() <= 2048 && !v.contains(['\0', '\n', '\r'])),
            "instructions" => value
                .as_str()
                .is_some_and(|v| !v.trim().is_empty() && v.chars().count() <= 4000),
            "query" | "startNodeId" => value.as_str().is_some_and(|v| v.len() <= 256),
            "selection" => value
                .as_str()
                .is_some_and(|v| ["all", "largest"].contains(&v)),
            "scale" => in_range(value, 1.0, 8.0, false),
            "sizeMode" => value
                .as_str()
                .is_some_and(|v| ["scale", "dimensions", "edges", "short-edge"].contains(&v)),
            "minWidth" | "minHeight" | "minLongEdge" | "minShortEdge" => {
                in_range(value, 0.0, 16384.0, true)
            }
            "tileMode" => value
                .as_str()
                .is_some_and(|v| ["automatic", "manual", "factor", "full"].contains(&v)),
            "tileFactor" => in_range(value, 2.0, 16.0, true),
            "frameRate" => in_range(value, 1.0, 2.0, true),
            "creativity" => in_range(value, 0.0, 8.0, true),
            "region" => value
                .as_str()
                .is_some_and(|v| ["selection", "surroundings", "boundary"].contains(&v)),
            "invert" | "feedback" | "stopOnRepeatedImage" | "compareReference" => {
                value.is_boolean()
            }
            "grow" => in_range(value, -64.0, 64.0, true),
            "feather" => in_range(value, 0.0, 32.0, true),
            "boundaryWidth" => in_range(value, 1.0, 64.0, true),
            "reviewPasses" => in_range(value, 1.0, 3.0, true),
            "tileSize" => in_range(value, 32.0, 2048.0, true),
            "maxTokens" if node.r#type == "operation.visual-check" => {
                in_range(value, 128.0, 2048.0, true)
            }
            "maxTokens" => in_range(value, 32.0, 1024.0, true),
            "maxPixels" => in_range(value, 65536.0, 2097152.0, true),
            "maxIterations" => in_range(value, 1.0, 20.0, true),
            "seedStep" => in_range(value, 1.0, 1000000.0, true),
            _ => false,
        };
        if !valid {
            return Err(format!("{} has an invalid {key}", node.label));
        }
    }
    if matches!(
        node.r#type.as_str(),
        "operation.upscale" | "operation.upscale-video"
    ) {
        let config = &node.config;
        let positive = |key: &str| config[key].as_f64().is_some_and(|value| value > 0.0);
        let has_minimum = match config["sizeMode"].as_str() {
            Some("dimensions") => positive("minWidth") || positive("minHeight"),
            Some("edges") => positive("minLongEdge") || positive("minShortEdge"),
            Some("short-edge") => positive("minShortEdge"),
            _ => true,
        };
        if !has_minimum {
            return Err("Enter at least one minimum size.".into());
        }
    }
    if node.r#type == "operation.canny"
        && node.config["lowThreshold"].as_f64() >= node.config["highThreshold"].as_f64()
    {
        return Err("Low threshold must be below High threshold.".into());
    }
    if node.r#type == "operation.controlnet"
        && node.config["start"].as_f64() >= node.config["end"].as_f64()
    {
        return Err("ControlNet Start must be before End.".into());
    }
    Ok(())
}

pub(crate) fn in_range(value: &Value, min: f64, max: f64, integer: bool) -> bool {
    value
        .as_f64()
        .is_some_and(|v| v.is_finite() && v >= min && v <= max && (!integer || v.fract() == 0.0))
}

pub(crate) fn descendants(
    flow: &MediaFlowDocument,
    start: &str,
) -> std::collections::HashSet<String> {
    let mut found = std::collections::HashSet::from([start.to_string()]);
    for _ in 0..flow.nodes.len() {
        let size = found.len();
        for edge in &flow.edges {
            if found.contains(&edge.from_node_id) {
                found.insert(edge.to_node_id.clone());
            }
        }
        if size == found.len() {
            break;
        }
    }
    found
}
