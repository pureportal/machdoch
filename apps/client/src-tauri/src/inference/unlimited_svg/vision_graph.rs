use ort::editor::Model;

use super::{CANVAS, EMBEDDINGS, GRID, TEXT_WIDTH};
use crate::inference::{
    graph::{float, int, Dim, Dtype, Value},
    layers::Layers,
};

const DETAIL_LAYERS: usize = 12;
const DETAIL_WIDTH: usize = 768;
const DETAIL_HEADS: usize = 12;
const DETAIL_SIDE: i64 = 128;
const DETAIL_PATCH: usize = 16;
const DETAIL_EPSILON: f32 = 1e-6;
const WINDOW: i64 = 14;
const WINDOWS: i64 = 10;
const GLOBAL_LAYERS: [usize; 4] = [2, 5, 8, 11];
const GLOBAL_ROWS: i64 = 8;
const NECK_CHANNELS: usize = 256;
const FEATURE_CHANNELS: [usize; 2] = [512, 1024];
const CONTEXT_LAYERS: usize = 24;
const CONTEXT_WIDTH: usize = 1024;
const CONTEXT_HEADS: usize = 16;
const CONTEXT_EPSILON: f32 = 1e-5;
const QUICK_GELU: f32 = 1.702;

struct Heads {
    query: Value,
    key: Value,
    value: Value,
}

fn concat(layers: &mut Layers, inputs: &[&Value], axis: i64) -> Value {
    layers.graph.op("Concat", inputs, vec![int("axis", axis)])
}

fn add(layers: &mut Layers, left: &Value, right: &Value) -> Value {
    layers.graph.op("Add", &[left, right], vec![])
}

fn normalize(
    layers: &mut Layers,
    input: &Value,
    prefix: &str,
    width: usize,
    epsilon: f32,
) -> Value {
    let scale = layers.parameter(&format!("{prefix}.weight"), &[width as i64]);
    let bias = layers.parameter(&format!("{prefix}.bias"), &[width as i64]);
    layers.graph.op(
        "LayerNormalization",
        &[input, &scale, &bias],
        vec![int("axis", -1), float("epsilon", epsilon)],
    )
}

fn gelu(layers: &mut Layers, input: &Value) -> Value {
    let root = layers
        .graph
        .scalar(std::f32::consts::FRAC_1_SQRT_2, layers.dtype);
    let scaled = layers.graph.op("Mul", &[input, &root], vec![]);
    let error = layers.graph.op("Erf", &[&scaled], vec![]);
    let one = layers.graph.scalar(1.0, layers.dtype);
    let gate = add(layers, &error, &one);
    let half = layers.graph.scalar(0.5, layers.dtype);
    let halved = layers.graph.op("Mul", &[input, &half], vec![]);
    layers.graph.op("Mul", &[&halved, &gate], vec![])
}

fn quick_gelu(layers: &mut Layers, input: &Value) -> Value {
    let slope = layers.graph.scalar(QUICK_GELU, layers.dtype);
    let scaled = layers.graph.op("Mul", &[input, &slope], vec![]);
    let gate = layers.graph.op("Sigmoid", &[&scaled], vec![]);
    layers.graph.op("Mul", &[input, &gate], vec![])
}

fn split_heads(
    layers: &mut Layers,
    input: &Value,
    prefix: &str,
    width: usize,
    [batches, positions, heads]: [i64; 3],
) -> Heads {
    let head_width = width as i64 / heads;
    let projected = layers.linear(input, prefix, width, 3 * width);
    let projected = layers.reshape(&projected, &[batches, positions, 3, heads, head_width]);
    let projected = layers.transpose(&projected, &[2, 0, 3, 1, 4]);
    let mut part = |index| {
        let part = layers.slice(&projected, 0, index, index + 1);
        layers.reshape(&part, &[batches, heads, positions, head_width])
    };
    Heads {
        query: part(0),
        key: part(1),
        value: part(2),
    }
}

fn join_heads(
    layers: &mut Layers,
    input: &Value,
    prefix: &str,
    width: usize,
    shape: &[i64],
) -> Value {
    let joined = layers.transpose(input, &[0, 2, 1, 3]);
    let joined = layers.reshape(&joined, shape);
    layers.linear(&joined, prefix, width, width)
}

