use ort::editor::{Model, ONNX_DOMAIN};

use super::config::Config;
use crate::inference::{
    graph::{float, int, Dim, Dtype, Value},
    layers::Layers,
};

pub(crate) const BLOCK_SIDE: usize = 8;
pub(crate) const BLOCK_TOKENS: i64 = (BLOCK_SIDE * BLOCK_SIDE) as i64;
const NORM_EPSILON: f32 = 1e-5;
const HEAD_NORM_EPSILON: f32 = f32::EPSILON;
const HEAD_GROUP: usize = 4;

pub(crate) fn keeps_full_precision(name: &str) -> bool {
    name.starts_with("time_embeddings.") || name == "pooled_bias" || name.contains("modulation.")
}

struct Builder {
    layers: Layers,
    config: Config,
    activated_time: Value,
    rope: (Value, Value),
    sta: Value,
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

    fn full_linear(&mut self, input: &Value, prefix: &str, inputs: usize, outputs: usize) -> Value {
        let weight = self.layers.typed_parameter(
            &format!("{prefix}.weight"),
            &[inputs as i64, outputs as i64],
            Dtype::Float32,
        );
        let bias = self.layers.typed_parameter(
            &format!("{prefix}.bias"),
            &[outputs as i64],
            Dtype::Float32,
        );
        let product = self.layers.graph.op("MatMul", &[input, &weight], vec![]);
        self.layers.graph.op("Add", &[&product, &bias], vec![])
    }

