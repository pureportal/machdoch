use serde::{Deserialize, Serialize};

use crate::inference::weights::SafeTensors;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Config {
    pub(crate) width: usize,
    pub(crate) depth: usize,
    pub(crate) head_dim: usize,
    pub(crate) mlp_hidden: usize,
    pub(crate) condition_dim: usize,
    pub(crate) source_encoder_width: usize,
    pub(crate) source_encoder_blocks: usize,
    #[serde(default)]
    pub(crate) residual_std: Vec<f32>,
}

impl Config {
    pub(crate) fn from_weights(weights: &SafeTensors, latent_space: &str) -> Result<Self, String> {
        if weights
            .metadata
            .get("steppe.latent_space")
            .map(String::as_str)
            != Some(latent_space)
            || weights.metadata.get("steppe.kind").map(String::as_str) != Some("single_step")
        {
            return Err(format!(
                "The Steppe weights are not a {latent_space} single-step model"
            ));
        }
        let config = weights
            .metadata
            .get("steppe.model_config")
            .ok_or("The Steppe weights have no model configuration")?;
        serde_json::from_str(config)
            .map_err(|error| format!("The Steppe model configuration is invalid: {error}"))
    }
}