fn detail_attention(
    layers: &mut Layers,
    input: &Value,
    prefix: &str,
    [batches, side, rows]: [i64; 3],
) -> Value {
    let heads = DETAIL_HEADS as i64;
    let head_width = DETAIL_WIDTH as i64 / heads;
    let positions = side * side;
    let parts = split_heads(
        layers,
        input,
        &format!("{prefix}.qkv"),
        DETAIL_WIDTH,
        [batches, positions, heads],
    );
    let grid = layers.reshape(&parts.query, &[batches * heads, side, side, head_width]);
    let table = [side, head_width, side];
    let vertical = layers.parameter(&format!("{prefix}.pos_h.weight"), &table);
    let vertical = layers.graph.op("MatMul", &[&grid, &vertical], vec![]);
    let turned = layers.transpose(&grid, &[0, 2, 1, 3]);
    let horizontal = layers.parameter(&format!("{prefix}.pos_w.weight"), &table);
    let horizontal = layers.graph.op("MatMul", &[&turned, &horizontal], vec![]);
    let horizontal = layers.transpose(&horizontal, &[0, 2, 1, 3]);
    let count = rows * side;
    let blocks: Vec<Value> = (0..side)
        .step_by(rows as usize)
        .map(|start| {
            let query = layers.slice(&parts.query, 2, start * side, start * side + count);
            let vertical = layers.slice(&vertical, 1, start, start + rows);
            let vertical = layers.reshape(&vertical, &[batches * heads, count, side, 1]);
            let horizontal = layers.slice(&horizontal, 1, start, start + rows);
            let horizontal = layers.reshape(&horizontal, &[batches * heads, count, 1, side]);
            let bias = add(layers, &vertical, &horizontal);
            let bias = layers.reshape(&bias, &[batches, heads, count, positions]);
            layers.attention(
                &query,
                &parts.key,
                &parts.value,
                Some(&bias),
                head_width as usize,
            )
        })
        .collect();
    let attended = match &blocks[..] {
        [whole] => whole.clone(),
        _ => concat(layers, &blocks.iter().collect::<Vec<_>>(), 2),
    };
    join_heads(
        layers,
        &attended,
        &format!("{prefix}.out"),
        DETAIL_WIDTH,
        &[batches, side, side, DETAIL_WIDTH as i64],
    )
}

fn window_attention(layers: &mut Layers, input: &Value, prefix: &str) -> Value {
    let width = DETAIL_WIDTH as i64;
    let padded = WINDOWS * WINDOW;
    let missing = padded - DETAIL_SIDE;
    let pads = layers.graph.int64s(&[0, 0, 0, 0, 0, missing, missing, 0]);
    let windows = layers.graph.op("Pad", &[input, &pads], vec![]);
    let windows = layers.reshape(&windows, &[WINDOWS, WINDOW, WINDOWS, WINDOW, width]);
    let windows = layers.transpose(&windows, &[0, 2, 1, 3, 4]);
    let windows = layers.reshape(&windows, &[WINDOWS * WINDOWS, WINDOW, WINDOW, width]);
    let attended = detail_attention(
        layers,
        &windows,
        prefix,
        [WINDOWS * WINDOWS, WINDOW, WINDOW],
    );
    let attended = layers.reshape(&attended, &[WINDOWS, WINDOWS, WINDOW, WINDOW, width]);
    let attended = layers.transpose(&attended, &[0, 2, 1, 3, 4]);
    let attended = layers.reshape(&attended, &[1, padded, padded, width]);
    let attended = layers.slice(&attended, 1, 0, DETAIL_SIDE);
    layers.slice(&attended, 2, 0, DETAIL_SIDE)
}

fn detail_layer(layers: &mut Layers, input: &Value, index: usize) -> Value {
    let prefix = format!("v.sam.blk.{index}");
    let normed = normalize(
        layers,
        input,
        &format!("{prefix}.pre_ln"),
        DETAIL_WIDTH,
        DETAIL_EPSILON,
    );
    let attention = format!("{prefix}.attn");
    let attended = if GLOBAL_LAYERS.contains(&index) {
        detail_attention(layers, &normed, &attention, [1, DETAIL_SIDE, GLOBAL_ROWS])
    } else {
        window_attention(layers, &normed, &attention)
    };
    let hidden = add(layers, input, &attended);
    let normed = normalize(
        layers,
        &hidden,
        &format!("{prefix}.post_ln"),
        DETAIL_WIDTH,
        DETAIL_EPSILON,
    );
    let expanded = layers.linear(
        &normed,
        &format!("{prefix}.mlp.lin1"),
        DETAIL_WIDTH,
        4 * DETAIL_WIDTH,
    );
    let activated = gelu(layers, &expanded);
    let reduced = layers.linear(
        &activated,
        &format!("{prefix}.mlp.lin2"),
        4 * DETAIL_WIDTH,
        DETAIL_WIDTH,
    );
    add(layers, &hidden, &reduced)
}

fn normalize_channels(layers: &mut Layers, input: &Value, prefix: &str) -> Value {
    let last = layers.transpose(input, &[0, 2, 3, 1]);
    let normed = normalize(layers, &last, prefix, NECK_CHANNELS, DETAIL_EPSILON);
    layers.transpose(&normed, &[0, 3, 1, 2])
}

