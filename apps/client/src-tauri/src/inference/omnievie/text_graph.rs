use ort::editor::Model;

use super::{config::Config, ops::Ops, VECTOR_WIDTH};
use crate::inference::graph::{int, ints, Dim, Dtype, Value};

pub(crate) const CHUNK: usize = 64;
pub(crate) const MAX_TOKENS: usize = 2048;

pub(crate) struct Built {
    pub(crate) model: Model,
    pub(crate) weights: Vec<String>,
}

struct Inputs {
    cos: Value,
    sin: Value,
    key_bias: Value,
}

fn constant(ops: &mut Ops, size: usize, keep: impl Fn(usize, usize) -> bool) -> Value {
    let values: Vec<f32> = (0..size * size)
        .map(|index| f32::from(u8::from(keep(index / size, index % size))))
        .collect();
    ops.graph
        .floats(&values, &[size as i64, size as i64], Dtype::Float32)
}

fn delta_rule(ops: &mut Ops, query: &Value, key: &Value, value: &Value, beta: &Value, decay_rate: &Value, heads: i64, width: i64) -> Value {
    let chunk = CHUNK as i64;
    let identity_chunk = constant(ops, CHUNK, |row, column| row == column);
    let lower = constant(ops, CHUNK, |row, column| row >= column);
    let strict = constant(ops, CHUNK, |row, column| row > column);
    let cumulative = constant(ops, CHUNK, |row, column| row <= column);
    let decay = ops.matmul(decay_rate, &cumulative);
    let row = ops.reshape(&decay, &[heads, -1, chunk, 1]);
    let column = ops.reshape(&decay, &[heads, -1, 1, chunk]);
    let difference = ops.sub(&row, &column);
    let difference = ops.mul(&difference, &lower);
    let difference = ops.exp(&difference);
    let decay_mask = ops.mul(&difference, &lower);
    let beta = ops.reshape(beta, &[heads, -1, chunk, 1]);
    let key_beta = ops.mul(key, &beta);
    let value_beta = ops.mul(value, &beta);
    let key_t = ops.transpose(key, &[0, 1, 3, 2]);
    let interactions = ops.matmul(&key_beta, &key_t);
    let strict_decay = ops.mul(&decay_mask, &strict);
    let interactions = ops.mul(&interactions, &strict_decay);
    let mut inverse = identity_chunk;
    let mut block = 1;
    while block < CHUNK {
        let coupling_mask = constant(ops, CHUNK, |row, column| {
            row / (2 * block) == column / (2 * block) && row / block != column / block
        });
        let coupling = ops.mul(&interactions, &coupling_mask);
        let left = ops.matmul(&inverse, &coupling);
        let correction = ops.matmul(&left, &inverse);
        inverse = ops.sub(&inverse, &correction);
        block *= 2;
    }
    let values = ops.matmul(&inverse, &value_beta);
    let growth = ops.exp(&row);
    let key_growth = ops.mul(&key_beta, &growth);
    let weights = ops.matmul(&inverse, &key_growth);
    let last = ops.slice(&decay, -1, chunk - 1, chunk);
    let last_row = ops.reshape(&last, &[heads, -1, 1, 1]);
    let remaining = ops.sub(&last_row, &row);
    let remaining = ops.exp(&remaining);
    let key_tail = ops.mul(key, &remaining);
    let key_tail_t = ops.transpose(&key_tail, &[0, 1, 3, 2]);
    let identity_state = constant(ops, width as usize, |row, column| row == column);
    let carried = ops.exp(&last_row);
    let carried = ops.mul(&carried, &identity_state);
    let removed = ops.matmul(&key_tail_t, &weights);
    let mut transition = ops.sub(&carried, &removed);
    let mut state = ops.matmul(&key_tail_t, &values);
    let shape = ops.op("Shape", &[&transition]);
    let chunks = ops.slice(&shape, 0, 1, 2);
    let start = ops.graph.int64s(&[0]);
    let axis = ops.graph.int64s(&[1]);
    let identity_block = ops.reshape(&identity_state, &[1, 1, width, width]);
    let zero = ops.graph.scalar(0.0, Dtype::Float32);
    let mut shift = 1;
    while shift < (MAX_TOKENS / CHUNK) as i64 {
        let identity_pad = ops.expand(&identity_block, &[heads, shift, width, width]);
        let zero_pad = ops.expand(&zero, &[heads, shift, width, width]);
        let padded_transition = ops.concat(&[&identity_pad, &transition], 1);
        let padded_state = ops.concat(&[&zero_pad, &state], 1);
        let shifted_transition = ops.op("Slice", &[&padded_transition, &start, &chunks, &axis]);
        let shifted_state = ops.op("Slice", &[&padded_state, &start, &chunks, &axis]);
        let carried_state = ops.matmul(&transition, &shifted_state);
        state = ops.add(&carried_state, &state);
        transition = ops.matmul(&transition, &shifted_transition);
        shift *= 2;
    }
    let zero_state = ops.expand(&zero, &[heads, 1, width, width]);
    let padded_state = ops.concat(&[&zero_state, &state], 1);
    let states = ops.op("Slice", &[&padded_state, &start, &chunks, &axis]);
    let predicted = ops.matmul(&weights, &states);
    let corrected = ops.sub(&values, &predicted);
    let query_growth = ops.mul(query, &growth);
    let inter = ops.matmul(&query_growth, &states);
    let scores = ops.matmul(query, &key_t);
    let scores = ops.mul(&scores, &decay_mask);
    let intra = ops.matmul(&scores, &corrected);
    ops.add(&inter, &intra)
}

