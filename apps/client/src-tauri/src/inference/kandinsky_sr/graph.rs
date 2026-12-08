use ort::editor::Model;

use super::config::Config;
use crate::inference::{
    graph::{float, int, Dim, Dtype, Value},
    layers::Layers,
};

const NORM_EPSILON: f32 = 1e-5;
const HEAD_NORM_EPSILON: f32 = f32::EPSILON;
const ROPE_PERIOD: f64 = 10000.0;

struct Builder {
    layers: Layers,
    config: Config,
    timestep: Value,
}

fn rope_tables(config: &Config) -> (Vec<f32>, Vec<f32>) {
    let side = config.token_side();
    let mut angles = Vec::with_capacity(side * side * config.head_dim() / 2);
    let frequencies = |dim: usize| -> Vec<f64> {
        let half = dim / 2;
        (0..half)
            .map(|index| (-(ROPE_PERIOD.ln()) * index as f64 / half as f64).exp())
            .collect()
    };
    let [time, height, width] = config.axes_dims.map(frequencies);
    for row in 0..side {
        for column in 0..side {
            angles.extend(time.iter().map(|_| 0.0));
            angles.extend(height.iter().map(|frequency| row as f64 * frequency));
            angles.extend(width.iter().map(|frequency| column as f64 * frequency));
        }
    }
    (
        angles.iter().map(|angle| angle.cos() as f32).collect(),
        angles.iter().map(|angle| angle.sin() as f32).collect(),
    )
}

impl Builder {
    fn cast(&mut self, value: &Value, dtype: Dtype) -> Value {
        let target = match dtype {
            Dtype::Float16 => 10,
            _ => 1,
        };
        self.layers
            .graph
            .op("Cast", &[value], vec![int("to", target)])
    }

    fn row(&mut self, name: &str, width: usize) -> Value {
        let table = self
            .layers
            .parameter(name, &[self.config.timesteps() as i64, width as i64]);
        let row = self
            .layers
            .graph
            .op("Gather", &[&table, &self.timestep], vec![int("axis", 0)]);
        self.cast(&row, Dtype::Float32)
    }

    fn matmul(&mut self, input: &Value, name: &str, inputs: usize, outputs: usize) -> Value {
        let weight = self
            .layers
            .parameter(&format!("{name}.weight"), &[inputs as i64, outputs as i64]);
        self.layers.graph.op("MatMul", &[input, &weight], vec![])
    }

    fn norm(&mut self, tokens: &Value) -> Value {
        let width = self.config.model_dim;
        let ones = self
            .layers
            .graph
            .floats(&vec![1.0; width], &[width as i64], Dtype::Float32);
        self.layers.graph.op(
            "LayerNormalization",
            &[tokens, &ones],
            vec![int("axis", -1), float("epsilon", NORM_EPSILON)],
        )
    }

    fn modulate(&mut self, tokens: &Value, shift: &Value, scale: &Value) -> Value {
        let normalized = self.norm(tokens);
        let one = self.layers.graph.scalar(1.0, Dtype::Float32);
        let scale = self.layers.graph.op("Add", &[scale, &one], vec![]);
        let scaled = self.layers.graph.op("Mul", &[&normalized, &scale], vec![]);
        let shifted = self.layers.graph.op("Add", &[&scaled, shift], vec![]);
        self.cast(&shifted, Dtype::Float16)
    }

    fn residual(&mut self, tokens: &Value, gate: &Value, update: &Value) -> Value {
        let update = self.cast(update, Dtype::Float32);
        let gated = self.layers.graph.op("Mul", &[gate, &update], vec![]);
        self.layers.graph.op("Add", &[tokens, &gated], vec![])
    }

