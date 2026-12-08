use crate::inference::{
    causal::{cache_name, next_cache_name, Graph, Segment},
    graph::{int, ints, Dim, Dtype, Value},
    layers::Layers,
};

pub(crate) const LATENT_CHANNELS: usize = 16;
pub(crate) const SCALE: usize = 8;
pub(crate) const TEMPORAL_SCALE: usize = 4;
const BASE: usize = 96;
const MULTIPLIERS: [usize; 4] = [1, 2, 4, 4];
const TEMPORAL_DOWNSAMPLE: [bool; 3] = [false, true, true];
const TEMPORAL_UPSAMPLE: [bool; 3] = [true, true, false];
const CACHE_FRAMES: usize = 2;
const NORM_EPSILON: f32 = 1e-12;

struct Shape {
    channels: usize,
    frames: usize,
    height: usize,
    width: usize,
}

struct Builder {
    layers: Layers,
    chunk: Segment,
    slots: usize,
    caches: Vec<(usize, Vec<usize>)>,
    updates: Vec<(usize, Value, Vec<usize>)>,
}

impl Builder {
    fn new(chunk: Segment) -> Self {
        Self {
            layers: Layers::new(Dtype::Float32),
            chunk,
            slots: 0,
            caches: Vec::new(),
            updates: Vec::new(),
        }
    }

    fn slot(&mut self) -> usize {
        self.slots += 1;
        self.slots - 1
    }

