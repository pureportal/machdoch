use ort::editor::Model;

use super::config::Config;
use crate::inference::{
    graph::{int, string, Dim, Dtype, Value},
    layers::Layers,
};

pub(crate) const LATENT_CHANNELS: usize = 32;
pub(crate) const FREQUENCY_DIM: usize = 256;
pub(crate) const SOURCE_TILE: usize = 64;
pub(crate) const TARGET_TILE: usize = 2 * SOURCE_TILE;
const WINDOW: usize = 8;
const SHIFT: i64 = (WINDOW / 2) as i64;
pub(super) const EPSILON: f32 = 1e-6;
pub(super) const CONDITION_EPSILON: f32 = 0.0078125;
const MASKED: f32 = -30000.0;

pub(super) fn group_count(channels: usize) -> usize {
    let mut groups = channels.min(32);
    while channels % groups != 0 {
        groups -= 1;
    }
    groups
}

fn relative_index() -> Vec<i64> {
    let span = (2 * WINDOW - 1) as i64;
    let coordinates: Vec<(i64, i64)> = (0..WINDOW * WINDOW)
        .map(|index| ((index / WINDOW) as i64, (index % WINDOW) as i64))
        .collect();
    let mut index = Vec::with_capacity(coordinates.len() * coordinates.len());
    for (row_a, column_a) in &coordinates {
        for (row_b, column_b) in &coordinates {
            index.push(
                (row_a - row_b + WINDOW as i64 - 1) * span
                    + (column_a - column_b + WINDOW as i64 - 1),
            );
        }
    }
    index
}

fn region(position: usize, length: usize) -> usize {
    if position < length - WINDOW {
        0
    } else if position < length - SHIFT as usize {
        1
    } else {
        2
    }
}

fn shifted_mask(side: usize) -> Vec<f32> {
    let windows = side / WINDOW;
    let tokens = WINDOW * WINDOW;
    let mut mask = Vec::with_capacity(windows * windows * tokens * tokens);
    for window_row in 0..windows {
        for window_column in 0..windows {
            let labels: Vec<usize> = (0..tokens)
                .map(|token| {
                    let y = window_row * WINDOW + token / WINDOW;
                    let x = window_column * WINDOW + token % WINDOW;
                    region(y, side) * 3 + region(x, side)
                })
                .collect();
            for a in &labels {
                for b in &labels {
                    mask.push(if a == b { 0.0 } else { MASKED });
                }
            }
        }
    }
    mask
}

pub(super) struct Builder<'a> {
    pub(super) layers: Layers,
    pub(super) config: &'a Config,
    pub(super) frames: usize,
    pub(super) side: usize,
}

