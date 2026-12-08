use std::path::Path;

use ort::editor::Model;

use super::{
    graph::{Dim, Dtype, Value},
    layers::Layers,
    network::{float_tensor, Network},
    runtime::Runtime,
    tiles::{starts, Blend, Planar},
    weights::Cache,
};

pub(crate) const LATENT_CHANNELS: usize = 32;
pub(crate) const SCALE: usize = 8;
const CHANNELS: [usize; 4] = [128, 256, 512, 512];
const GROUPS: usize = 32;
const EPSILON: f32 = 1e-6;
const BATCH_NORM_EPSILON: f32 = 1e-4;
const IMAGE_TILE: usize = 512;
const LATENT_TILE: usize = IMAGE_TILE / SCALE;
const IMAGE_OVERLAP: usize = 128;
const LATENT_OVERLAP: usize = IMAGE_OVERLAP / SCALE;

#[derive(Debug, Clone, Copy)]
pub(crate) struct Autoencoder {
    pub(crate) latent_channels: usize,
    pub(crate) quantized: bool,
    pub(crate) image_tile: usize,
}

impl Autoencoder {
    fn latent_tile(&self) -> usize {
        self.image_tile / SCALE
    }
}

const FLUX2: Autoencoder = Autoencoder {
    latent_channels: LATENT_CHANNELS,
    quantized: true,
    image_tile: IMAGE_TILE,
};

fn resnet(
    layers: &mut Layers,
    input: &Value,
    prefix: &str,
    inputs: usize,
    outputs: usize,
) -> Value {
    let hidden = layers.group_norm(input, &format!("{prefix}.norm1"), inputs, GROUPS, EPSILON);
    let hidden = layers.silu(&hidden);
    let hidden = layers.conv_same(&hidden, &format!("{prefix}.conv1"), inputs, outputs, 3);
    let hidden = layers.group_norm(
        &hidden,
        &format!("{prefix}.norm2"),
        outputs,
        GROUPS,
        EPSILON,
    );
    let hidden = layers.silu(&hidden);
    let hidden = layers.conv_same(&hidden, &format!("{prefix}.conv2"), outputs, outputs, 3);
    let shortcut = if inputs == outputs {
        input.clone()
    } else {
        layers.conv_same(
            input,
            &format!("{prefix}.conv_shortcut"),
            inputs,
            outputs,
            1,
        )
    };
    layers.graph.op("Add", &[&shortcut, &hidden], vec![])
}

fn attention(
    layers: &mut Layers,
    input: &Value,
    prefix: &str,
    channels: usize,
    side: usize,
) -> Value {
    let tokens = (side * side) as i64;
    let hidden = layers.group_norm(
        input,
        &format!("{prefix}.group_norm"),
        channels,
        GROUPS,
        EPSILON,
    );
    let hidden = layers.reshape(&hidden, &[1, channels as i64, tokens]);
    let hidden = layers.transpose(&hidden, &[0, 2, 1]);
    let hidden = layers.reshape(&hidden, &[1, 1, tokens, channels as i64]);
    let query = layers.linear(&hidden, &format!("{prefix}.to_q"), channels, channels);
    let key = layers.linear(&hidden, &format!("{prefix}.to_k"), channels, channels);
    let value = layers.linear(&hidden, &format!("{prefix}.to_v"), channels, channels);
    let attended = layers.attention(&query, &key, &value, None, channels);
    let attended = layers.linear(&attended, &format!("{prefix}.to_out.0"), channels, channels);
    let attended = layers.reshape(&attended, &[1, tokens, channels as i64]);
    let attended = layers.transpose(&attended, &[0, 2, 1]);
    let attended = layers.reshape(&attended, &[1, channels as i64, side as i64, side as i64]);
    layers.graph.op("Add", &[input, &attended], vec![])
}

fn middle(layers: &mut Layers, input: &Value, prefix: &str, side: usize) -> Value {
    let channels = CHANNELS[3];
    let hidden = resnet(
        layers,
        input,
        &format!("{prefix}.resnets.0"),
        channels,
        channels,
    );
    let hidden = attention(
        layers,
        &hidden,
        &format!("{prefix}.attentions.0"),
        channels,
        side,
    );
    resnet(
        layers,
        &hidden,
        &format!("{prefix}.resnets.1"),
        channels,
        channels,
    )
}

fn tail(layers: &mut Layers, input: &Value, prefix: &str, inputs: usize, outputs: usize) -> Value {
    let hidden = layers.group_norm(
        input,
        &format!("{prefix}.conv_norm_out"),
        inputs,
        GROUPS,
        EPSILON,
    );
    let hidden = layers.silu(&hidden);
    layers.conv_same(&hidden, &format!("{prefix}.conv_out"), inputs, outputs, 3)
}

