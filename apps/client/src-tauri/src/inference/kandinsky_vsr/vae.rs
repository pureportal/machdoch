use crate::inference::{
    causal::{cache_name, next_cache_name, Graph, Segment},
    graph::{int, ints, string, Dim, Dtype, Value},
    layers::Layers,
};

pub(crate) const LATENT_CHANNELS: usize = 64;
pub(crate) const ENCODER_WIDTHS: [usize; 5] = [16, 128, 256, 512, 1024];
pub(crate) const DECODER_WIDTHS: [usize; 5] = [16, 256, 512, 1024, 2048];
pub(crate) const SPATIAL_SCALE: usize = 16;
pub(crate) const TEMPORAL_SCALE: usize = 4;
const SEGMENT_FRAMES: usize = 16;
const BLOCKS: usize = 2;
const NORM_EPSILON: f32 = 1e-12;

#[derive(Clone, Copy)]
struct Shape {
    channels: usize,
    frames: usize,
    height: usize,
    width: usize,
}

struct Conditioning {
    latents: Value,
    frames: usize,
    height: usize,
}

struct Builder {
    layers: Layers,
    segment: Segment,
    first: Option<Value>,
    slots: usize,
    caches: Vec<(usize, Vec<usize>)>,
    updates: Vec<(usize, Value, Vec<usize>)>,
}

impl Builder {
    fn new(segment: Segment) -> Self {
        Self {
            layers: Layers::new(Dtype::Float32),
            segment,
            first: None,
            slots: 0,
            caches: Vec::new(),
            updates: Vec::new(),
        }
    }

    fn weight(&mut self, name: &str, dims: &[i64]) -> Value {
        let stored = self.layers.typed_parameter(name, dims, Dtype::Float16);
        self.layers
            .graph
            .op("Cast", &[&stored], vec![int("to", 1)])
    }

    fn concat(&mut self, values: &[&Value], axis: i64) -> Value {
        self.layers
            .graph
            .op("Concat", values, vec![int("axis", axis)])
    }

    fn add(&mut self, left: &Value, right: &Value) -> Value {
        self.layers.graph.op("Add", &[left, right], vec![])
    }

    fn causal_conv(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        kernel: [usize; 2],
        stride: usize,
        shape: &mut Shape,
    ) -> Result<Value, String> {
        let [time_kernel, space_kernel] = kernel;
        let slot = self.slots;
        self.slots += 1;
        let cache_dims = |frames: usize| vec![frames, channels.0, shape.height, shape.width];
        let steady = if stride == 1 { time_kernel - 1 } else { 0 };
        let (sequence, padding) = match self.segment {
            Segment::First => {
                let first = self.layers.slice(input, 0, 0, 1);
                let mut parts = vec![first; time_kernel - 1];
                parts.push(input.clone());
                let references: Vec<&Value> = parts.iter().collect();
                (self.concat(&references, 0), time_kernel - 1)
            }
            Segment::Rest if steady > 0 => {
                let dims: Vec<Dim> = cache_dims(steady)
                    .iter()
                    .map(|value| Dim::Fixed(*value as i64))
                    .collect();
                let cache = self
                    .layers
                    .graph
                    .input(&cache_name(slot), Dtype::Float32, &dims);
                self.caches.push((slot, cache_dims(steady)));
                let padding = match self.first.clone() {
                    Some(first) => {
                        let frame = self.layers.slice(input, 0, 0, 1);
                        let dims: Vec<i64> =
                            cache_dims(steady).iter().map(|value| *value as i64).collect();
                        let dims = self.layers.graph.int64s(&dims);
                        let repeated = self.layers.graph.op("Expand", &[&frame, &dims], vec![]);
                        self.layers
                            .graph
                            .op("Where", &[&first, &repeated, &cache], vec![])
                    }
                    None => cache,
                };
                (self.concat(&[&padding, input], 0), steady)
            }
            Segment::Rest => (input.clone(), 0),
        };
        let length = padding + shape.frames;
        let outputs = (length - time_kernel) / stride + 1;
        let leftover = length - stride * outputs;
        if leftover != steady {
            return Err(format!("{prefix} cannot carry its causal state across segments"));
        }
        if leftover > 0 {
            let next = self
                .layers
                .slice(&sequence, 0, (length - leftover) as i64, length as i64);
            self.updates.push((slot, next, cache_dims(leftover)));
        }
        let tap_dims = [
            channels.1 as i64,
            channels.0 as i64,
            space_kernel as i64,
            space_kernel as i64,
        ];
        let bias = self.weight(&format!("{prefix}.conv.bias"), &[channels.1 as i64]);
        let axis = self.layers.graph.int64s(&[0]);
        let step = self.layers.graph.int64s(&[stride as i64]);
        let pad = (space_kernel / 2) as i64;
        let mut sum: Option<Value> = None;
        for offset in 0..time_kernel {
            let tap_name = match time_kernel {
                1 => format!("{prefix}.conv.weight"),
                _ => format!("{prefix}.conv.weight.tap{offset}"),
            };
            let tap = self.weight(&tap_name, &tap_dims);
            let first = self.layers.graph.int64s(&[offset as i64]);
            let last = self
                .layers
                .graph
                .int64s(&[(offset + stride * (outputs - 1) + 1) as i64]);
            let frames =
                self.layers
                    .graph
                    .op("Slice", &[&sequence, &first, &last, &axis, &step], vec![]);
            let mut inputs = vec![&frames, &tap];
            if offset == 0 {
                inputs.push(&bias);
            }
            let term = self.layers.graph.op(
                "Conv",
                &inputs,
                vec![
                    ints("kernel_shape", &[space_kernel as i64, space_kernel as i64]),
                    ints("pads", &[pad, pad, pad, pad]),
                ],
            );
            sum = Some(match sum {
                Some(total) => self.add(&total, &term),
                None => term,
            });
        }
        shape.frames = outputs;
        shape.channels = channels.1;
        sum.ok_or_else(|| format!("{prefix} has no temporal taps"))
    }