    fn head_norm(&mut self, input: &Value, name: &str, rope: &(Value, Value)) -> Value {
        let tokens = self.config.tokens() as i64;
        let heads = self.config.heads() as i64;
        let head_dim = self.config.head_dim();
        let hidden = self
            .layers
            .reshape(input, &[tokens, heads, head_dim as i64]);
        let hidden = self.cast(&hidden, Dtype::Float32);
        let weight = self.layers.parameter(name, &[head_dim as i64]);
        let weight = self.cast(&weight, Dtype::Float32);
        let normalized = self.layers.graph.op(
            "SimplifiedLayerNormalization",
            &[&hidden, &weight],
            vec![int("axis", -1), float("epsilon", HEAD_NORM_EPSILON)],
        );
        let pairs = self
            .layers
            .reshape(&normalized, &[tokens, heads, head_dim as i64 / 2, 2]);
        let first = self.layers.slice(&pairs, 3, 0, 1);
        let second = self.layers.slice(&pairs, 3, 1, 2);
        let (cos, sin) = rope;
        let first_cos = self.layers.graph.op("Mul", &[&first, cos], vec![]);
        let second_sin = self.layers.graph.op("Mul", &[&second, sin], vec![]);
        let rotated_first = self
            .layers
            .graph
            .op("Sub", &[&first_cos, &second_sin], vec![]);
        let first_sin = self.layers.graph.op("Mul", &[&first, sin], vec![]);
        let second_cos = self.layers.graph.op("Mul", &[&second, cos], vec![]);
        let rotated_second = self
            .layers
            .graph
            .op("Add", &[&first_sin, &second_cos], vec![]);
        let rotated = self.layers.graph.op(
            "Concat",
            &[&rotated_first, &rotated_second],
            vec![int("axis", 3)],
        );
        let rotated = self.cast(&rotated, Dtype::Float16);
        let rotated = self
            .layers
            .reshape(&rotated, &[tokens, heads, head_dim as i64]);
        self.layers.transpose(&rotated, &[1, 0, 2])
    }

    fn attention(&mut self, input: &Value, prefix: &str, rope: &(Value, Value)) -> Value {
        let width = self.config.model_dim;
        let tokens = self.config.tokens() as i64;
        let heads = self.config.heads() as i64;
        let head_dim = self.config.head_dim();
        let query = self
            .layers
            .linear(input, &format!("{prefix}.to_query"), width, width);
        let key = self
            .layers
            .linear(input, &format!("{prefix}.to_key"), width, width);
        let value = self
            .layers
            .linear(input, &format!("{prefix}.to_value"), width, width);
        let query = self.head_norm(&query, &format!("{prefix}.query_norm.weight"), rope);
        let key = self.head_norm(&key, &format!("{prefix}.key_norm.weight"), rope);
        let value = self
            .layers
            .reshape(&value, &[tokens, heads, head_dim as i64]);
        let value = self.layers.transpose(&value, &[1, 0, 2]);
        let [query, key, value] = [query, key, value].map(|value| {
            self.layers
                .reshape(&value, &[1, heads, tokens, head_dim as i64])
        });
        let attended = self.layers.attention(&query, &key, &value, None, head_dim);
        let attended = self
            .layers
            .reshape(&attended, &[heads, tokens, head_dim as i64]);
        let attended = self.layers.transpose(&attended, &[1, 0, 2]);
        let attended = self.layers.reshape(&attended, &[tokens, width as i64]);
        self.layers
            .linear(&attended, &format!("{prefix}.out_layer"), width, width)
    }

    fn feed_forward(&mut self, input: &Value, prefix: &str) -> Value {
        let width = self.config.model_dim;
        let hidden_width = self.config.ff_dim;
        let hidden = self.matmul(input, &format!("{prefix}.in_layer"), width, hidden_width);
        let root = self
            .layers
            .graph
            .scalar(std::f32::consts::FRAC_1_SQRT_2, Dtype::Float16);
        let scaled = self.layers.graph.op("Mul", &[&hidden, &root], vec![]);
        let erf = self.layers.graph.op("Erf", &[&scaled], vec![]);
        let one = self.layers.graph.scalar(1.0, Dtype::Float16);
        let shifted = self.layers.graph.op("Add", &[&erf, &one], vec![]);
        let half = self.layers.graph.scalar(0.5, Dtype::Float16);
        let halved = self.layers.graph.op("Mul", &[&hidden, &half], vec![]);
        let activated = self.layers.graph.op("Mul", &[&halved, &shifted], vec![]);
        self.matmul(
            &activated,
            &format!("{prefix}.out_layer"),
            hidden_width,
            width,
        )
    }

    fn chunks(&mut self, row: &Value, count: usize) -> Vec<Value> {
        let width = self.config.model_dim as i64;
        (0..count as i64)
            .map(|index| {
                self.layers
                    .slice(row, 1, index * width, (index + 1) * width)
            })
            .collect()
    }

    fn block(&mut self, tokens: &Value, index: usize, rope: &(Value, Value)) -> Value {
        let prefix = format!("visual_transformer_blocks.{index}");
        let width = self.config.model_dim;
        let modulation = self.row(&format!("{prefix}.visual_modulation_table"), 6 * width);
        let parts = self.chunks(&modulation, 6);
        let modulated = self.modulate(tokens, &parts[0], &parts[1]);
        let attended = self.attention(&modulated, &format!("{prefix}.self_attention"), rope);
        let tokens = self.residual(tokens, &parts[2], &attended);
        let bias = self.row(&format!("{prefix}.xattn_bias_table"), width);
        let tokens = self.layers.graph.op("Add", &[&tokens, &bias], vec![]);
        let modulated = self.modulate(&tokens, &parts[3], &parts[4]);
        let fed = self.feed_forward(&modulated, &format!("{prefix}.feed_forward"));
        self.residual(&tokens, &parts[5], &fed)
    }