    fn matmul(&mut self, input: &Value, name: &str, inputs: usize, outputs: usize) -> Value {
        let weight = self
            .layers
            .parameter(&format!("{name}.weight"), &[inputs as i64, outputs as i64]);
        self.layers.graph.op("MatMul", &[input, &weight], vec![])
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

    fn modulation(&mut self, prefix: &str, count: usize) -> Vec<Value> {
        let activated = self.activated_time.clone();
        let row = self.full_linear(
            &activated,
            prefix,
            self.config.time_dim,
            count * self.config.model_dim,
        );
        self.chunks(&row, count)
    }

    fn modulate(&mut self, tokens: &Value, shift: &Value, scale: &Value) -> Value {
        let width = self.config.model_dim;
        let ones = self
            .layers
            .graph
            .floats(&vec![1.0; width], &[width as i64], Dtype::Float32);
        let normalized = self.layers.graph.op(
            "LayerNormalization",
            &[tokens, &ones],
            vec![int("axis", -1), float("epsilon", NORM_EPSILON)],
        );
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

    fn head_norm(&mut self, input: &Value, name: &str) -> Value {
        let heads = self.config.heads() as i64;
        let head_dim = self.config.head_dim() as i64;
        let hidden = self.layers.reshape(input, &[-1, heads, head_dim]);
        let hidden = self.cast(&hidden, Dtype::Float32);
        let weight = self.layers.parameter(name, &[head_dim]);
        let weight = self.cast(&weight, Dtype::Float32);
        let normalized = self.layers.graph.op(
            "SimplifiedLayerNormalization",
            &[&hidden, &weight],
            vec![int("axis", -1), float("epsilon", HEAD_NORM_EPSILON)],
        );
        let pairs = self
            .layers
            .reshape(&normalized, &[-1, heads, head_dim / 2, 2]);
        let first = self.layers.slice(&pairs, 3, 0, 1);
        let second = self.layers.slice(&pairs, 3, 1, 2);
        let (cos, sin) = self.rope.clone();
        let first_cos = self.layers.graph.op("Mul", &[&first, &cos], vec![]);
        let second_sin = self.layers.graph.op("Mul", &[&second, &sin], vec![]);
        let rotated_first = self
            .layers
            .graph
            .op("Sub", &[&first_cos, &second_sin], vec![]);
        let first_sin = self.layers.graph.op("Mul", &[&first, &sin], vec![]);
        let second_cos = self.layers.graph.op("Mul", &[&second, &cos], vec![]);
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
        let rotated = self.layers.reshape(&rotated, &[-1, heads, head_dim]);
        self.layers.transpose(&rotated, &[1, 0, 2])
    }

    fn block_means(&mut self, heads_first: &Value) -> Value {
        let heads = self.config.heads() as i64;
        let head_dim = self.config.head_dim() as i64;
        let blocks = self
            .layers
            .reshape(heads_first, &[heads, -1, BLOCK_TOKENS, head_dim]);
        let blocks = self.cast(&blocks, Dtype::Float32);
        let axes = self.layers.graph.int64s(&[2]);
        self.layers
            .graph
            .op("ReduceMean", &[&blocks, &axes], vec![int("keepdims", 0)])
    }

    fn sparse_bias(&mut self, query: &Value, key: &Value) -> Value {
        let query_means = self.block_means(query);
        let key_means = self.block_means(key);
        let key_means = self.layers.transpose(&key_means, &[0, 2, 1]);
        let affinity = self
            .layers
            .graph
            .op("MatMul", &[&query_means, &key_means], vec![]);
        let scale = self
            .layers
            .graph
            .scalar(1.0 / (self.config.head_dim() as f32).sqrt(), Dtype::Float32);
        let affinity = self.layers.graph.op("Mul", &[&affinity, &scale], vec![]);
        let affinity = self
            .layers
            .graph
            .op("Softmax", &[&affinity], vec![int("axis", -1)]);
        let shape = self.layers.graph.op("Shape", &[&affinity], vec![]);
        let count = self.layers.slice(&shape, 0, 2, 3);
        let sorted = self.layers.graph.node(
            ONNX_DOMAIN,
            "TopK",
            &[Some(&affinity), Some(&count)],
            2,
            vec![int("axis", -1), int("largest", 0), int("sorted", 1)],
        );
        let axis = self.layers.graph.int64s(&[2]);
        let axis = self.layers.reshape(&axis, &[]);
        let cumulative = self
            .layers
            .graph
            .op("CumSum", &[&sorted[0], &axis], vec![]);
        let floor = self
            .layers
            .graph
            .scalar(1.0 - self.config.nabla_threshold, Dtype::Float32);
        let kept = self
            .layers
            .graph
            .op("GreaterOrEqual", &[&cumulative, &floor], vec![]);
        let kept = self.cast(&kept, Dtype::Float32);
        let zero = self.layers.graph.scalar(0.0, Dtype::Float32);
        let empty = self.layers.graph.op("Mul", &[&affinity, &zero], vec![]);
        let selected = self.layers.graph.op(
            "ScatterElements",
            &[&empty, &sorted[1], &kept],
            vec![int("axis", -1)],
        );
        let sta = self.sta.clone();
        let selected = self.layers.graph.op("Max", &[&selected, &sta], vec![]);
        let half = self.layers.graph.scalar(0.5, Dtype::Float32);
        let open = self
            .layers
            .graph
            .op("Greater", &[&selected, &half], vec![]);
        let open_bias = self.layers.graph.scalar(0.0, Dtype::Float16);
        let closed_bias = self.layers.graph.scalar(f32::NEG_INFINITY, Dtype::Float16);
        self.layers
            .graph
            .op("Where", &[&open, &open_bias, &closed_bias], vec![])
    }

    fn attention(&mut self, input: &Value, prefix: &str) -> Value {
        let width = self.config.model_dim;
        let heads = self.config.heads() as i64;
        let head_dim = self.config.head_dim() as i64;
        let query = self
            .layers
            .linear(input, &format!("{prefix}.to_query"), width, width);
        let key = self
            .layers
            .linear(input, &format!("{prefix}.to_key"), width, width);
        let value = self
            .layers
            .linear(input, &format!("{prefix}.to_value"), width, width);
        let query = self.head_norm(&query, &format!("{prefix}.query_norm.weight"));
        let key = self.head_norm(&key, &format!("{prefix}.key_norm.weight"));
        let value = self.layers.reshape(&value, &[-1, heads, head_dim]);
        let value = self.layers.transpose(&value, &[1, 0, 2]);
        let bias = self.sparse_bias(&query, &key);
        let (blocked_shape, square_shape) = self.score_shapes(&value);
        let bias_axes = self.layers.graph.int64s(&[2, 4]);
        let scale = self
            .layers
            .graph
            .scalar(1.0 / (head_dim as f32).sqrt(), Dtype::Float16);
        let mut groups = Vec::new();
        let mut start = 0;
        while start < heads {
            let end = (start + HEAD_GROUP as i64).min(heads);
            let count = end - start;
            let group_query = self.layers.slice(&query, 0, start, end);
            let group_key = self.layers.slice(&key, 0, start, end);
            let group_value = self.layers.slice(&value, 0, start, end);
            let group_bias = self.layers.slice(&bias, 0, start, end);
            let key_t = self.layers.transpose(&group_key, &[0, 2, 1]);
            let scores = self
                .layers
                .graph
                .op("MatMul", &[&group_query, &key_t], vec![]);
            let scores = self.layers.graph.op("Mul", &[&scores, &scale], vec![]);
            let group_shape = self.with_heads(&blocked_shape, count);
            let blocked = self
                .layers
                .graph
                .op("Reshape", &[&scores, &group_shape], vec![]);
            let group_bias = self
                .layers
                .graph
                .op("Unsqueeze", &[&group_bias, &bias_axes], vec![]);
            let blocked = self
                .layers
                .graph
                .op("Add", &[&blocked, &group_bias], vec![]);
            let group_shape = self.with_heads(&square_shape, count);
            let scores = self
                .layers
                .graph
                .op("Reshape", &[&blocked, &group_shape], vec![]);
            let weights = self
                .layers
                .graph
                .op("Softmax", &[&scores], vec![int("axis", -1)]);
            groups.push(
                self.layers
                    .graph
                    .op("MatMul", &[&weights, &group_value], vec![]),
            );
            start = end;
        }
        let references: Vec<&Value> = groups.iter().collect();
        let attended = self
            .layers
            .graph
            .op("Concat", &references, vec![int("axis", 0)]);
        let attended = self.layers.transpose(&attended, &[1, 0, 2]);
        let attended = self.layers.reshape(&attended, &[-1, width as i64]);
        self.layers
            .linear(&attended, &format!("{prefix}.out_layer"), width, width)
    }

    fn score_shapes(&mut self, heads_first: &Value) -> (Value, Value) {
        let shape = self.layers.graph.op("Shape", &[heads_first], vec![]);
        let tokens = self.layers.slice(&shape, 0, 1, 2);
        let block = self.layers.graph.int64s(&[BLOCK_TOKENS]);
        let blocks = self.layers.graph.op("Div", &[&tokens, &block], vec![]);
        let blocked = self.layers.graph.op(
            "Concat",
            &[&blocks, &block, &blocks, &block],
            vec![int("axis", 0)],
        );
        let square = self
            .layers
            .graph
            .op("Concat", &[&tokens, &tokens], vec![int("axis", 0)]);
        (blocked, square)
    }

    fn with_heads(&mut self, shape: &Value, heads: i64) -> Value {
        let heads = self.layers.graph.int64s(&[heads]);
        self.layers
            .graph
            .op("Concat", &[&heads, shape], vec![int("axis", 0)])
    }

    fn feed_forward(&mut self, input: &Value, prefix: &str) -> Value {
        let width = self.config.model_dim;
        let hidden_width = self.config.ff_dim;
        let hidden = self.matmul(input, &format!("{prefix}.net.0.proj"), width, hidden_width);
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
        self.matmul(&activated, &format!("{prefix}.net.2"), hidden_width, width)
    }

    fn block(&mut self, tokens: &Value, index: usize) -> Value {
        let prefix = format!("visual_transformer_blocks.{index}");
        let parts = self.modulation(&format!("{prefix}.visual_modulation.out_layer"), 6);
        let modulated = self.modulate(tokens, &parts[0], &parts[1]);
        let attended = self.attention(&modulated, &format!("{prefix}.self_attention"));
        let tokens = self.residual(tokens, &parts[2], &attended);
        let modulated = self.modulate(&tokens, &parts[3], &parts[4]);
        let fed = self.feed_forward(&modulated, &format!("{prefix}.feed_forward"));
        self.residual(&tokens, &parts[5], &fed)
    }
}

pub(crate) fn build(config: &Config) -> Result<(Model, Vec<String>), String> {
    let mut layers = Layers::new(Dtype::Float16);
    let tokens = Dim::Named("tokens");
    let blocks = Dim::Named("blocks");
    let pairs = config.head_dim() as i64 / 2;
    let input = layers.graph.input(
        "tokens",
        Dtype::Float32,
        &[tokens, Dim::Fixed(config.input_features() as i64)],
    );
    let time = layers.graph.input(
        "time",
        Dtype::Float32,
        &[Dim::Fixed(1), Dim::Fixed(config.model_dim as i64)],
    );
    let cos = layers.graph.input(
        "cos",
        Dtype::Float32,
        &[tokens, Dim::Fixed(1), Dim::Fixed(pairs), Dim::Fixed(1)],
    );
    let sin = layers.graph.input(
        "sin",
        Dtype::Float32,
        &[tokens, Dim::Fixed(1), Dim::Fixed(pairs), Dim::Fixed(1)],
    );
    let sta = layers
        .graph
        .input("sta", Dtype::Float32, &[blocks, blocks]);
    let mut builder = Builder {
        layers,
        config: config.clone(),
        activated_time: time.clone(),
        rope: (cos, sin),
        sta,
    };
    let embedded = builder.full_linear(
        &time,
        "time_embeddings.timestep_embedder.linear_1",
        config.model_dim,
        config.time_dim,
    );
    let embedded = builder.layers.silu(&embedded);
    let embedded = builder.full_linear(
        &embedded,
        "time_embeddings.timestep_embedder.linear_2",
        config.time_dim,
        config.time_dim,
    );
    let pooled = builder.layers.typed_parameter(
        "pooled_bias",
        &[config.time_dim as i64],
        Dtype::Float32,
    );
    let embedded = builder
        .layers
        .graph
        .op("Add", &[&embedded, &pooled], vec![]);
    builder.activated_time = builder.layers.silu(&embedded);
    let patches = builder.cast(&input, Dtype::Float16);
    let projected = builder.layers.linear(
        &patches,
        "visual_embeddings.in_layer",
        config.input_features(),
        config.model_dim,
    );
    let mut stream = builder.cast(&projected, Dtype::Float32);
    for index in 0..config.num_visual_blocks {
        stream = builder.block(&stream, index);
    }
    let parts = builder.modulation("out_layer.modulation.out_layer", 2);
    let modulated = builder.modulate(&stream, &parts[0], &parts[1]);
    let projected = builder.layers.linear(
        &modulated,
        "out_layer.out_layer",
        config.model_dim,
        config.out_visual_dim,
    );
    let prediction = builder.cast(&projected, Dtype::Float32);
    builder.layers.graph.output(
        &prediction,
        "prediction",
        Dtype::Float32,
        &[tokens, Dim::Fixed(config.out_visual_dim as i64)],
    );
    Ok((builder.layers.graph.build()?, builder.layers.weights))
}