impl Builder<'_> {
    pub(super) fn projection(&mut self, input: &Value, prefix: &str) -> Value {
        let dim = self.config.condition_dim;
        let hidden = self
            .layers
            .linear(input, &format!("{prefix}.0"), FREQUENCY_DIM, dim);
        let hidden = self.layers.silu(&hidden);
        self.layers
            .linear(&hidden, &format!("{prefix}.2"), dim, dim)
    }

    pub(super) fn residual_block(&mut self, input: &Value, prefix: &str, channels: usize) -> Value {
        let groups = group_count(channels);
        let hidden = self.layers.group_norm(
            input,
            &format!("{prefix}.norm_first"),
            channels,
            groups,
            EPSILON,
        );
        let hidden = self.layers.silu(&hidden);
        let hidden = self.layers.conv_same(
            &hidden,
            &format!("{prefix}.conv_first"),
            channels,
            channels,
            3,
        );
        let hidden = self.layers.group_norm(
            &hidden,
            &format!("{prefix}.norm_second"),
            channels,
            groups,
            EPSILON,
        );
        let hidden = self.layers.silu(&hidden);
        let hidden = self.layers.conv_same(
            &hidden,
            &format!("{prefix}.conv_second"),
            channels,
            channels,
            3,
        );
        self.layers.graph.op("Add", &[input, &hidden], vec![])
    }

    fn source_encoder(&mut self, source: &Value) -> Value {
        let width = self.config.source_encoder_width;
        let mut features = self.layers.conv_same(
            source,
            "source_encoder.input_conv",
            LATENT_CHANNELS,
            width,
            3,
        );
        for index in 0..self.config.source_encoder_blocks {
            features =
                self.residual_block(&features, &format!("source_encoder.blocks.{index}"), width);
        }
        let features = self.layers.group_norm(
            &features,
            "source_encoder.upsample_norm",
            width,
            group_count(width),
            EPSILON,
        );
        let features = self.layers.silu(&features);
        let features =
            self.layers
                .conv_same(&features, "source_encoder.upsample", width, 4 * width, 3);
        let features = self.layers.graph.op(
            "DepthToSpace",
            &[&features],
            vec![int("blocksize", 2), string("mode", "CRD")],
        );
        self.layers.conv_same(
            &features,
            "source_encoder.output",
            width,
            self.config.width,
            1,
        )
    }

    pub(super) fn modulate(&mut self, normalized: &Value, shift: &Value, scale: &Value) -> Value {
        let one = self.layers.graph.scalar(1.0, Dtype::Float16);
        let factor = self.layers.graph.op("Add", &[scale, &one], vec![]);
        let scaled = self.layers.graph.op("Mul", &[normalized, &factor], vec![]);
        self.layers.graph.op("Add", &[&scaled, shift], vec![])
    }

    pub(super) fn chunks(&mut self, condition: &Value, prefix: &str, count: usize) -> Vec<Value> {
        let dim = self.config.width as i64;
        let activated = self.layers.silu(condition);
        let modulation = self.layers.linear(
            &activated,
            prefix,
            self.config.condition_dim,
            count * self.config.width,
        );
        let modulation = self
            .layers
            .reshape(&modulation, &[1, 1, 1, count as i64 * dim]);
        (0..count as i64)
            .map(|index| {
                self.layers
                    .slice(&modulation, 3, index * dim, (index + 1) * dim)
            })
            .collect()
    }

    pub(super) fn attention(
        &mut self,
        tokens: &Value,
        prefix: &str,
        names: (&str, &str),
        shifted: bool,
        bias: &Value,
    ) -> Value {
        let dim = self.config.width as i64;
        let head_dim = self.config.head_dim as i64;
        let heads = dim / head_dim;
        let frames = self.frames as i64;
        let side = self.side as i64;
        let rows = side / WINDOW as i64;
        let windows = frames * rows * rows;
        let window_tokens = (WINDOW * WINDOW) as i64;
        let tokens = if shifted {
            self.layers.roll(tokens, -SHIFT, [1, 2], [side, side])
        } else {
            tokens.clone()
        };
        let qkv = self.layers.linear(
            &tokens,
            &format!("{prefix}.{}", names.0),
            self.config.width,
            3 * self.config.width,
        );
        let qkv = self.layers.reshape(
            &qkv,
            &[frames, rows, WINDOW as i64, rows, WINDOW as i64, 3 * dim],
        );
        let qkv = self.layers.transpose(&qkv, &[0, 1, 3, 2, 4, 5]);
        let qkv = self
            .layers
            .reshape(&qkv, &[windows, window_tokens, 3, heads, head_dim]);
        let qkv = self.layers.transpose(&qkv, &[2, 0, 3, 1, 4]);
        let mut parts = (0..3)
            .map(|index| {
                let part = self.layers.slice(&qkv, 0, index, index + 1);
                self.layers
                    .reshape(&part, &[windows, heads, window_tokens, head_dim])
            })
            .collect::<Vec<_>>();
        let value = parts.pop().unwrap();
        let key = parts.pop().unwrap();
        let query = parts.pop().unwrap();
        let query = self.layers.rms_norm(
            &query,
            Some(&format!("{prefix}.query_norm.weight")),
            head_dim as usize,
            EPSILON,
        );
        let key = self.layers.rms_norm(
            &key,
            Some(&format!("{prefix}.key_norm.weight")),
            head_dim as usize,
            EPSILON,
        );
        let attended = self
            .layers
            .attention(&query, &key, &value, Some(bias), head_dim as usize);
        let attended = self.layers.transpose(&attended, &[0, 2, 1, 3]);
        let attended = self.layers.reshape(
            &attended,
            &[frames, rows, rows, WINDOW as i64, WINDOW as i64, dim],
        );
        let attended = self.layers.transpose(&attended, &[0, 1, 3, 2, 4, 5]);
        let attended = self.layers.reshape(&attended, &[frames, side, side, dim]);
        let attended = self.layers.linear(
            &attended,
            &format!("{prefix}.{}", names.1),
            self.config.width,
            self.config.width,
        );
        if shifted {
            self.layers.roll(&attended, SHIFT, [1, 2], [side, side])
        } else {
            attended
        }
    }

    pub(super) fn feed_forward(&mut self, tokens: &Value, prefix: &str) -> Value {
        let hidden_width = self.config.mlp_hidden;
        let hidden = self.layers.linear(
            tokens,
            &format!("{prefix}.feed_forward_input"),
            self.config.width,
            hidden_width,
        );
        let hidden = self.layers.transpose(&hidden, &[0, 3, 1, 2]);
        let hidden = self.layers.conv(
            &hidden,
            &format!("{prefix}.feed_forward_conv"),
            (hidden_width, hidden_width),
            3,
            1,
            [1; 4],
            hidden_width,
        );
        let hidden = self.layers.transpose(&hidden, &[0, 2, 3, 1]);
        let hidden = self.layers.gelu_tanh(&hidden);
        self.layers.linear(
            &hidden,
            &format!("{prefix}.feed_forward_output"),
            hidden_width,
            self.config.width,
        )
    }

    fn block(
        &mut self,
        tokens: &Value,
        condition: &Value,
        index: usize,
        biases: &(Value, Value),
    ) -> Value {
        let prefix = format!("blocks.{index}");
        let shifted = index % 2 == 1;
        let chunks = self.chunks(condition, &format!("{prefix}.modulation.1"), 6);
        let normalized = self.layers.layer_norm(tokens, self.config.width, EPSILON);
        let modulated = self.modulate(&normalized, &chunks[0], &chunks[1]);
        let bias = if shifted { &biases.1 } else { &biases.0 };
        let attended = self.attention(
            &modulated,
            &prefix,
            ("qkv", "attention_output"),
            shifted,
            bias,
        );
        let gated = self
            .layers
            .graph
            .op("Mul", &[&chunks[2], &attended], vec![]);
        let tokens = self.layers.graph.op("Add", &[tokens, &gated], vec![]);
        let normalized = self.layers.layer_norm(&tokens, self.config.width, EPSILON);
        let modulated = self.modulate(&normalized, &chunks[3], &chunks[4]);
        let fed = self.feed_forward(&modulated, &prefix);
        let gated = self.layers.graph.op("Mul", &[&chunks[5], &fed], vec![]);
        self.layers.graph.op("Add", &[&tokens, &gated], vec![])
    }

    pub(super) fn biases(&mut self, index: usize) -> (Value, Value) {
        let heads = (self.config.width / self.config.head_dim) as i64;
        let window_tokens = (WINDOW * WINDOW) as i64;
        let span = ((2 * WINDOW - 1) * (2 * WINDOW - 1)) as i64;
        let table = self
            .layers
            .parameter(&format!("blocks.{index}.relative_bias"), &[heads, span]);
        let positions = self.layers.graph.int64s(&relative_index());
        let gathered = self
            .layers
            .graph
            .op("Gather", &[&table, &positions], vec![int("axis", 1)]);
        let plain = self
            .layers
            .reshape(&gathered, &[1, heads, window_tokens, window_tokens]);
        let windows = (self.side / WINDOW).pow(2) as i64;
        let mask = self.layers.graph.floats(
            &shifted_mask(self.side),
            &[windows, 1, window_tokens, window_tokens],
            Dtype::Float16,
        );
        let shifted = self.layers.graph.op("Add", &[&plain, &mask], vec![]);
        if self.frames == 1 {
            return (plain, shifted);
        }
        let repeats = self.layers.graph.int64s(&[self.frames as i64, 1, 1, 1]);
        let shifted = self.layers.graph.op("Tile", &[&shifted, &repeats], vec![]);
        (plain, shifted)
    }
}