    fn cache(&mut self, slot: usize, dims: Vec<usize>) -> Value {
        let fixed: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value as i64)).collect();
        let value = self
            .layers
            .graph
            .input(&cache_name(slot), Dtype::Float32, &fixed);
        self.caches.push((slot, dims));
        value
    }

    fn rolling(&mut self, input: &Value, frames: usize, channels: usize, shape: &Shape) -> Value {
        let slot = self.slot();
        let dims = vec![frames, channels, shape.height, shape.width];
        let cache = self.cache(slot, dims.clone());
        let joined = self
            .layers
            .graph
            .op("Concat", &[&cache, input], vec![int("axis", 0)]);
        let next = self.layers.slice(&joined, 0, -(frames as i64), i64::MAX);
        self.updates.push((slot, next, dims));
        joined
    }

    fn temporal_conv(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        kernel: [usize; 2],
        stride: usize,
        frames: usize,
    ) -> Value {
        let weight = self.layers.parameter(
            &format!("{prefix}.weight"),
            &[
                channels.1 as i64,
                channels.0 as i64,
                kernel[0] as i64,
                kernel[1] as i64,
                kernel[1] as i64,
            ],
        );
        let bias = self
            .layers
            .parameter(&format!("{prefix}.bias"), &[channels.1 as i64]);
        let pad = (kernel[1] / 2) as i64;
        let squeeze = self.layers.graph.int64s(&[2]);
        let step = self.layers.graph.int64s(&[stride as i64]);
        let axis = self.layers.graph.int64s(&[0]);
        let mut sum: Option<Value> = None;
        for offset in 0..kernel[0] {
            let tap = self
                .layers
                .slice(&weight, 2, offset as i64, offset as i64 + 1);
            let tap = self.layers.graph.op("Squeeze", &[&tap, &squeeze], vec![]);
            let first = self.layers.graph.int64s(&[offset as i64]);
            let last = self
                .layers
                .graph
                .int64s(&[(offset + stride * (frames - 1) + 1) as i64]);
            let shifted =
                self.layers
                    .graph
                    .op("Slice", &[input, &first, &last, &axis, &step], vec![]);
            let mut inputs = vec![&shifted, &tap];
            if offset == 0 {
                inputs.push(&bias);
            }
            let term = self.layers.graph.op(
                "Conv",
                &inputs,
                vec![
                    ints("kernel_shape", &[kernel[1] as i64, kernel[1] as i64]),
                    ints("pads", &[pad, pad, pad, pad]),
                ],
            );
            sum = Some(match sum {
                Some(total) => self.layers.graph.op("Add", &[&total, &term], vec![]),
                None => term,
            });
        }
        sum.expect("temporal kernels have at least one tap")
    }

    fn frame_conv(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        stride: usize,
        pads: [usize; 4],
    ) -> Value {
        self.layers
            .conv(input, prefix, channels, 3, stride, pads, 1)
    }

    fn causal_conv(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        shape: &Shape,
    ) -> Value {
        let joined = self.rolling(input, CACHE_FRAMES, channels.0, shape);
        self.temporal_conv(&joined, prefix, channels, [3, 3], 1, shape.frames)
    }

    fn pointwise(&mut self, input: &Value, prefix: &str, channels: (usize, usize)) -> Value {
        let (inputs, outputs) = (channels.0 as i64, channels.1 as i64);
        let weight = self
            .layers
            .parameter(&format!("{prefix}.weight"), &[outputs, inputs, 1, 1, 1]);
        let weight = self.layers.reshape(&weight, &[outputs, inputs, 1, 1]);
        let bias = self.layers.parameter(&format!("{prefix}.bias"), &[outputs]);
        self.layers.graph.op(
            "Conv",
            &[input, &weight, &bias],
            vec![ints("kernel_shape", &[1, 1])],
        )
    }

    fn channel_norm(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: usize,
        gamma_rank: usize,
    ) -> Value {
        let axes = self.layers.graph.int64s(&[1]);
        let norm = self
            .layers
            .graph
            .op("ReduceL2", &[input, &axes], vec![int("keepdims", 1)]);
        let floor = self.layers.graph.scalar(NORM_EPSILON, Dtype::Float32);
        let norm = self.layers.graph.op("Max", &[&norm, &floor], vec![]);
        let normalized = self.layers.graph.op("Div", &[input, &norm], vec![]);
        let mut dims = vec![channels as i64];
        dims.extend(std::iter::repeat_n(1, gamma_rank - 1));
        let gamma = self.layers.parameter(&format!("{prefix}.gamma"), &dims);
        let gamma = self.layers.reshape(&gamma, &[channels as i64, 1, 1]);
        let root = self
            .layers
            .graph
            .scalar((channels as f32).sqrt(), Dtype::Float32);
        let gamma = self.layers.graph.op("Mul", &[&gamma, &root], vec![]);
        self.layers.graph.op("Mul", &[&normalized, &gamma], vec![])
    }

    fn residual(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        shape: &Shape,
    ) -> Value {
        let shortcut = if channels.0 == channels.1 {
            input.clone()
        } else {
            self.pointwise(input, &format!("{prefix}.conv_shortcut"), channels)
        };
        let hidden = self.channel_norm(input, &format!("{prefix}.norm1"), channels.0, 4);
        let hidden = self.layers.silu(&hidden);
        let hidden = self.causal_conv(&hidden, &format!("{prefix}.conv1"), channels, shape);
        let hidden = self.channel_norm(&hidden, &format!("{prefix}.norm2"), channels.1, 4);
        let hidden = self.layers.silu(&hidden);
        let hidden = self.causal_conv(
            &hidden,
            &format!("{prefix}.conv2"),
            (channels.1, channels.1),
            shape,
        );
        self.layers.graph.op("Add", &[&hidden, &shortcut], vec![])
    }

    fn attention(&mut self, input: &Value, prefix: &str, shape: &Shape) -> Value {
        let channels = shape.channels as i64;
        let frames = shape.frames as i64;
        let (height, width) = (shape.height as i64, shape.width as i64);
        let tokens = height * width;
        let hidden = self.channel_norm(input, &format!("{prefix}.norm"), shape.channels, 3);
        let qkv = self.layers.conv(
            &hidden,
            &format!("{prefix}.to_qkv"),
            (shape.channels, 3 * shape.channels),
            1,
            1,
            [0; 4],
            1,
        );
        let qkv = self
            .layers
            .reshape(&qkv, &[frames, 1, 3 * channels, tokens]);
        let qkv = self.layers.transpose(&qkv, &[0, 1, 3, 2]);
        let query = self.layers.slice(&qkv, 3, 0, channels);
        let key = self.layers.slice(&qkv, 3, channels, 2 * channels);
        let value = self.layers.slice(&qkv, 3, 2 * channels, 3 * channels);
        let attended = self
            .layers
            .attention(&query, &key, &value, None, shape.channels);
        let attended = self.layers.reshape(&attended, &[frames, tokens, channels]);
        let attended = self.layers.transpose(&attended, &[0, 2, 1]);
        let attended = self
            .layers
            .reshape(&attended, &[frames, channels, height, width]);
        let attended = self.layers.conv(
            &attended,
            &format!("{prefix}.proj"),
            (shape.channels, shape.channels),
            1,
            1,
            [0; 4],
            1,
        );
        self.layers.graph.op("Add", &[&attended, input], vec![])
    }

    fn middle(&mut self, input: &Value, prefix: &str, shape: &Shape) -> Value {
        let channels = (shape.channels, shape.channels);
        let hidden = self.residual(input, &format!("{prefix}.resnets.0"), channels, shape);
        let hidden = self.attention(&hidden, &format!("{prefix}.attentions.0"), shape);
        self.residual(&hidden, &format!("{prefix}.resnets.1"), channels, shape)
    }

    fn downsample(
        &mut self,
        input: &Value,
        prefix: &str,
        temporal: bool,
        shape: &mut Shape,
    ) -> Value {
        let channels = (shape.channels, shape.channels);
        let hidden = self.frame_conv(
            input,
            &format!("{prefix}.resample.1"),
            channels,
            2,
            [0, 0, 1, 1],
        );
        shape.height /= 2;
        shape.width /= 2;
        if !temporal {
            return hidden;
        }
        let slot = self.slot();
        let dims = vec![1, shape.channels, shape.height, shape.width];
        let last = self.layers.slice(&hidden, 0, -1, i64::MAX);
        if self.chunk == Segment::First {
            self.updates.push((slot, last, dims));
            return hidden;
        }
        let cache = self.cache(slot, dims.clone());
        self.updates.push((slot, last, dims));
        let joined = self
            .layers
            .graph
            .op("Concat", &[&cache, &hidden], vec![int("axis", 0)]);
        shape.frames /= 2;
        self.temporal_conv(
            &joined,
            &format!("{prefix}.time_conv"),
            channels,
            [3, 1],
            2,
            shape.frames,
        )
    }

    fn upsample(
        &mut self,
        input: &Value,
        prefix: &str,
        temporal: bool,
        shape: &mut Shape,
    ) -> Value {
        let mut hidden = input.clone();
        if temporal && self.chunk == Segment::First {
            self.slot();
        } else if temporal {
            let joined = self.rolling(input, CACHE_FRAMES, shape.channels, shape);
            let doubled = self.temporal_conv(
                &joined,
                &format!("{prefix}.time_conv"),
                (shape.channels, 2 * shape.channels),
                [3, 1],
                1,
                shape.frames,
            );
            shape.frames *= 2;
            hidden = self.layers.reshape(
                &doubled,
                &[
                    shape.frames as i64,
                    shape.channels as i64,
                    shape.height as i64,
                    shape.width as i64,
                ],
            );
        }
        let channels = shape.channels as i64;
        let (frames, height, width) =
            (shape.frames as i64, shape.height as i64, shape.width as i64);
        let spread = self
            .layers
            .reshape(&hidden, &[frames, channels, height, 1, width, 1]);
        let target = self
            .layers
            .graph
            .int64s(&[frames, channels, height, 2, width, 2]);
        let spread = self.layers.graph.op("Expand", &[&spread, &target], vec![]);
        let spread = self
            .layers
            .reshape(&spread, &[frames, channels, 2 * height, 2 * width]);
        shape.height *= 2;
        shape.width *= 2;
        let outputs = shape.channels / 2;
        let upsampled = self.frame_conv(
            &spread,
            &format!("{prefix}.resample.1"),
            (shape.channels, outputs),
            1,
            [1; 4],
        );
        shape.channels = outputs;
        upsampled
    }

    fn head(&mut self, input: &Value, prefix: &str, outputs: usize, shape: &Shape) -> Value {
        let hidden = self.channel_norm(input, &format!("{prefix}.norm_out"), shape.channels, 4);
        let hidden = self.layers.silu(&hidden);
        self.causal_conv(
            &hidden,
            &format!("{prefix}.conv_out"),
            (shape.channels, outputs),
            shape,
        )
    }

    fn finish(mut self, output: &Value, name: &str, dims: &[usize]) -> Result<Graph, String> {
        let fixed: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value as i64)).collect();
        self.layers
            .graph
            .output(output, name, Dtype::Float32, &fixed);
        let mut updates = Vec::new();
        for (slot, value, dims) in std::mem::take(&mut self.updates) {
            let fixed: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value as i64)).collect();
            self.layers
                .graph
                .output(&value, &next_cache_name(slot), Dtype::Float32, &fixed);
            updates.push((slot, dims));
        }
        Ok(Graph {
            weights: self.layers.weights,
            model: self.layers.graph.build()?,
            caches: self.caches,
            updates,
        })
    }
}