    fn pointwise(&mut self, input: &Value, prefix: &str, channels: (usize, usize)) -> Value {
        let (inputs, outputs) = (channels.0 as i64, channels.1 as i64);
        let weight = self.weight(&format!("{prefix}.weight"), &[outputs, inputs, 1, 1]);
        let bias = self.weight(&format!("{prefix}.bias"), &[outputs]);
        self.layers.graph.op(
            "Conv",
            &[input, &weight, &bias],
            vec![ints("kernel_shape", &[1, 1])],
        )
    }

    fn spatial_conv(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        stride: usize,
    ) -> Value {
        let (inputs, outputs) = (channels.0 as i64, channels.1 as i64);
        let weight = self.weight(&format!("{prefix}.weight"), &[outputs, inputs, 3, 3]);
        let bias = self.weight(&format!("{prefix}.bias"), &[outputs]);
        self.layers.graph.op(
            "Conv",
            &[input, &weight, &bias],
            vec![
                ints("kernel_shape", &[3, 3]),
                ints("strides", &[stride as i64, stride as i64]),
                ints("pads", &[1, 1, 2 - stride as i64, 2 - stride as i64]),
            ],
        )
    }

    fn rms_norm(&mut self, input: &Value, gamma: &str, channels: usize) -> Value {
        let axes = self.layers.graph.int64s(&[1]);
        let norm = self
            .layers
            .graph
            .op("ReduceL2", &[input, &axes], vec![int("keepdims", 1)]);
        let floor = self.layers.graph.scalar(NORM_EPSILON, Dtype::Float32);
        let norm = self.layers.graph.op("Max", &[&norm, &floor], vec![]);
        let normalized = self.layers.graph.op("Div", &[input, &norm], vec![]);
        let gamma = self.weight(gamma, &[channels as i64, 1, 1, 1]);
        let gamma = self.layers.reshape(&gamma, &[channels as i64, 1, 1]);
        let root = self
            .layers
            .graph
            .scalar((channels as f32).sqrt(), Dtype::Float32);
        let gamma = self.layers.graph.op("Mul", &[&gamma, &root], vec![]);
        self.layers.graph.op("Mul", &[&normalized, &gamma], vec![])
    }

    fn nearest(&mut self, input: &Value, factor: usize) -> Value {
        if factor == 1 {
            return input.clone();
        }
        let scale = factor as f32;
        let scales = self
            .layers
            .graph
            .floats(&[1.0, 1.0, scale, scale], &[4], Dtype::Float32);
        self.layers.graph.op_with(
            "Resize",
            &[Some(input), None, Some(&scales)],
            vec![
                string("mode", "nearest"),
                string("coordinate_transformation_mode", "half_pixel"),
            ],
        )
    }