fn detail_features(layers: &mut Layers, pixels: &Value) -> Value {
    let patches = layers.conv(
        pixels,
        "v.sam.patch_embd",
        (3, DETAIL_WIDTH),
        DETAIL_PATCH,
        DETAIL_PATCH,
        [0; 4],
        1,
    );
    let patches = layers.transpose(&patches, &[0, 2, 3, 1]);
    let positions = layers.parameter(
        "v.sam.pos_embd.weight",
        &[1, DETAIL_SIDE, DETAIL_SIDE, DETAIL_WIDTH as i64],
    );
    let mut hidden = add(layers, &patches, &positions);
    for index in 0..DETAIL_LAYERS {
        hidden = detail_layer(layers, &hidden, index);
    }
    let hidden = layers.transpose(&hidden, &[0, 3, 1, 2]);
    let hidden = layers.conv_same(&hidden, "v.sam.neck.0", DETAIL_WIDTH, NECK_CHANNELS, 1);
    let hidden = normalize_channels(layers, &hidden, "v.sam.neck.1");
    let hidden = layers.conv_same(&hidden, "v.sam.neck.2", NECK_CHANNELS, NECK_CHANNELS, 3);
    let hidden = normalize_channels(layers, &hidden, "v.sam.neck.3");
    let [middle, last] = FEATURE_CHANNELS;
    let hidden = layers.conv(
        &hidden,
        "v.sam.net_2",
        (NECK_CHANNELS, middle),
        3,
        2,
        [1; 4],
        1,
    );
    let hidden = layers.conv(&hidden, "v.sam.net_3", (middle, last), 3, 2, [1; 4], 1);
    let flat = layers.reshape(&hidden, &[last as i64, (GRID * GRID) as i64]);
    layers.transpose(&flat, &[1, 0])
}

fn context_layer(layers: &mut Layers, input: &Value, index: usize) -> Value {
    let prefix = format!("v.blk.{index}");
    let width = CONTEXT_WIDTH;
    let positions = (GRID * GRID + 1) as i64;
    let normed = normalize(
        layers,
        input,
        &format!("{prefix}.ln1"),
        width,
        CONTEXT_EPSILON,
    );
    let parts = split_heads(
        layers,
        &normed,
        &format!("{prefix}.attn_qkv"),
        width,
        [1, positions, CONTEXT_HEADS as i64],
    );
    let attended = layers.attention(
        &parts.query,
        &parts.key,
        &parts.value,
        None,
        width / CONTEXT_HEADS,
    );
    let attended = join_heads(
        layers,
        &attended,
        &format!("{prefix}.attn_out"),
        width,
        &[positions, width as i64],
    );
    let hidden = add(layers, input, &attended);
    let normed = normalize(
        layers,
        &hidden,
        &format!("{prefix}.ln2"),
        width,
        CONTEXT_EPSILON,
    );
    let expanded = layers.linear(&normed, &format!("{prefix}.ffn_up"), width, 4 * width);
    let activated = quick_gelu(layers, &expanded);
    let reduced = layers.linear(&activated, &format!("{prefix}.ffn_down"), 4 * width, width);
    add(layers, &hidden, &reduced)
}

fn context_features(layers: &mut Layers, patches: &Value) -> Value {
    let width = CONTEXT_WIDTH as i64;
    let patch_count = (GRID * GRID) as i64;
    let class = layers.parameter("v.class_embd", &[width]);
    let class = layers.reshape(&class, &[1, width]);
    let tokens = concat(layers, &[&class, patches], 0);
    let positions = layers.parameter("v.position_embd.weight", &[patch_count + 1, width]);
    let hidden = add(layers, &tokens, &positions);
    let mut hidden = normalize(layers, &hidden, "v.pre_ln", CONTEXT_WIDTH, CONTEXT_EPSILON);
    for index in 0..CONTEXT_LAYERS {
        hidden = context_layer(layers, &hidden, index);
    }
    layers.slice(&hidden, 0, 1, patch_count + 1)
}

pub(super) fn build() -> Result<(Model, Vec<String>), String> {
    let mut layers = Layers::new(Dtype::Float16);
    let side = CANVAS as i64;
    let pixels = layers.graph.input(
        "pixels",
        Dtype::Float16,
        &[1, 3, side, side].map(Dim::Fixed),
    );
    let details = detail_features(&mut layers, &pixels);
    let context = context_features(&mut layers, &details);
    let features = concat(&mut layers, &[&context, &details], 1);
    let projected = layers.linear(
        &features,
        "mm.model.fc",
        CONTEXT_WIDTH + FEATURE_CHANNELS[1],
        TEXT_WIDTH,
    );
    let (grid, width) = (GRID as i64, TEXT_WIDTH as i64);
    let rows = layers.reshape(&projected, &[grid, grid, width]);
    let row_end = layers.parameter("v.image_newline", &[width]);
    let row_ends = layers.graph.int64s(&[grid, 1, width]);
    let row_ends = layers.graph.op("Expand", &[&row_end, &row_ends], vec![]);
    let rows = concat(&mut layers, &[&rows, &row_ends], 1);
    let rows = layers.reshape(&rows, &[grid * (grid + 1), width]);
    let image_end = layers.parameter("v.view_seperator", &[1, width]);
    let embeddings = concat(&mut layers, &[&rows, &image_end], 0);
    let embeddings = layers.graph.op("Cast", &[&embeddings], vec![int("to", 1)]);
    layers.graph.output(
        &embeddings,
        "embeddings",
        Dtype::Float32,
        &[EMBEDDINGS as i64, width].map(Dim::Fixed),
    );
    let Layers { graph, weights, .. } = layers;
    Ok((graph.build()?, weights))
}