fn finish(
    mut layers: Layers,
    output: &Value,
    name: &str,
    dims: &[i64],
) -> Result<(Model, Vec<String>), String> {
    let dims: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value)).collect();
    layers.graph.output(output, name, Dtype::Float32, &dims);
    Ok((layers.graph.build()?, layers.weights))
}

pub(crate) fn encoder_graph(autoencoder: Autoencoder) -> Result<(Model, Vec<String>), String> {
    let mut layers = Layers::new(Dtype::Float32);
    let latent_channels = autoencoder.latent_channels;
    let latent_tile = autoencoder.latent_tile();
    let side = autoencoder.image_tile as i64;
    let image = layers.graph.input(
        "image",
        Dtype::Float32,
        &[
            Dim::Fixed(1),
            Dim::Fixed(3),
            Dim::Fixed(side),
            Dim::Fixed(side),
        ],
    );
    let mut hidden = layers.conv_same(&image, "encoder.conv_in", 3, CHANNELS[0], 3);
    let mut inputs = CHANNELS[0];
    for (block, outputs) in CHANNELS.into_iter().enumerate() {
        for index in 0..2 {
            hidden = resnet(
                &mut layers,
                &hidden,
                &format!("encoder.down_blocks.{block}.resnets.{index}"),
                inputs,
                outputs,
            );
            inputs = outputs;
        }
        if block < CHANNELS.len() - 1 {
            hidden = layers.conv(
                &hidden,
                &format!("encoder.down_blocks.{block}.downsamplers.0.conv"),
                (outputs, outputs),
                3,
                2,
                [0, 0, 1, 1],
                1,
            );
        }
    }
    hidden = middle(&mut layers, &hidden, "encoder.mid_block", latent_tile);
    hidden = tail(
        &mut layers,
        &hidden,
        "encoder",
        CHANNELS[3],
        2 * latent_channels,
    );
    if autoencoder.quantized {
        hidden = layers.conv_same(
            &hidden,
            "quant_conv",
            2 * latent_channels,
            2 * latent_channels,
            1,
        );
    }
    let mean = layers.slice(&hidden, 1, 0, latent_channels as i64);
    finish(
        layers,
        &mean,
        "latents",
        &[
            1,
            latent_channels as i64,
            latent_tile as i64,
            latent_tile as i64,
        ],
    )
}

pub(crate) fn decoder_graph(autoencoder: Autoencoder) -> Result<(Model, Vec<String>), String> {
    let mut layers = Layers::new(Dtype::Float32);
    let latent_channels = autoencoder.latent_channels;
    let latent_tile = autoencoder.latent_tile();
    let side = latent_tile as i64;
    let mut hidden = layers.graph.input(
        "latents",
        Dtype::Float32,
        &[
            Dim::Fixed(1),
            Dim::Fixed(latent_channels as i64),
            Dim::Fixed(side),
            Dim::Fixed(side),
        ],
    );
    if autoencoder.quantized {
        hidden = layers.conv_same(
            &hidden,
            "post_quant_conv",
            latent_channels,
            latent_channels,
            1,
        );
    }
    let mut hidden = layers.conv_same(&hidden, "decoder.conv_in", latent_channels, CHANNELS[3], 3);
    hidden = middle(&mut layers, &hidden, "decoder.mid_block", latent_tile);
    let reversed: Vec<usize> = CHANNELS.iter().rev().copied().collect();
    let mut inputs = reversed[0];
    for (block, outputs) in reversed.iter().copied().enumerate() {
        for index in 0..3 {
            hidden = resnet(
                &mut layers,
                &hidden,
                &format!("decoder.up_blocks.{block}.resnets.{index}"),
                inputs,
                outputs,
            );
            inputs = outputs;
        }
        if block < reversed.len() - 1 {
            let side = (latent_tile << block) as i64;
            let channels = outputs as i64;
            let spread = layers.reshape(&hidden, &[1, channels, side, 1, side, 1]);
            let doubled = layers.graph.int64s(&[1, channels, side, 2, side, 2]);
            let spread = layers.graph.op("Expand", &[&spread, &doubled], vec![]);
            hidden = layers.reshape(&spread, &[1, channels, 2 * side, 2 * side]);
            hidden = layers.conv_same(
                &hidden,
                &format!("decoder.up_blocks.{block}.upsamplers.0.conv"),
                outputs,
                outputs,
                3,
            );
        }
    }
    let image = tail(&mut layers, &hidden, "decoder", CHANNELS[0], 3);
    let side = autoencoder.image_tile as i64;
    finish(layers, &image, "image", &[1, 3, side, side])
}