    fn condition(
        &mut self,
        conditioning: &Conditioning,
        prefix: &str,
        shape: Shape,
    ) -> Result<Value, String> {
        let projected = self.pointwise(
            &conditioning.latents,
            prefix,
            (LATENT_CHANNELS, shape.channels),
        );
        let latent_frames = conditioning.frames;
        let indices: Vec<i64> = match self.segment {
            Segment::First if latent_frames == 1 => vec![0; shape.frames],
            Segment::First => {
                let repeat = (shape.frames - 1) / (latent_frames - 1);
                std::iter::once(0)
                    .chain((0..shape.frames - 1).map(|index| (1 + index / repeat) as i64))
                    .collect()
            }
            Segment::Rest => {
                let repeat = shape.frames / latent_frames;
                (0..shape.frames).map(|index| (index / repeat) as i64).collect()
            }
        };
        if indices.iter().any(|index| *index as usize >= latent_frames) {
            return Err(format!("{prefix} cannot align the latent frames"));
        }
        let indices = self.layers.graph.int64s(&indices);
        let gathered = self
            .layers
            .graph
            .op("Gather", &[&projected, &indices], vec![int("axis", 0)]);
        let factor = shape.height / conditioning.height;
        Ok(self.nearest(&gathered, factor))
    }

    fn spatial_norm(
        &mut self,
        input: &Value,
        prefix: &str,
        shape: Shape,
        conditioning: &Conditioning,
    ) -> Result<Value, String> {
        let normalized = self.rms_norm(
            input,
            &format!("{prefix}.norm_layer.gamma"),
            shape.channels,
        );
        let scale = self.condition(conditioning, &format!("{prefix}.conv_y"), shape)?;
        let shift = self.condition(conditioning, &format!("{prefix}.conv_b"), shape)?;
        let scaled = self.layers.graph.op("Mul", &[&normalized, &scale], vec![]);
        Ok(self.add(&scaled, &shift))
    }

    fn resnet(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        shape: &mut Shape,
        conditioning: Option<&Conditioning>,
    ) -> Result<Value, String> {
        let entry = *shape;
        let hidden = match conditioning {
            Some(conditioning) => {
                self.spatial_norm(input, &format!("{prefix}.norm1"), entry, conditioning)?
            }
            None => self.rms_norm(input, &format!("{prefix}.norm1.gamma"), channels.0),
        };
        let hidden = self.layers.silu(&hidden);
        let hidden = self.causal_conv(
            &hidden,
            &format!("{prefix}.conv1"),
            channels,
            [3, 3],
            1,
            shape,
        )?;
        let hidden = match conditioning {
            Some(conditioning) => {
                self.spatial_norm(&hidden, &format!("{prefix}.norm2"), *shape, conditioning)?
            }
            None => self.rms_norm(&hidden, &format!("{prefix}.norm2.gamma"), channels.1),
        };
        let hidden = self.layers.silu(&hidden);
        let hidden = self.causal_conv(
            &hidden,
            &format!("{prefix}.conv2"),
            (channels.1, channels.1),
            [3, 3],
            1,
            shape,
        )?;
        let shortcut = match channels.0 == channels.1 {
            true => input.clone(),
            false => self.pointwise(input, &format!("{prefix}.nin_shortcut"), channels),
        };
        Ok(self.add(&shortcut, &hidden))
    }

    fn average_pairs(&mut self, input: &Value, shape: Shape, frames: usize) -> Value {
        let paired = self.layers.reshape(
            input,
            &[
                (frames / 2) as i64,
                2,
                shape.channels as i64,
                shape.height as i64,
                shape.width as i64,
            ],
        );
        let axes = self.layers.graph.int64s(&[1]);
        self.layers
            .graph
            .op("ReduceMean", &[&paired, &axes], vec![int("keepdims", 0)])
    }