    fn out_modulation(&mut self) -> (Value, Value) {
        let width = self.config.model_dim;
        let time_dim = self.config.time_dim;
        let time = self.row("time_embed_table", time_dim);
        let activated = self.layers.silu(&time);
        let weight = self.layers.parameter(
            "out_layer.modulation.out_layer.weight",
            &[time_dim as i64, 2 * width as i64],
        );
        let weight = self.cast(&weight, Dtype::Float32);
        let bias = self
            .layers
            .parameter("out_layer.modulation.out_layer.bias", &[2 * width as i64]);
        let bias = self.cast(&bias, Dtype::Float32);
        let product = self
            .layers
            .graph
            .op("MatMul", &[&activated, &weight], vec![]);
        let modulation = self.layers.graph.op("Add", &[&product, &bias], vec![]);
        let mut parts = self.chunks(&modulation, 2);
        let scale = parts.pop().unwrap_or_else(|| unreachable!());
        let shift = parts.pop().unwrap_or_else(|| unreachable!());
        (shift, scale)
    }
}

pub(crate) fn build(config: &Config) -> Result<(Model, Vec<String>), String> {
    let mut layers = Layers::new(Dtype::Float16);
    let side = config.latent_side as i64;
    let channels = config.in_visual_dim as i64;
    let token_side = config.token_side() as i64;
    let tokens = config.tokens() as i64;
    let patch = config.patch_features() as i64;
    let latents = layers.graph.input(
        "latents",
        Dtype::Float32,
        &[
            Dim::Fixed(1),
            Dim::Fixed(channels),
            Dim::Fixed(side),
            Dim::Fixed(side),
        ],
    );
    let timestep = layers
        .graph
        .input("timestep", Dtype::Int64, &[Dim::Fixed(1)]);
    let strength = layers
        .graph
        .input("strength", Dtype::Float32, &[Dim::Fixed(1)]);
    let (cos, sin) = rope_tables(config);
    let pairs = config.head_dim() as i64 / 2;
    let cos = layers
        .graph
        .floats(&cos, &[tokens, 1, pairs, 1], Dtype::Float32);
    let sin = layers
        .graph
        .floats(&sin, &[tokens, 1, pairs, 1], Dtype::Float32);
    let mut builder = Builder {
        layers,
        config: config.clone(),
        timestep,
    };
    let patches = builder
        .layers
        .reshape(&latents, &[channels, token_side, 2, token_side, 2]);
    let patches = builder.layers.transpose(&patches, &[1, 3, 2, 4, 0]);
    let patches = builder.layers.reshape(&patches, &[tokens, patch]);
    let patches = builder.cast(&patches, Dtype::Float16);
    let embedded = builder.layers.linear(
        &patches,
        "visual_embeddings.in_layer",
        patch as usize,
        config.model_dim,
    );
    let mut stream = builder.cast(&embedded, Dtype::Float32);
    let rope = (cos, sin);
    for index in 0..config.num_visual_blocks {
        stream = builder.block(&stream, index, &rope);
    }
    let (shift, scale) = builder.out_modulation();
    let modulated = builder.modulate(&stream, &shift, &scale);
    let projected = builder.layers.linear(
        &modulated,
        "out_layer.out_layer",
        config.model_dim,
        patch as usize,
    );
    let projected = builder.cast(&projected, Dtype::Float32);
    let unpatched = builder
        .layers
        .reshape(&projected, &[token_side, token_side, channels, 2, 2]);
    let unpatched = builder.layers.transpose(&unpatched, &[2, 0, 3, 1, 4]);
    let prediction = builder
        .layers
        .reshape(&unpatched, &[1, channels, side, side]);
    let step = builder
        .layers
        .graph
        .op("Mul", &[&prediction, &strength], vec![]);
    let corrected = builder.layers.graph.op("Sub", &[&latents, &step], vec![]);
    let dims = [1, channels, side, side].map(Dim::Fixed);
    builder
        .layers
        .graph
        .output(&corrected, "latents_out", Dtype::Float32, &dims);
    Ok((builder.layers.graph.build()?, builder.layers.weights))
}
