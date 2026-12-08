use super::{config::Config, ops::Ops, text_graph::Built};
use crate::inference::graph::{int, Dim, Dtype, Value};

fn gelu(ops: &mut Ops, input: &Value) -> Value {
    let root = ops.graph.scalar(std::f32::consts::FRAC_1_SQRT_2, Dtype::Float16);
    let scaled = ops.mul(input, &root);
    let erf = ops.op("Erf", &[&scaled]);
    let one = ops.graph.scalar(1.0, Dtype::Float16);
    let shifted = ops.add(&erf, &one);
    let half = ops.graph.scalar(0.5, Dtype::Float16);
    let halved = ops.mul(input, &half);
    ops.mul(&halved, &shifted)
}

fn gelu_tanh(ops: &mut Ops, input: &Value) -> Value {
    let cube = ops.mul(input, input);
    let cube = ops.mul(&cube, input);
    let coefficient = ops.graph.scalar(0.044715, Dtype::Float16);
    let cube = ops.mul(&cube, &coefficient);
    let inner = ops.add(input, &cube);
    let root = ops.graph.scalar((2.0 / std::f32::consts::PI).sqrt(), Dtype::Float16);
    let inner = ops.mul(&inner, &root);
    let tanh = ops.op("Tanh", &[&inner]);
    let one = ops.graph.scalar(1.0, Dtype::Float16);
    let shifted = ops.add(&tanh, &one);
    let half = ops.graph.scalar(0.5, Dtype::Float16);
    let halved = ops.mul(input, &half);
    ops.mul(&halved, &shifted)
}

fn block(ops: &mut Ops, config: &Config, input: &Value, prefix: &str, cos: &Value, sin: &Value) -> Value {
    let vision = &config.vision_config;
    let width = vision.hidden_size;
    let heads = vision.num_heads as i64;
    let head_dim = (width / vision.num_heads) as i64;
    let normed = ops.layer_norm(input, &format!("{prefix}.norm1"), width);
    let projected = ops.biased(&normed, &format!("{prefix}.qkv"), width, 3 * width);
    let projected = ops.reshape(&projected, &[-1, 3, heads, head_dim]);
    let projected = ops.transpose(&projected, &[1, 2, 0, 3]);
    let mut parts = ops.split(&projected, &[1, 1, 1], 0);
    let value = parts.pop().unwrap_or_else(|| unreachable!());
    let key = parts.pop().unwrap_or_else(|| unreachable!());
    let query = parts.pop().unwrap_or_else(|| unreachable!());
    let rotate = |ops: &mut Ops, input: &Value| {
        let wide = ops.cast(input, Dtype::Float32);
        let rotated = ops.rotate(&wide, cos, sin, head_dim);
        let rotated = ops.cast(&rotated, Dtype::Float16);
        ops.reshape(&rotated, &[heads, -1, head_dim])
    };
    let query = rotate(ops, &query);
    let key = rotate(ops, &key);
    let value = ops.reshape(&value, &[heads, -1, head_dim]);
    let key_t = ops.transpose(&key, &[0, 2, 1]);
    let scale = ops.graph.scalar(1.0 / (head_dim as f32).sqrt(), Dtype::Float16);
    let single = vec![1; heads as usize];
    let queries = ops.split(&query, &single, 0);
    let keys = ops.split(&key_t, &single, 0);
    let values = ops.split(&value, &single, 0);
    let mut per_head = Vec::with_capacity(heads as usize);
    for ((query, key_t), value) in queries.iter().zip(&keys).zip(&values) {
        let scores = ops.matmul(query, key_t);
        let scores = ops.mul(&scores, &scale);
        let weights = ops.softmax(&scores);
        per_head.push(ops.matmul(&weights, value));
    }
    let per_head: Vec<&Value> = per_head.iter().collect();
    let attended = ops.concat(&per_head, 0);
    let attended = ops.transpose(&attended, &[1, 0, 2]);
    let attended = ops.reshape(&attended, &[-1, width as i64]);
    let attended = ops.biased(&attended, &format!("{prefix}.proj"), width, width);
    let hidden = ops.add(input, &attended);
    let normed = ops.layer_norm(&hidden, &format!("{prefix}.norm2"), width);
    let expanded = ops.biased(&normed, &format!("{prefix}.fc1"), width, vision.intermediate_size);
    let activated = gelu_tanh(ops, &expanded);
    let reduced = ops.biased(&activated, &format!("{prefix}.fc2"), vision.intermediate_size, width);
    ops.add(&hidden, &reduced)
}

pub(crate) fn build(config: &Config) -> Result<Built, String> {
    let vision = &config.vision_config;
    let width = vision.hidden_size;
    let head_dim = (width / vision.num_heads) as i64;
    let merged = width * vision.spatial_merge_size * vision.spatial_merge_size;
    let mut ops = Ops::new();
    let patches = Dim::Named("patches");
    let pixels = ops.graph.input(
        "pixels",
        Dtype::Float32,
        &[patches, Dim::Fixed(config.patch_width() as i64)],
    );
    let corners = ops.graph.input("corners", Dtype::Int64, &[Dim::Fixed(4), patches]);
    let corner_weights = ops.graph.input(
        "corner_weights",
        Dtype::Float16,
        &[Dim::Fixed(4), patches, Dim::Fixed(1)],
    );
    let cos = ops.graph.input("cos", Dtype::Float32, &[patches, Dim::Fixed(head_dim)]);
    let sin = ops.graph.input("sin", Dtype::Float32, &[patches, Dim::Fixed(head_dim)]);
    let pixels = ops.cast(&pixels, Dtype::Float16);
    let embedded = ops.linear(&pixels, "patch", config.patch_width(), width);
    let bias = ops.weight("patch_bias", Dtype::Float16, &[width as i64]);
    let embedded = ops.add(&embedded, &bias);
    let table = ops.weight(
        "pos",
        Dtype::Float16,
        &[vision.num_position_embeddings as i64, width as i64],
    );
    let positions = ops.graph.op("Gather", &[&table, &corners], vec![int("axis", 0)]);
    let positions = ops.mul(&positions, &corner_weights);
    let axes = ops.graph.int64s(&[0]);
    let positions = ops.graph.op("ReduceSum", &[&positions, &axes], vec![int("keepdims", 0)]);
    let mut hidden = ops.add(&embedded, &positions);
    for index in 0..vision.depth {
        hidden = block(&mut ops, config, &hidden, &format!("v{index}"), &cos, &sin);
    }
    let normed = ops.layer_norm(&hidden, "merger.norm", width);
    let grouped = ops.reshape(&normed, &[-1, merged as i64]);
    let expanded = ops.biased(&grouped, "merger.fc1", merged, merged);
    let activated = gelu(&mut ops, &expanded);
    let output = ops.biased(&activated, "merger.fc2", merged, vision.out_hidden_size);
    let output = ops.cast(&output, Dtype::Float32);
    ops.graph.output(
        &output,
        "features",
        Dtype::Float32,
        &[Dim::Named("tokens"), Dim::Fixed(vision.out_hidden_size as i64)],
    );
    let Ops { graph, weights } = ops;
    Ok(Built {
        model: graph.build()?,
        weights,
    })
}