    fn downsample(
        &mut self,
        input: &Value,
        prefix: &str,
        temporal: bool,
        shape: &mut Shape,
    ) -> Result<Value, String> {
        let channels = shape.channels;
        let (frames, height, width) = (
            shape.frames as i64,
            shape.height as i64,
            shape.width as i64,
        );
        let unshuffled = self.layers.reshape(
            input,
            &[frames, channels as i64, height / 2, 2, width / 2, 2],
        );
        let axes = self.layers.graph.int64s(&[5]);
        let unshuffled =
            self.layers
                .graph
                .op("ReduceMean", &[&unshuffled, &axes], vec![int("keepdims", 0)]);
        let unshuffled = self.layers.transpose(&unshuffled, &[0, 1, 3, 2, 4]);
        let unshuffled = self.layers.reshape(
            &unshuffled,
            &[frames, 2 * channels as i64, height / 2, width / 2],
        );
        let strided = self.spatial_conv(
            input,
            &format!("{prefix}.spatial_conv"),
            (channels, 2 * channels),
            2,
        );
        let mut hidden = self.add(&strided, &unshuffled);
        shape.channels = 2 * channels;
        shape.height /= 2;
        shape.width /= 2;
        let channels = shape.channels;
        if temporal {
            let pooled = match self.segment {
                Segment::First => {
                    let first = self.layers.slice(&hidden, 0, 0, 1);
                    if shape.frames == 1 {
                        first
                    } else {
                        let rest = self.layers.slice(&hidden, 0, 1, frames);
                        let averaged = self.average_pairs(&rest, *shape, shape.frames - 1);
                        self.concat(&[&first, &averaged], 0)
                    }
                }
                Segment::Rest => self.average_pairs(&hidden, *shape, shape.frames),
            };
            let mut conv_shape = *shape;
            let convolved = self.causal_conv(
                &hidden,
                &format!("{prefix}.temporal_conv.0"),
                (channels, channels),
                [2, 1],
                1,
                &mut conv_shape,
            )?;
            let convolved = self.causal_conv(
                &convolved,
                &format!("{prefix}.temporal_conv.1"),
                (channels, channels),
                [2, 1],
                2,
                &mut conv_shape,
            )?;
            hidden = self.add(&convolved, &pooled);
            shape.frames = conv_shape.frames;
        }
        Ok(self.pointwise(&hidden, &format!("{prefix}.linear"), (channels, channels)))
    }

    fn upsample(
        &mut self,
        input: &Value,
        prefix: &str,
        temporal: bool,
        shape: &mut Shape,
    ) -> Result<Value, String> {
        let channels = shape.channels;
        let mut hidden = input.clone();
        if temporal {
            let frames = shape.frames as i64;
            let (height, width) = (shape.height as i64, shape.width as i64);
            let spread = self
                .layers
                .reshape(input, &[frames, 1, channels as i64, height, width]);
            let target = self
                .layers
                .graph
                .int64s(&[frames, 2, channels as i64, height, width]);
            let spread = self
                .layers
                .graph
                .op("Expand", &[&spread, &target], vec![]);
            let mut repeated = self
                .layers
                .reshape(&spread, &[2 * frames, channels as i64, height, width]);
            shape.frames *= 2;
            if self.segment == Segment::First {
                repeated = self.layers.slice(&repeated, 0, 1, 2 * frames);
                shape.frames -= 1;
            }
            let mut conv_shape = *shape;
            let convolved = self.causal_conv(
                &repeated,
                &format!("{prefix}.temporal_conv"),
                (channels, channels),
                [3, 1],
                1,
                &mut conv_shape,
            )?;
            hidden = self.add(&convolved, &repeated);
        }
        let hidden = self.nearest(&hidden, 2);
        shape.height *= 2;
        shape.width *= 2;
        let refined = self.spatial_conv(
            &hidden,
            &format!("{prefix}.spatial_conv"),
            (channels, channels),
            1,
        );
        let hidden = self.add(&hidden, &refined);
        Ok(self.pointwise(&hidden, &format!("{prefix}.linear"), (channels, channels)))
    }

    fn finish(
        mut self,
        output: &Value,
        name: &str,
        dims: [usize; 4],
    ) -> Result<Graph, String> {
        let fixed = dims.map(|value| Dim::Fixed(value as i64));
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
            model: self.layers.graph.build()?,
            weights: self.layers.weights,
            caches: self.caches,
            updates,
        })
    }
}

pub(crate) fn segment_frames(segment: Segment) -> usize {
    match segment {
        Segment::First => SEGMENT_FRAMES + 1,
        Segment::Rest => SEGMENT_FRAMES,
    }
}