fn chunk_frames(chunk: Segment) -> usize {
    match chunk {
        Segment::First => 1,
        Segment::Rest => TEMPORAL_SCALE,
    }
}

pub(crate) fn encoder(chunk: Segment, height: usize, width: usize) -> Result<Graph, String> {
    let mut builder = Builder::new(chunk);
    let frames = chunk_frames(chunk);
    let dims = [frames, 3, height, width].map(|value| Dim::Fixed(value as i64));
    let video = builder.layers.graph.input("video", Dtype::Float32, &dims);
    let mut shape = Shape {
        channels: 3,
        frames,
        height,
        width,
    };
    let mut hidden = builder.causal_conv(&video, "encoder.conv_in", (3, BASE), &shape);
    shape.channels = BASE;
    let mut index = 0;
    for (stage, multiplier) in MULTIPLIERS.into_iter().enumerate() {
        for _ in 0..2 {
            let channels = (shape.channels, BASE * multiplier);
            hidden = builder.residual(
                &hidden,
                &format!("encoder.down_blocks.{index}"),
                channels,
                &shape,
            );
            shape.channels = channels.1;
            index += 1;
        }
        if let Some(temporal) = TEMPORAL_DOWNSAMPLE.get(stage) {
            hidden = builder.downsample(
                &hidden,
                &format!("encoder.down_blocks.{index}"),
                *temporal,
                &mut shape,
            );
            index += 1;
        }
    }
    hidden = builder.middle(&hidden, "encoder.mid_block", &shape);
    hidden = builder.head(&hidden, "encoder", 2 * LATENT_CHANNELS, &shape);
    hidden = builder.pointwise(
        &hidden,
        "quant_conv",
        (2 * LATENT_CHANNELS, 2 * LATENT_CHANNELS),
    );
    let mean = builder.layers.slice(&hidden, 1, 0, LATENT_CHANNELS as i64);
    builder.finish(
        &mean,
        "latents",
        &[1, LATENT_CHANNELS, height / SCALE, width / SCALE],
    )
}

