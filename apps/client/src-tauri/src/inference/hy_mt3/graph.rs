use ort::editor::Model;

use super::config::Config;
use crate::inference::{
    graph::{float, int, Dim, Dtype, GraphBuilder, Value, MS_DOMAIN},
    planner::Precision,
    weights::BLOCK,
};

pub(crate) const CONTEXT: usize = 4096;

pub(crate) struct Built {
    pub(crate) model: Model,
    pub(crate) weights: Vec<String>,
}

struct Builder<'a> {
    graph: GraphBuilder,
    config: &'a Config,
    precision: Precision,
    weights: Vec<String>,
}

impl Builder<'_> {
    fn weight(&mut self, name: &str, dtype: Dtype, dims: &[i64]) -> Value {
        self.weights.push(name.to_string());
        let dims: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value)).collect();
        self.graph.input(name, dtype, &dims)
    }

    fn norm(&mut self, input: &Value, weight: &str, width: usize) -> Value {
        let weight = self.weight(weight, Dtype::Float16, &[width as i64]);
        let epsilon = self.config.rms_norm_eps;
        self.graph.op(
            "SimplifiedLayerNormalization",
            &[input, &weight],
            vec![int("axis", -1), float("epsilon", epsilon)],
        )
    }

    fn linear(&mut self, input: &Value, name: &str, inner: usize, outer: usize) -> Value {
        match self.precision {
            Precision::F16 => {
                let weight = self.weight(name, Dtype::Float16, &[inner as i64, outer as i64]);
                self.graph.op("MatMul", &[input, &weight], vec![])
            }
            Precision::Int8 | Precision::Int4 => {
                let bits = self.precision.bits() as usize;
                let blocks = inner.div_ceil(BLOCK);
                let zero_width = if bits == 8 {
                    blocks
                } else {
                    blocks.div_ceil(2)
                };
                let packed = self.weight(
                    &format!("{name}.q"),
                    Dtype::Uint8,
                    &[outer as i64, blocks as i64, (BLOCK * bits / 8) as i64],
                );
                let scales = self.weight(
                    &format!("{name}.s"),
                    Dtype::Float16,
                    &[(outer * blocks) as i64],
                );
                let zeros = self.weight(
                    &format!("{name}.z"),
                    Dtype::Uint8,
                    &[(outer * zero_width) as i64],
                );
                self.graph
                    .ms(
                        "MatMulNBits",
                        &[Some(input), Some(&packed), Some(&scales), Some(&zeros)],
                        1,
                        vec![
                            int("K", inner as i64),
                            int("N", outer as i64),
                            int("bits", bits as i64),
                            int("block_size", BLOCK as i64),
                        ],
                    )
                    .remove(0)
            }
        }
    }

    fn head_norm(&mut self, input: &Value, weight: &str, heads: usize) -> Value {
        let head_dim = self.config.head_dim as i64;
        let split = self.graph.int64s(&[0, 0, heads as i64, head_dim]);
        let merged = self.graph.int64s(&[0, 0, heads as i64 * head_dim]);
        let heads_view = self.graph.op("Reshape", &[input, &split], vec![]);
        let normalized = self.norm(&heads_view, weight, head_dim as usize);
        self.graph.op("Reshape", &[&normalized, &merged], vec![])
    }
}