pub(crate) fn encoder(segment: Segment, height: usize, width: usize) -> Result<Graph, String> {
    let mut builder = Builder::new(segment);
    let frames = segment_frames(segment);
    let input = builder.layers.graph.input(
        "video",
        Dtype::Float32,
        &[frames, 3, height, width].map(|value| Dim::Fixed(value as i64)),
    );
    let mut shape = Shape {
        channels: 3,
        frames,
        height,
        width,
    };
    let mut hidden = builder.causal_conv(
        &input,
        "encoder.conv_in",
        (3, ENCODER_WIDTHS[0]),
        [3, 3],
        1,
        &mut shape,
    )?;
    for (level, width) in ENCODER_WIDTHS.iter().enumerate() {
        for block in 0..BLOCKS {
            hidden = builder.resnet(
                &hidden,
                &format!("encoder.down.{level}.block.{block}"),
                (shape.channels, *width),
                &mut shape,
                None,
            )?;
        }
        if level + 1 < ENCODER_WIDTHS.len() {
            hidden = builder.downsample(
                &hidden,
                &format!("encoder.down.{level}.downsample"),
                (1..3).contains(&level),
                &mut shape,
            )?;
        }
    }
    let channels = shape.channels;
    for prefix in ["encoder.mid.block_1", "encoder.mid.block_2"] {
        hidden = builder.resnet(&hidden, prefix, (channels, channels), &mut shape, None)?;
    }
    let hidden = builder.rms_norm(&hidden, "encoder.norm_out.gamma", channels);
    let hidden = builder.layers.silu(&hidden);
    let moments = builder.causal_conv(
        &hidden,
        "encoder.conv_out",
        (channels, 2 * LATENT_CHANNELS),
        [3, 3],
        1,
        &mut shape,
    )?;
    let latents = builder
        .layers
        .slice(&moments, 1, 0, LATENT_CHANNELS as i64);
    let dims = [shape.frames, LATENT_CHANNELS, shape.height, shape.width];
    builder.finish(&latents, "latents", dims)
}

pub(crate) fn decoder(height: usize, width: usize) -> Result<Graph, String> {
    let mut builder = Builder::new(Segment::Rest);
    let first = builder
        .layers
        .graph
        .input("first", Dtype::Float32, &[Dim::Fixed(1)]);
    let half = builder.layers.graph.scalar(0.5, Dtype::Float32);
    builder.first = Some(builder.layers.graph.op("Greater", &[&first, &half], vec![]));
    let frames = 1;
    let latents = builder.layers.graph.input(
        "latents",
        Dtype::Float32,
        &[frames, LATENT_CHANNELS, height, width].map(|value| Dim::Fixed(value as i64)),
    );
    let conditioning = Conditioning {
        latents: latents.clone(),
        frames,
        height,
    };
    let top = DECODER_WIDTHS[DECODER_WIDTHS.len() - 1];
    let mut shape = Shape {
        channels: LATENT_CHANNELS,
        frames,
        height,
        width,
    };
    let mut hidden = builder.causal_conv(
        &latents,
        "decoder.conv_in",
        (LATENT_CHANNELS, top),
        [3, 3],
        1,
        &mut shape,
    )?;
    for prefix in ["decoder.mid.block_1", "decoder.mid.block_2"] {
        hidden = builder.resnet(&hidden, prefix, (top, top), &mut shape, Some(&conditioning))?;
    }
    for level in (0..DECODER_WIDTHS.len()).rev() {
        for block in 0..=BLOCKS {
            hidden = builder.resnet(
                &hidden,
                &format!("decoder.up.{level}.block.{block}"),
                (shape.channels, DECODER_WIDTHS[level]),
                &mut shape,
                Some(&conditioning),
            )?;
        }
        if level > 0 {
            hidden = builder.upsample(
                &hidden,
                &format!("decoder.up.{level}.upsample"),
                (2..4).contains(&level),
                &mut shape,
            )?;
        }
    }
    let hidden = builder.spatial_norm(&hidden, "decoder.norm_out", shape, &conditioning)?;
    let hidden = builder.layers.silu(&hidden);
    let channels = shape.channels;
    let video = builder.causal_conv(
        &hidden,
        "decoder.conv_out",
        (channels, 3),
        [3, 3],
        1,
        &mut shape,
    )?;
    let dims = [shape.frames, 3, shape.height, shape.width];
    builder.finish(&video, "video", dims)
}