fn chunked(ops: &mut Ops, input: &Value, heads: i64, width: i64) -> Value {
    let heads_first = ops.transpose(input, &[0, 2, 1, 3]);
    ops.reshape(&heads_first, &[heads, -1, CHUNK as i64, width])
}

fn delta_layer(ops: &mut Ops, config: &Config, input: &Value, prefix: &str) -> Value {
    let text = &config.text_config;
    let hidden = text.hidden_size;
    let key_heads = text.linear_num_key_heads as i64;
    let value_heads = text.linear_num_value_heads as i64;
    let key_dim = text.linear_key_head_dim as i64;
    let value_dim = text.linear_value_head_dim as i64;
    let key_width = key_heads * key_dim;
    let value_width = value_heads * value_dim;
    let conv_width = 2 * key_width + value_width;
    let kernel = text.linear_conv_kernel_dim as i64;
    let mixed = ops.linear(input, &format!("{prefix}.qkv"), hidden, conv_width as usize);
    let mixed = ops.cast(&mixed, Dtype::Float32);
    let channels = ops.transpose(&mixed, &[0, 2, 1]);
    let weight = ops.weight(&format!("{prefix}.conv"), Dtype::Float32, &[conv_width, 1, kernel]);
    let convolved = ops.graph.op(
        "Conv",
        &[&channels, &weight],
        vec![
            ints("kernel_shape", &[kernel]),
            ints("pads", &[kernel - 1, 0]),
            int("group", conv_width),
        ],
    );
    let activated = ops.silu(&convolved);
    let mixed = ops.transpose(&activated, &[0, 2, 1]);
    let mut parts = ops.split(&mixed, &[key_width, key_width, value_width], -1);
    let value = parts.pop().unwrap_or_else(|| unreachable!());
    let key = parts.pop().unwrap_or_else(|| unreachable!());
    let query = parts.pop().unwrap_or_else(|| unreachable!());
    let repeat = value_heads / key_heads;
    let expand_heads = |ops: &mut Ops, input: &Value| {
        let heads = ops.reshape(input, &[1, -1, key_heads, 1, key_dim]);
        let normalized = ops.l2_normalize(&heads, 1e-6);
        let repeated = ops.expand(&normalized, &[1, 1, 1, repeat, 1]);
        let repeated = ops.reshape(&repeated, &[1, -1, value_heads, key_dim]);
        chunked(ops, &repeated, value_heads, key_dim)
    };
    let query = expand_heads(ops, &query);
    let key = expand_heads(ops, &key);
    let scale = ops.graph.scalar(1.0 / (key_dim as f32).sqrt(), Dtype::Float32);
    let query = ops.mul(&query, &scale);
    let value = ops.reshape(&value, &[1, -1, value_heads, value_dim]);
    let value = chunked(ops, &value, value_heads, value_dim);
    let gates = ops.linear(input, &format!("{prefix}.ba"), hidden, 2 * value_heads as usize);
    let gates = ops.cast(&gates, Dtype::Float32);
    let mut gates = ops.split(&gates, &[value_heads, value_heads], -1);
    let rate = gates.pop().unwrap_or_else(|| unreachable!());
    let beta = gates.pop().unwrap_or_else(|| unreachable!());
    let beta = ops.op("Sigmoid", &[&beta]);
    let dt_bias = ops.weight(&format!("{prefix}.dt_bias"), Dtype::Float32, &[value_heads]);
    let rate = ops.add(&rate, &dt_bias);
    let rate = ops.op("Softplus", &[&rate]);
    let decay = ops.weight(&format!("{prefix}.decay"), Dtype::Float32, &[value_heads]);
    let rate = ops.mul(&rate, &decay);
    let per_head = |ops: &mut Ops, input: &Value| {
        let heads_first = ops.transpose(input, &[0, 2, 1]);
        ops.reshape(&heads_first, &[value_heads, -1, CHUNK as i64])
    };
    let beta = per_head(ops, &beta);
    let rate = per_head(ops, &rate);
    let core = delta_rule(ops, &query, &key, &value, &beta, &rate, value_heads, value_dim);
    let core = ops.reshape(&core, &[1, value_heads, -1, value_dim]);
    let core = ops.transpose(&core, &[0, 2, 1, 3]);
    let normalized = ops.rms_norm(&core, &format!("{prefix}.gnorm"), value_dim as usize, text.rms_norm_eps);
    let gate = ops.linear(input, &format!("{prefix}.z"), hidden, value_width as usize);
    let gate = ops.cast(&gate, Dtype::Float32);
    let gate = ops.reshape(&gate, &[1, -1, value_heads, value_dim]);
    let gate = ops.silu(&gate);
    let gated = ops.mul(&normalized, &gate);
    let gated = ops.reshape(&gated, &[1, -1, value_width]);
    let gated = ops.cast(&gated, Dtype::Float16);
    let output = ops.linear(&gated, &format!("{prefix}.out"), value_width as usize, hidden);
    ops.cast(&output, Dtype::Float32)
}

