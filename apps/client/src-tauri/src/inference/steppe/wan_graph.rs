use ort::editor::Model;

use super::{
    config::Config,
    graph::{group_count, Builder, CONDITION_EPSILON, EPSILON, FREQUENCY_DIM},
};
use crate::inference::{
    graph::{float, int, string, Dim, Dtype, Value},
    layers::Layers,
    wan_vae::LATENT_CHANNELS,
};

const RESIDUAL_STD_SPATIAL: [f32; LATENT_CHANNELS] = [
    0.129, 0.221, 0.170, 0.153, 0.334, 0.249, 0.156, 0.212, 0.141, 0.161, 0.131, 0.228, 0.207,
    0.338, 0.140, 0.214,
];
const RESIDUAL_STD_TEMPORAL: [f32; LATENT_CHANNELS] = [
    0.211, 0.360, 0.248, 0.285, 0.417, 0.349, 0.236, 0.299, 0.222, 0.302, 0.218, 0.387, 0.375,
    0.469, 0.244, 0.300,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Layout {
    pub(crate) spatial: bool,
    pub(crate) temporal: bool,
    pub(crate) source_frames: usize,
    pub(crate) source_side: usize,
}

impl Layout {
    pub(crate) fn target_frames(&self) -> usize {
        match self.temporal {
            true => 2 * self.source_frames - 1,
            false => self.source_frames,
        }
    }

    pub(crate) fn target_side(&self) -> usize {
        match self.spatial {
            true => 2 * self.source_side,
            false => self.source_side,
        }
    }
}

fn source_encoder(builder: &mut Builder, source: &Value, layout: &Layout) -> Value {
    let width = builder.config.source_encoder_width;
    let mut features = builder.layers.conv_same(
        source,
        "source_encoder.input_conv",
        LATENT_CHANNELS,
        width,
        3,
    );
    for index in 0..builder.config.source_encoder_blocks {
        features =
            builder.residual_block(&features, &format!("source_encoder.blocks.{index}"), width);
    }
    if layout.spatial {
        let normalized = builder.layers.group_norm(
            &features,
            "source_encoder.spatial_norm",
            width,
            group_count(width),
            EPSILON,
        );
        let activated = builder.layers.silu(&normalized);
        let expanded = builder.layers.conv_same(
            &activated,
            "source_encoder.spatial_upsample",
            width,
            4 * width,
            3,
        );
        features = builder.layers.graph.op(
            "DepthToSpace",
            &[&expanded],
            vec![int("blocksize", 2), string("mode", "CRD")],
        );
    }
    if layout.temporal {
        let frames = layout.source_frames as i64;
        let side = layout.target_side() as i64;
        let channels = width as i64;
        let first = builder.layers.slice(&features, 0, 0, 1);
        let earlier = builder.layers.slice(&features, 0, 0, frames - 1);
        let previous = builder
            .layers
            .graph
            .op("Concat", &[&first, &earlier], vec![int("axis", 0)]);
        let pair = builder
            .layers
            .graph
            .op("Concat", &[&features, &previous], vec![int("axis", 1)]);
        let phases = builder.layers.conv_same(
            &pair,
            "source_encoder.temporal_phases",
            2 * width,
            2 * width,
            1,
        );
        let phases = builder.layers.slice(&phases, 0, 1, frames);
        let phases = builder
            .layers
            .reshape(&phases, &[frames - 1, 2, channels, side, side]);
        let later = builder.layers.slice(&features, 0, 1, frames);
        let later = builder
            .layers
            .reshape(&later, &[frames - 1, 1, channels, side, side]);
        let rest = builder.layers.graph.op("Add", &[&later, &phases], vec![]);
        let rest = builder
            .layers
            .reshape(&rest, &[2 * (frames - 1), channels, side, side]);
        features = builder
            .layers
            .graph
            .op("Concat", &[&first, &rest], vec![int("axis", 0)]);
    }
    builder.layers.conv_same(
        &features,
        "source_encoder.output",
        width,
        builder.config.width,
        1,
    )
}

fn temporal_mixing(builder: &mut Builder, tokens: &Value, prefix: &str) -> Value {
    let width = builder.config.width;
    let dim = width as i64;
    let frames = builder.frames as i64;
    let projected = builder.layers.linear(
        tokens,
        &format!("{prefix}.temporal_input"),
        width,
        2 * width,
    );
    let gate = builder.layers.slice(&projected, 3, 0, dim);
    let value = builder.layers.slice(&projected, 3, dim, 2 * dim);
    let weight = builder
        .layers
        .parameter(&format!("{prefix}.temporal_weight"), &[2, dim]);
    let current = builder.layers.slice(&weight, 0, 0, 1);
    let delayed = builder.layers.slice(&weight, 0, 1, 2);
    let earlier = builder.layers.slice(&value, 0, 0, frames - 1);
    let pads = builder.layers.graph.int64s(&[1, 0, 0, 0, 0, 0, 0, 0]);
    let previous = builder.layers.graph.op("Pad", &[&earlier, &pads], vec![]);
    let present = builder.layers.graph.op("Mul", &[&value, &current], vec![]);
    let past = builder
        .layers
        .graph
        .op("Mul", &[&previous, &delayed], vec![]);
    let mixed = builder.layers.graph.op("Add", &[&present, &past], vec![]);
    let activated = builder.layers.silu(&gate);
    let gated = builder
        .layers
        .graph
        .op("Mul", &[&activated, &mixed], vec![]);
    builder
        .layers
        .linear(&gated, &format!("{prefix}.temporal_output"), width, width)
}

fn cast(builder: &mut Builder, value: &Value, dtype: Dtype) -> Value {
    let target = match dtype {
        Dtype::Float16 => 10,
        _ => 1,
    };
    builder
        .layers
        .graph
        .op("Cast", &[value], vec![int("to", target)])
}

fn stream_norm(builder: &mut Builder, tokens: &Value) -> Value {
    let width = builder.config.width;
    let ones = builder
        .layers
        .graph
        .floats(&vec![1.0; width], &[width as i64], Dtype::Float32);
    let normalized = builder.layers.graph.op(
        "LayerNormalization",
        &[tokens, &ones],
        vec![int("axis", -1), float("epsilon", EPSILON)],
    );
    cast(builder, &normalized, Dtype::Float16)
}

fn residual_update(builder: &mut Builder, tokens: &Value, gate: &Value, update: &Value) -> Value {
    let gated = builder.layers.graph.op("Mul", &[gate, update], vec![]);
    let gated = cast(builder, &gated, Dtype::Float32);
    builder.layers.graph.op("Add", &[tokens, &gated], vec![])
}

fn block(builder: &mut Builder, tokens: &Value, condition: &Value, index: usize) -> Value {
    let prefix = format!("blocks.{index}");
    let shifted = index % 2 == 1;
    let biases = builder.biases(index);
    let chunks = builder.chunks(condition, &format!("{prefix}.modulation.1"), 9);
    let normalized = stream_norm(builder, tokens);
    let modulated = builder.modulate(&normalized, &chunks[0], &chunks[1]);
    let bias = if shifted { &biases.1 } else { &biases.0 };
    let attended = builder.attention(
        &modulated,
        &prefix,
        ("spatial_qkv", "spatial_output"),
        shifted,
        bias,
    );
    let mut tokens = residual_update(builder, tokens, &chunks[2], &attended);
    if builder.frames > 1 {
        let normalized = stream_norm(builder, &tokens);
        let modulated = builder.modulate(&normalized, &chunks[3], &chunks[4]);
        let mixed = temporal_mixing(builder, &modulated, &prefix);
        tokens = residual_update(builder, &tokens, &chunks[5], &mixed);
    }
    let normalized = stream_norm(builder, &tokens);
    let modulated = builder.modulate(&normalized, &chunks[6], &chunks[7]);
    let fed = builder.feed_forward(&modulated, &prefix);
    residual_update(builder, &tokens, &chunks[8], &fed)
}

pub(crate) fn build(config: &Config, layout: &Layout) -> Result<(Model, Vec<String>), String> {
    let (frames, side) = (layout.target_frames(), layout.target_side());
    let mut builder = Builder {
        layers: Layers::new(Dtype::Float16),
        config,
        frames,
        side,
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
        &fixed(&[frames, LATENT_CHANNELS, side, side]),
    );
    let source = graph.input(
        "source",
        Dtype::Float16,
        &fixed(&[
            layout.source_frames,
            LATENT_CHANNELS,
            layout.source_side,
            layout.source_side,
        ]),
    );
    let embedding = |name: &str, graph: &mut crate::inference::graph::GraphBuilder, rows: usize| {
        graph.input(name, Dtype::Float16, &fixed(&[rows, FREQUENCY_DIM]))
    };
    let sigma = embedding("sigma_embedding", graph, 1);
    let hff = embedding("hff_embedding", graph, 1);
    let guidance = embedding("guidance_embedding", graph, 1);
    let frame = embedding("frame_embedding", graph, frames);

    let sigma = builder.projection(&sigma, "conditioning.sigma_projection");
    let hff = builder.projection(&hff, "conditioning.hff_projection");
    let guidance = builder.projection(&guidance, "conditioning.guidance_projection");
    let condition = builder.layers.graph.op("Add", &[&sigma, &hff], vec![]);
    let condition = builder
        .layers
        .graph
        .op("Add", &[&condition, &guidance], vec![]);
    let condition = cast(&mut builder, &condition, Dtype::Float32);
    let ones = builder.layers.graph.floats(
        &vec![1.0; config.condition_dim],
        &[config.condition_dim as i64],
        Dtype::Float32,
    );
    let condition = builder.layers.graph.op(
        "SimplifiedLayerNormalization",
        &[&condition, &ones],
        vec![int("axis", -1), float("epsilon", CONDITION_EPSILON)],
    );
    let condition = cast(&mut builder, &condition, Dtype::Float16);

    let mut aligned = source.clone();
    if layout.temporal {
        let indices: Vec<i64> = (0..frames as i64).map(|index| (index + 1) / 2).collect();
        let indices = builder.layers.graph.int64s(&indices);
        aligned = builder
            .layers
            .graph
            .op("Gather", &[&aligned, &indices], vec![int("axis", 0)]);
    }
    if layout.spatial {
        let scales = builder
            .layers
            .graph
            .floats(&[1.0, 1.0, 2.0, 2.0], &[4], Dtype::Float32);
        aligned = builder.layers.graph.op_with(
            "Resize",
            &[Some(&aligned), None, Some(&scales)],
            vec![
                string("mode", "linear"),
                string("coordinate_transformation_mode", "half_pixel"),
            ],
        );
    }
    let stacked = builder
        .layers
        .graph
        .op("Concat", &[&noise, &aligned], vec![int("axis", 1)]);
    let features =
        builder
            .layers
            .conv_same(&stacked, "input_conv", 2 * LATENT_CHANNELS, config.width, 3);
    let encoded = source_encoder(&mut builder, &source, layout);
    let features = builder
        .layers
        .graph
        .op("Add", &[&features, &encoded], vec![]);
    let frame = builder
        .layers
        .linear(&frame, "frame_projection.0", FREQUENCY_DIM, config.width);
    let frame = builder.layers.silu(&frame);
    let frame = builder
        .layers
        .linear(&frame, "frame_projection.2", config.width, config.width);
    let frame = builder
        .layers
        .reshape(&frame, &[frames as i64, 1, 1, config.width as i64]);
    let tokens = builder.layers.transpose(&features, &[0, 2, 3, 1]);
    let tokens = cast(&mut builder, &tokens, Dtype::Float32);
    let frame = cast(&mut builder, &frame, Dtype::Float32);
    let mut tokens = builder.layers.graph.op("Add", &[&tokens, &frame], vec![]);
    for index in 0..config.depth {
        tokens = block(&mut builder, &tokens, &condition, index);
    }
    let chunks = builder.chunks(&condition, "output_modulation.1", 2);
    let normalized = stream_norm(&mut builder, &tokens);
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
    let table = match layout.spatial {
        true => RESIDUAL_STD_SPATIAL,
        false => RESIDUAL_STD_TEMPORAL,
    };
    let deviation =
        builder
            .layers
            .graph
            .floats(&table, &[1, LATENT_CHANNELS as i64, 1, 1], Dtype::Float32);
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
        &fixed(&[frames, LATENT_CHANNELS, side, side]),
    );
    Ok((builder.layers.graph.build()?, builder.layers.weights))
}