pub(crate) struct Vae {
    encoder: Network,
    decoder: Network,
    mean: Vec<f32>,
    deviation: Vec<f32>,
}

impl Vae {
    pub(crate) fn load(runtime: &Runtime, weights: &Path) -> Result<Self, String> {
        let mut cache = Cache::open(weights)?;
        let read = |cache: &mut Cache, name: &str| -> Result<Vec<f32>, String> {
            let bytes = cache.bytes(name)?;
            Ok(bytes
                .chunks_exact(4)
                .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
                .collect())
        };
        let mean = read(&mut cache, "bn.running_mean")?;
        let deviation = read(&mut cache, "bn.running_var")?
            .into_iter()
            .map(|variance| (variance + BATCH_NORM_EPSILON).sqrt())
            .collect();
        let (model, names) = encoder_graph(FLUX2)?;
        let encoder = Network::load(runtime, model, &names, &mut cache)?;
        let (model, names) = decoder_graph(FLUX2)?;
        let decoder = Network::load(runtime, model, &names, &mut cache)?;
        Ok(Self {
            encoder,
            decoder,
            mean,
            deviation,
        })
    }

    pub(crate) fn encode_tile(&mut self, image: &Planar) -> Result<Planar, String> {
        let input = float_tensor(&[1, 3, IMAGE_TILE, IMAGE_TILE], &image.data)?;
        let data = self
            .encoder
            .run(&[("image", input)], &["latents"])?
            .remove(0);
        Ok(Planar {
            channels: LATENT_CHANNELS,
            height: LATENT_TILE,
            width: LATENT_TILE,
            data,
        })
    }

    pub(crate) fn decode_tile(&mut self, latents: &Planar) -> Result<Planar, String> {
        let input = float_tensor(
            &[1, LATENT_CHANNELS, LATENT_TILE, LATENT_TILE],
            &latents.data,
        )?;
        let data = self
            .decoder
            .run(&[("latents", input)], &["image"])?
            .remove(0);
        Ok(Planar {
            channels: 3,
            height: IMAGE_TILE,
            width: IMAGE_TILE,
            data,
        })
    }

    pub(crate) fn encode(
        &mut self,
        image: &Planar,
        progress: &mut dyn FnMut(),
    ) -> Result<Planar, String> {
        let height = image.height.div_ceil(2 * SCALE) * 2;
        let width = image.width.div_ceil(2 * SCALE) * 2;
        let mut blend = Blend::new(LATENT_CHANNELS, height, width, LATENT_OVERLAP);
        for top in starts(height * SCALE, IMAGE_TILE, IMAGE_OVERLAP) {
            for left in starts(width * SCALE, IMAGE_TILE, IMAGE_OVERLAP) {
                let tile = self.encode_tile(&image.window(top, left, IMAGE_TILE, IMAGE_TILE))?;
                blend.add(&tile, top / SCALE, left / SCALE);
                progress();
            }
        }
        Ok(blend.finish())
    }

    pub(crate) fn decode(
        &mut self,
        latents: &Planar,
        progress: &mut dyn FnMut(),
    ) -> Result<Planar, String> {
        let mut blend = Blend::new(
            3,
            latents.height * SCALE,
            latents.width * SCALE,
            IMAGE_OVERLAP,
        );
        for top in starts(latents.height, LATENT_TILE, LATENT_OVERLAP) {
            for left in starts(latents.width, LATENT_TILE, LATENT_OVERLAP) {
                let tile =
                    self.decode_tile(&latents.window(top, left, LATENT_TILE, LATENT_TILE))?;
                blend.add(&tile, top * SCALE, left * SCALE);
                progress();
            }
        }
        Ok(blend.finish())
    }

    fn statistic(&self, channel: usize, y: usize, x: usize) -> usize {
        channel * 4 + (y % 2) * 2 + x % 2
    }

    pub(crate) fn normalize(&self, latents: &mut Planar) {
        self.map(latents, |value, mean, deviation| (value - mean) / deviation);
    }

    pub(crate) fn denormalize(&self, latents: &mut Planar) {
        self.map(latents, |value, mean, deviation| value * deviation + mean);
    }

    fn map(&self, latents: &mut Planar, transform: impl Fn(f32, f32, f32) -> f32) {
        let (height, width) = (latents.height, latents.width);
        for channel in 0..latents.channels {
            for y in 0..height {
                for x in 0..width {
                    let statistic = self.statistic(channel, y, x);
                    let index = (channel * height + y) * width + x;
                    latents.data[index] = transform(
                        latents.data[index],
                        self.mean[statistic],
                        self.deviation[statistic],
                    );
                }
            }
        }
    }
}