fn rotary(ops: &mut Ops, config: &Config, input: &Value, inputs: &Inputs) -> Value {
    let head_dim = config.text_config.head_dim as i64;
    let width = config.rotary_width() as i64;
    let rotated = ops.slice(input, -1, 0, width);
    let passed = ops.slice(input, -1, width, head_dim);
    let rotated = ops.rotate(&rotated, &inputs.cos, &inputs.sin, width);
    ops.concat(&[&rotated, &passed], -1)
}

fn attention_layer(ops: &mut Ops, config: &Config, input: &Value, prefix: &str, inputs: &Inputs) -> Value {
    let text = &config.text_config;
    let heads = text.num_attention_heads as i64;
    let key_heads = text.num_key_value_heads as i64;
    let head_dim = text.head_dim as i64;
    let query_width = heads * head_dim;
    let key_width = key_heads * head_dim;
    let projected = ops.linear(
        input,
        &format!("{prefix}.qgkv"),
        text.hidden_size,
        (2 * query_width + 2 * key_width) as usize,
    );
    let projected = ops.cast(&projected, Dtype::Float32);
    let mut parts = ops.split(&projected, &[query_width, query_width, key_width, key_width], -1);
    let value = parts.pop().unwrap_or_else(|| unreachable!());
    let key = parts.pop().unwrap_or_else(|| unreachable!());
    let gate = parts.pop().unwrap_or_else(|| unreachable!());
    let query = parts.pop().unwrap_or_else(|| unreachable!());
    let epsilon = text.rms_norm_eps;
    let query = ops.reshape(&query, &[1, -1, heads, head_dim]);
    let query = ops.rms_norm(&query, &format!("{prefix}.q_norm"), head_dim as usize, epsilon);
    let query = rotary(ops, config, &query, inputs);
    let query = ops.transpose(&query, &[0, 2, 1, 3]);
    let groups = heads / key_heads;
    let repeat = |ops: &mut Ops, input: &Value| {
        let heads_first = ops.transpose(input, &[0, 2, 1, 3]);
        let grouped = ops.reshape(&heads_first, &[1, key_heads, 1, -1, head_dim]);
        let expanded = ops.expand(&grouped, &[1, 1, groups, 1, 1]);
        ops.reshape(&expanded, &[1, heads, -1, head_dim])
    };
    let key = ops.reshape(&key, &[1, -1, key_heads, head_dim]);
    let key = ops.rms_norm(&key, &format!("{prefix}.k_norm"), head_dim as usize, epsilon);
    let key = rotary(ops, config, &key, inputs);
    let key = repeat(ops, &key);
    let value = ops.reshape(&value, &[1, -1, key_heads, head_dim]);
    let value = repeat(ops, &value);
    let key_t = ops.transpose(&key, &[0, 1, 3, 2]);
    let scores = ops.matmul(&query, &key_t);
    let scale = ops.graph.scalar(1.0 / (head_dim as f32).sqrt(), Dtype::Float32);
    let scores = ops.mul(&scores, &scale);
    let scores = ops.add(&scores, &inputs.key_bias);
    let weights = ops.softmax(&scores);
    let attended = ops.matmul(&weights, &value);
    let attended = ops.transpose(&attended, &[0, 2, 1, 3]);
    let attended = ops.reshape(&attended, &[1, -1, query_width]);
    let gate = ops.op("Sigmoid", &[&gate]);
    let gated = ops.mul(&attended, &gate);
    let gated = ops.cast(&gated, Dtype::Float16);
    let output = ops.linear(&gated, &format!("{prefix}.o"), query_width as usize, text.hidden_size);
    ops.cast(&output, Dtype::Float32)
}