pub(crate) fn decoder(chunk: Segment, height: usize, width: usize) -> Result<Graph, String> {
    let mut builder = Builder::new(chunk);
    let dims = [1, LATENT_CHANNELS, height, width].map(|value| Dim::Fixed(value as i64));
    let latents = builder.layers.graph.input("latents", Dtype::Float32, &dims);
    let mut shape = Shape {
        channels: LATENT_CHANNELS,
        frames: 1,
        height,
        width,
    };
    let hidden = builder.pointwise(
        &latents,
        "post_quant_conv",
        (LATENT_CHANNELS, LATENT_CHANNELS),
    );
    let top = BASE * MULTIPLIERS[3];
    let mut hidden =
        builder.causal_conv(&hidden, "decoder.conv_in", (LATENT_CHANNELS, top), &shape);
    shape.channels = top;
    hidden = builder.middle(&hidden, "decoder.mid_block", &shape);
    for (block, multiplier) in MULTIPLIERS.into_iter().rev().enumerate() {
        for index in 0..3 {
            let channels = (shape.channels, BASE * multiplier);
            hidden = builder.residual(
                &hidden,
                &format!("decoder.up_blocks.{block}.resnets.{index}"),
                channels,
                &shape,
            );
            shape.channels = channels.1;
        }
        if let Some(temporal) = TEMPORAL_UPSAMPLE.get(block) {
            hidden = builder.upsample(
                &hidden,
                &format!("decoder.up_blocks.{block}.upsamplers.0"),
                *temporal,
                &mut shape,
            );
        }
    }
    hidden = builder.head(&hidden, "decoder", 3, &shape);
    let lowest = builder.layers.graph.scalar(-1.0, Dtype::Float32);
    let highest = builder.layers.graph.scalar(1.0, Dtype::Float32);
    let video = builder
        .layers
        .graph
        .op("Clip", &[&hidden, &lowest, &highest], vec![]);
    let frames = chunk_frames(chunk);
    builder.finish(&video, "video", &[frames, 3, height * SCALE, width * SCALE])
}
