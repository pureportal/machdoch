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
    pub(crate) rope_scale: [f32; 3],
    pub(crate) nabla_threshold: f32,
    pub(crate) nabla_window: [usize; 3],
}

#[derive(Deserialize)]
struct Nabla {
    #[serde(rename = "P")]
    threshold: f32,
    #[serde(rename = "wT")]
    window_time: usize,
    #[serde(rename = "wH")]
    window_height: usize,
    #[serde(rename = "wW")]
    window_width: usize,
}

#[derive(Deserialize)]
struct AttentionParams {
    #[serde(rename = "512")]
    sparse: Nabla,
}

#[derive(Deserialize)]
struct ScaleFactor {
    #[serde(rename = "512")]
    sparse: [f32; 3],
}

#[derive(Deserialize)]
struct SrParams {
    scale_factor: ScaleFactor,
}

#[derive(Deserialize)]
struct Upstream {
    in_visual_dim: usize,
    out_visual_dim: usize,
    time_dim: usize,
    model_dim: usize,
    ff_dim: usize,
    num_visual_blocks: usize,
    axes_dims: [usize; 3],
    patch_size: [usize; 3],
    visual_cond: bool,
    use_text: bool,
    attention_params: AttentionParams,
    sr_params: SrParams,
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    serde_json::from_str(&text).map_err(|error| format!("{} is invalid: {error}", path.display()))
}

impl Config {
    pub(crate) fn read(path: &Path) -> Result<Self, String> {
        let upstream: Upstream = read_json(path)?;
        let head_dim: usize = upstream.axes_dims.iter().sum();
        if upstream.patch_size != [1, 1, 1]
            || !upstream.visual_cond
            || upstream.use_text
            || upstream.model_dim % head_dim != 0
            || upstream.out_visual_dim % upstream.in_visual_dim != 0
        {
            return Err("This Kandinsky VSR transformer layout is not supported".to_string());
        }
        let nabla = upstream.attention_params.sparse;
        Ok(Self {
            in_visual_dim: upstream.in_visual_dim,
            out_visual_dim: upstream.out_visual_dim,
            time_dim: upstream.time_dim,
            model_dim: upstream.model_dim,
            ff_dim: upstream.ff_dim,
            num_visual_blocks: upstream.num_visual_blocks,
            axes_dims: upstream.axes_dims,
            rope_scale: upstream.sr_params.scale_factor.sparse,
            nabla_threshold: nabla.threshold,
            nabla_window: [nabla.window_time, nabla.window_height, nabla.window_width],
        })
    }

    pub(crate) fn head_dim(&self) -> usize {
        self.axes_dims.iter().sum()
    }

    pub(crate) fn heads(&self) -> usize {
        self.model_dim / self.head_dim()
    }

    pub(crate) fn input_features(&self) -> usize {
        2 * self.in_visual_dim + 1
    }

    pub(crate) fn grid(&self) -> usize {
        self.out_visual_dim / self.in_visual_dim
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Schedule {
    pub(crate) num_train_timesteps: usize,
    pub(crate) shift: f32,
    pub(crate) n_grid: usize,
    pub(crate) eps: f32,
    pub(crate) final_step_size_scale: f32,
    pub(crate) num_policy_substeps: usize,
    pub(crate) nfe: usize,
}

impl Schedule {
    pub(crate) fn read(path: &Path) -> Result<Self, String> {
        let schedule: Self = read_json(path)?;
        if schedule.n_grid < 2 || schedule.nfe < 1 || schedule.eps <= 0.0 {
            return Err("The Kandinsky VSR schedule is not supported".to_string());
        }
        Ok(schedule)
    }
}

#[derive(Deserialize)]
struct UpstreamVae {
    scaling_factor: f32,
    spatial_factor: usize,
    temporal_factor: usize,
    z_channels: usize,
    ch: usize,
    ch_mult: Vec<f32>,
    decoder_ch: usize,
    decoder_ch_mult: Vec<f32>,
    num_res_blocks: usize,
    temporal_compress_start_level: usize,
}

pub(crate) fn read_vae_scaling(path: &Path) -> Result<f32, String> {
    let vae: UpstreamVae = read_json(path)?;
    let widths = |base: usize, multipliers: &[f32]| -> Vec<usize> {
        multipliers
            .iter()
            .map(|multiplier| (base as f32 * multiplier) as usize)
            .collect()
    };
    if vae.spatial_factor != 16
        || vae.temporal_factor != 4
        || vae.z_channels != super::vae::LATENT_CHANNELS
        || widths(vae.ch, &vae.ch_mult) != super::vae::ENCODER_WIDTHS
        || widths(vae.decoder_ch, &vae.decoder_ch_mult) != super::vae::DECODER_WIDTHS
        || vae.num_res_blocks != 2
        || vae.temporal_compress_start_level != 1
    {
        return Err("This Kandinsky VSR VAE layout is not supported".to_string());
    }
    Ok(vae.scaling_factor)
}