pub(crate) fn build(config: &Config) -> Result<(Model, Vec<String>), String> {
    let mut builder = Builder {
        layers: Layers::new(Dtype::Float16),
        config,
        frames: 1,
        side: TARGET_TILE,
    };
    let fixed = |dims: &[usize]| {
        dims.iter()
            .map(|value| Dim::Fixed(*value as i64))
            .collect::<Vec<_>>()
    };
    let graph = &mut builder.layers.graph;
    let noise = graph.input(
        "noise",
        Dtype::Float16,
        &fixed(&[1, LATENT_CHANNELS, TARGET_TILE, TARGET_TILE]),
    );
    let source = graph.input(
        "source",
        Dtype::Float16,
        &fixed(&[1, LATENT_CHANNELS, SOURCE_TILE, SOURCE_TILE]),
    );
    let sigma = graph.input(
        "sigma_embedding",
        Dtype::Float16,
        &fixed(&[1, FREQUENCY_DIM]),
    );
    let hff = graph.input("hff_embedding", Dtype::Float16, &fixed(&[1, FREQUENCY_DIM]));
    let guidance = graph.input(
        "guidance_embedding",
        Dtype::Float16,
        &fixed(&[1, FREQUENCY_DIM]),
    );

    let sigma = builder.projection(&sigma, "conditioning.sigma_projection");
    let hff = builder.projection(&hff, "conditioning.hff_projection");
    let guidance = builder.projection(&guidance, "conditioning.guidance_projection");
    let condition = builder.layers.graph.op("Add", &[&sigma, &hff], vec![]);
    let condition = builder
        .layers
        .graph
        .op("Add", &[&condition, &guidance], vec![]);
    let condition =
        builder
            .layers
            .rms_norm(&condition, None, config.condition_dim, CONDITION_EPSILON);

    let scales = builder
        .layers
        .graph
        .floats(&[1.0, 1.0, 2.0, 2.0], &[4], Dtype::Float32);
    let aligned = builder.layers.graph.op_with(
        "Resize",
        &[Some(&source), None, Some(&scales)],
        vec![
            string("mode", "linear"),
            string("coordinate_transformation_mode", "half_pixel"),
        ],
    );
    let stacked = builder
        .layers
        .graph
        .op("Concat", &[&noise, &aligned], vec![int("axis", 1)]);
    let features =
        builder
            .layers
            .conv_same(&stacked, "input_conv", 2 * LATENT_CHANNELS, config.width, 3);
    let encoded = builder.source_encoder(&source);
    let features = builder
        .layers
        .graph
        .op("Add", &[&features, &encoded], vec![]);
    let mut tokens = builder.layers.transpose(&features, &[0, 2, 3, 1]);
    for index in 0..config.depth {
        let biases = builder.biases(index);
        tokens = builder.block(&tokens, &condition, index, &biases);
    }
    let chunks = builder.chunks(&condition, "output_modulation.1", 2);
    let normalized = builder.layers.layer_norm(&tokens, config.width, EPSILON);
    let modulated = builder.modulate(&normalized, &chunks[0], &chunks[1]);
    let velocity = builder
        .layers
        .linear(&modulated, "output", config.width, LATENT_CHANNELS);
    let velocity = builder.layers.transpose(&velocity, &[0, 3, 1, 2]);

    let residual = builder.layers.graph.op("Sub", &[&noise, &velocity], vec![]);
    let residual = builder
        .layers
        .graph
        .op("Cast", &[&residual], vec![int("to", 1)]);
    let deviation = builder.layers.graph.floats(
        &config.residual_std,
        &[1, LATENT_CHANNELS as i64, 1, 1],
        Dtype::Float32,
    );
    let residual = builder
        .layers
        .graph
        .op("Mul", &[&residual, &deviation], vec![]);
    let aligned = builder
        .layers
        .graph
        .op("Cast", &[&aligned], vec![int("to", 1)]);
    let latents = builder
        .layers
        .graph
        .op("Add", &[&aligned, &residual], vec![]);
    builder.layers.graph.output(
        &latents,
        "latents",
        Dtype::Float32,
        &fixed(&[1, LATENT_CHANNELS, TARGET_TILE, TARGET_TILE]),
    );
    Ok((builder.layers.graph.build()?, builder.layers.weights))
}