pub(crate) fn build(config: &Config, precision: Precision) -> Result<Built, String> {
    let mut builder = Builder {
        graph: GraphBuilder::new(),
        config,
        precision,
        weights: Vec::new(),
    };
    let sequence = Dim::Named("sequence");
    let ids = builder
        .graph
        .input("input_ids", Dtype::Int64, &[Dim::Fixed(1), sequence]);
    let positions = builder
        .graph
        .input("position_ids", Dtype::Int64, &[Dim::Fixed(1), sequence]);
    let seqlens = builder
        .graph
        .input("seqlens_k", Dtype::Int32, &[Dim::Fixed(1)]);
    let total = builder
        .graph
        .input("total_sequence_length", Dtype::Int32, &[]);
    let last = builder.graph.input("last_index", Dtype::Int64, &[]);
    let half = (config.head_dim / 2) as i64;
    let cos = builder.graph.input(
        "cos_cache",
        Dtype::Float16,
        &[Dim::Fixed(CONTEXT as i64), Dim::Fixed(half)],
    );
    let sin = builder.graph.input(
        "sin_cache",
        Dtype::Float16,
        &[Dim::Fixed(CONTEXT as i64), Dim::Fixed(half)],
    );
    let embed = builder.weight(
        "embed",
        Dtype::Float16,
        &[config.vocab_size as i64, config.hidden_size as i64],
    );
    let mut hidden = builder
        .graph
        .op("Gather", &[&embed, &ids], vec![int("axis", 0)]);
    let query_width = config.query_width();
    let key_width = config.key_width();
    let cache_dims = [
        Dim::Fixed(1),
        Dim::Fixed(config.num_key_value_heads as i64),
        Dim::Fixed(CONTEXT as i64),
        Dim::Fixed(config.head_dim as i64),
    ];
    for layer in 0..config.num_hidden_layers {
        let prefix = format!("l{layer}");
        let normed = builder.norm(&hidden, &format!("{prefix}.in_norm"), config.hidden_size);
        let qkv = builder.linear(
            &normed,
            &format!("{prefix}.qkv"),
            config.hidden_size,
            query_width + 2 * key_width,
        );
        let sizes = builder
            .graph
            .int64s(&[query_width as i64, key_width as i64, key_width as i64]);
        let mut parts = builder.graph.node(
            ort::editor::ONNX_DOMAIN,
            "Split",
            &[Some(&qkv), Some(&sizes)],
            3,
            vec![int("axis", -1)],
        );
        let value = parts.pop().unwrap_or_else(|| unreachable!());
        let key = parts.pop().unwrap_or_else(|| unreachable!());
        let query = parts.pop().unwrap_or_else(|| unreachable!());
        let rotary = |builder: &mut Builder, input: &Value, heads: usize| {
            builder
                .graph
                .ms(
                    "RotaryEmbedding",
                    &[Some(input), Some(&positions), Some(&cos), Some(&sin)],
                    1,
                    vec![int("interleaved", 0), int("num_heads", heads as i64)],
                )
                .remove(0)
        };
        let query = rotary(&mut builder, &query, config.num_attention_heads);
        let key = rotary(&mut builder, &key, config.num_key_value_heads);
        let query = builder.head_norm(
            &query,
            &format!("{prefix}.q_norm"),
            config.num_attention_heads,
        );
        let key = builder.head_norm(
            &key,
            &format!("{prefix}.k_norm"),
            config.num_key_value_heads,
        );
        let past_key =
            builder
                .graph
                .input(&format!("past_key_{layer}"), Dtype::Float16, &cache_dims);
        let past_value =
            builder
                .graph
                .input(&format!("past_value_{layer}"), Dtype::Float16, &cache_dims);
        let attention_output = format!("attention_{layer}");
        let present_key = format!("present_key_{layer}");
        let present_value = format!("present_value_{layer}");
        let attention = builder
            .graph
            .named(
                MS_DOMAIN,
                "GroupQueryAttention",
                &[
                    Some(&query),
                    Some(&key),
                    Some(&value),
                    Some(&past_key),
                    Some(&past_value),
                    Some(&seqlens),
                    Some(&total),
                ],
                vec![attention_output, present_key.clone(), present_value.clone()],
                vec![
                    int("num_heads", config.num_attention_heads as i64),
                    int("kv_num_heads", config.num_key_value_heads as i64),
                ],
            )
            .remove(0);
        builder
            .graph
            .declare_output(&present_key, Dtype::Float16, &cache_dims);
        builder
            .graph
            .declare_output(&present_value, Dtype::Float16, &cache_dims);
        let projected = builder.linear(
            &attention,
            &format!("{prefix}.o"),
            query_width,
            config.hidden_size,
        );
        hidden = builder.graph.op("Add", &[&hidden, &projected], vec![]);
        let normed = builder.norm(&hidden, &format!("{prefix}.post_norm"), config.hidden_size);
        let gate_up = builder.linear(
            &normed,
            &format!("{prefix}.gate_up"),
            config.hidden_size,
            2 * config.intermediate_size,
        );
        let sizes = builder.graph.int64s(&[
            config.intermediate_size as i64,
            config.intermediate_size as i64,
        ]);
        let mut halves = builder.graph.node(
            ort::editor::ONNX_DOMAIN,
            "Split",
            &[Some(&gate_up), Some(&sizes)],
            2,
            vec![int("axis", -1)],
        );
        let up = halves.pop().unwrap_or_else(|| unreachable!());
        let gate = halves.pop().unwrap_or_else(|| unreachable!());
        let sigmoid = builder.graph.op("Sigmoid", &[&gate], vec![]);
        let activated = builder.graph.op("Mul", &[&gate, &sigmoid], vec![]);
        let product = builder.graph.op("Mul", &[&activated, &up], vec![]);
        let down = builder.linear(
            &product,
            &format!("{prefix}.down"),
            config.intermediate_size,
            config.hidden_size,
        );
        hidden = builder.graph.op("Add", &[&hidden, &down], vec![]);
    }
    let normed = builder.norm(&hidden, "norm", config.hidden_size);
    let selected = builder
        .graph
        .op("Gather", &[&normed, &last], vec![int("axis", 1)]);
    let logits = builder
        .graph
        .op("Gemm", &[&selected, &embed], vec![int("transB", 1)]);
    let logits = builder.graph.op("Cast", &[&logits], vec![int("to", 1)]);
    builder.graph.output(
        &logits,
        "logits",
        Dtype::Float32,
        &[Dim::Fixed(1), Dim::Fixed(config.vocab_size as i64)],
    );
    let Builder { graph, weights, .. } = builder;
    Ok(Built {
        model: graph.build()?,
        weights,
    })
}
