use std::path::Path;

use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct RopeScaling {
    pub(crate) alpha: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Config {
    pub(crate) hidden_size: usize,
    pub(crate) num_hidden_layers: usize,
    pub(crate) num_attention_heads: usize,
    pub(crate) num_key_value_heads: usize,
    pub(crate) head_dim: usize,
    pub(crate) intermediate_size: usize,
    pub(crate) vocab_size: usize,
    pub(crate) rms_norm_eps: f32,
    pub(crate) rope_theta: f64,
    pub(crate) rope_scaling: RopeScaling,
    pub(crate) eos_token_id: u32,
    pub(crate) tie_word_embeddings: bool,
}

impl Config {
    pub(crate) fn read(directory: &Path) -> Result<Self, String> {
        let bytes = std::fs::read(directory.join("config.json"))
            .map_err(|error| format!("Could not read the model configuration: {error}"))?;
        let config: Self = serde_json::from_slice(&bytes)
            .map_err(|error| format!("The model configuration is invalid: {error}"))?;
        if !config.tie_word_embeddings {
            return Err("This Hy-MT3 variant is not supported".to_string());
        }
        Ok(config)
    }

    pub(crate) fn query_width(&self) -> usize {
        self.num_attention_heads * self.head_dim
    }

    pub(crate) fn key_width(&self) -> usize {
        self.num_key_value_heads * self.head_dim
    }

    pub(crate) fn parameters(&self) -> u64 {
        let attention = self.hidden_size * (self.query_width() + 2 * self.key_width())
            + self.query_width() * self.hidden_size;
        let mlp = 3 * self.hidden_size * self.intermediate_size;
        ((attention + mlp) * self.num_hidden_layers + self.vocab_size * self.hidden_size) as u64
    }

    pub(crate) fn rope_base(&self) -> f64 {
        let dim = self.head_dim as f64;
        self.rope_theta * self.rope_scaling.alpha.powf(dim / (dim - 2.0))
    }

    pub(crate) fn rotary_tables(&self, positions: usize) -> (Vec<f32>, Vec<f32>) {
        let half = self.head_dim / 2;
        let base = self.rope_base();
        let mut cos = Vec::with_capacity(positions * half);
        let mut sin = Vec::with_capacity(positions * half);
        for position in 0..positions {
            for index in 0..half {
                let inverse = 1.0 / base.powf((2 * index) as f64 / self.head_dim as f64) as f32;
                let angle = position as f32 * inverse;
                cos.push(angle.cos());
                sin.push(angle.sin());
            }
        }
        (cos, sin)
    }
}