fn mlp(ops: &mut Ops, config: &Config, input: &Value, prefix: &str) -> Value {
    let text = &config.text_config;
    let inner = text.intermediate_size;
    let projected = ops.linear(input, &format!("{prefix}.gate_up"), text.hidden_size, 2 * inner);
    let mut halves = ops.split(&projected, &[inner as i64, inner as i64], -1);
    let up = halves.pop().unwrap_or_else(|| unreachable!());
    let gate = halves.pop().unwrap_or_else(|| unreachable!());
    let gate = ops.silu(&gate);
    let product = ops.mul(&gate, &up);
    let output = ops.linear(&product, &format!("{prefix}.down"), inner, text.hidden_size);
    ops.cast(&output, Dtype::Float32)
}

pub(crate) fn build(config: &Config) -> Result<Built, String> {
    let text = &config.text_config;
    let hidden = text.hidden_size as i64;
    let rotary_width = config.rotary_width() as i64;
    let mut ops = Ops::new();
    let sequence = Dim::Named("sequence");
    let embedded = ops.graph.input(
        "embeddings",
        Dtype::Float32,
        &[Dim::Fixed(1), sequence, Dim::Fixed(hidden)],
    );
    let cos = ops.graph.input("cos", Dtype::Float32, &[Dim::Fixed(1), sequence, Dim::Fixed(rotary_width)]);
    let sin = ops.graph.input("sin", Dtype::Float32, &[Dim::Fixed(1), sequence, Dim::Fixed(rotary_width)]);
    let key_bias = ops.graph.input(
        "key_bias",
        Dtype::Float32,
        &[Dim::Fixed(1), Dim::Fixed(1), Dim::Fixed(1), sequence],
    );
    let cos = ops.reshape(&cos, &[1, -1, 1, rotary_width]);
    let sin = ops.reshape(&sin, &[1, -1, 1, rotary_width]);
    let inputs = Inputs { cos, sin, key_bias };
    let mut hidden_state = embedded;
    let epsilon = text.rms_norm_eps;
    for (layer, kind) in text.layer_types.iter().enumerate() {
        let prefix = format!("l{layer}");
        let normed = ops.rms_norm(&hidden_state, &format!("{prefix}.in_norm"), text.hidden_size, epsilon);
        let normed = ops.cast(&normed, Dtype::Float16);
        let mixed = match kind.as_str() {
            "full_attention" => attention_layer(&mut ops, config, &normed, &prefix, &inputs),
            _ => delta_layer(&mut ops, config, &normed, &prefix),
        };
        hidden_state = ops.add(&hidden_state, &mixed);
        let normed = ops.rms_norm(&hidden_state, &format!("{prefix}.post_norm"), text.hidden_size, epsilon);
        let normed = ops.cast(&normed, Dtype::Float16);
        let output = mlp(&mut ops, config, &normed, &prefix);
        hidden_state = ops.add(&hidden_state, &output);
    }
    let normed = ops.rms_norm(&hidden_state, "norm", text.hidden_size, epsilon);
    let projection = ops.weight("proj", Dtype::Float32, &[hidden, VECTOR_WIDTH as i64]);
    let projected = ops.matmul(&normed, &projection);
    let bias = ops.weight("proj_bias", Dtype::Float32, &[VECTOR_WIDTH as i64]);
    let projected = ops.add(&projected, &bias);
    let vectors = ops.l2_normalize(&projected, 1e-24);
    ops.graph.output(
        &vectors,
        "vectors",
        Dtype::Float32,
        &[Dim::Fixed(1), sequence, Dim::Fixed(VECTOR_WIDTH as i64)],
    );
    let Ops { graph, weights } = ops;
    Ok(Built {
        model: graph.build()?,
        weights,
    })
}
