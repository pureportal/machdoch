use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RopeParameters {
    pub(crate) rope_theta: f64,
    pub(crate) partial_rotary_factor: f64,
    pub(crate) mrope_section: [usize; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct TextConfig {
    pub(crate) hidden_size: usize,
    pub(crate) num_hidden_layers: usize,
    pub(crate) layer_types: Vec<String>,
    pub(crate) intermediate_size: usize,
    pub(crate) num_attention_heads: usize,
    pub(crate) num_key_value_heads: usize,
    pub(crate) head_dim: usize,
    pub(crate) linear_num_key_heads: usize,
    pub(crate) linear_num_value_heads: usize,
    pub(crate) linear_key_head_dim: usize,
    pub(crate) linear_value_head_dim: usize,
    pub(crate) linear_conv_kernel_dim: usize,
    pub(crate) rms_norm_eps: f32,
    pub(crate) rope_parameters: RopeParameters,
    pub(crate) vocab_size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct VisionConfig {
    pub(crate) depth: usize,
    pub(crate) hidden_size: usize,
    pub(crate) intermediate_size: usize,
    pub(crate) num_heads: usize,
    pub(crate) out_hidden_size: usize,
    pub(crate) patch_size: usize,
    pub(crate) spatial_merge_size: usize,
    pub(crate) temporal_patch_size: usize,
    pub(crate) num_position_embeddings: usize,
    pub(crate) in_channels: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Config {
    pub(crate) text_config: TextConfig,
    pub(crate) vision_config: VisionConfig,
    pub(crate) image_token_id: u32,
    pub(crate) head_dims: Vec<usize>,
}

impl Config {
    pub(crate) fn read(directory: &Path) -> Result<Self, String> {
        let bytes = std::fs::read(directory.join("config.json"))
            .map_err(|error| format!("Could not read the model configuration: {error}"))?;
        let config: Self = serde_json::from_slice(&bytes)
            .map_err(|error| format!("The model configuration is invalid: {error}"))?;
        let text = &config.text_config;
        if text.layer_types.len() != text.num_hidden_layers
            || text
                .layer_types
                .iter()
                .any(|kind| kind != "linear_attention" && kind != "full_attention")
            || text.linear_num_value_heads % text.linear_num_key_heads != 0
            || text.linear_key_head_dim != text.linear_value_head_dim
            || text.num_attention_heads % text.num_key_value_heads != 0
            || !config.head_dims.contains(&super::VECTOR_WIDTH)
        {
            return Err("This OmniEVIE variant is not supported".to_string());
        }
        Ok(config)
    }

    pub(crate) fn rotary_width(&self) -> usize {
        let text = &self.text_config;
        (text.head_dim as f64 * text.rope_parameters.partial_rotary_factor) as usize
    }

    pub(crate) fn patch_width(&self) -> usize {
        let vision = &self.vision_config;
        vision.in_channels * vision.temporal_patch_size * vision.patch_size * vision.patch_size
    }
}
