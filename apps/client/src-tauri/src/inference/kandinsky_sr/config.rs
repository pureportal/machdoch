use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Config {
    pub(crate) in_visual_dim: usize,
    pub(crate) out_visual_dim: usize,
    pub(crate) time_dim: usize,
    pub(crate) model_dim: usize,
    pub(crate) ff_dim: usize,
    pub(crate) num_visual_blocks: usize,
    pub(crate) axes_dims: [usize; 3],
    pub(crate) patch_size: [usize; 3],
    pub(crate) baked_timesteps: Vec<f32>,
    #[serde(rename = "baked_latent_size")]
    pub(crate) latent_side: usize,
    pub(crate) visual_cond: bool,
    pub(crate) baked_visual_modulation: bool,
}

impl Config {
    pub(crate) fn read(path: &Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path)
            .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
        let config: Self = serde_json::from_str(&text)
            .map_err(|error| format!("The ImageSR configuration is invalid: {error}"))?;
        if config.visual_cond
            || !config.baked_visual_modulation
            || config.patch_size != [1, 2, 2]
            || config.in_visual_dim != config.out_visual_dim
            || config.model_dim % config.head_dim() != 0
        {
            return Err("This ImageSR transformer layout is not supported".to_string());
        }
        Ok(config)
    }

    pub(crate) fn head_dim(&self) -> usize {
        self.axes_dims.iter().sum()
    }

    pub(crate) fn heads(&self) -> usize {
        self.model_dim / self.head_dim()
    }

    pub(crate) fn token_side(&self) -> usize {
        self.latent_side / 2
    }

    pub(crate) fn tokens(&self) -> usize {
        self.token_side() * self.token_side()
    }

    pub(crate) fn patch_features(&self) -> usize {
        4 * self.in_visual_dim
    }

    pub(crate) fn timesteps(&self) -> usize {
        self.baked_timesteps.len()
    }

    pub(crate) fn timestep_index(&self, strength: f32) -> Result<usize, String> {
        self.baked_timesteps
            .iter()
            .position(|value| (value - strength).abs() <= 1e-6)
            .ok_or_else(|| format!("The ImageSR model has no step for strength {strength}"))
    }
}
