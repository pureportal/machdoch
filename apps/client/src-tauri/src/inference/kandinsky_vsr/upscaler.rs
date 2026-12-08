use ort::editor::Model;

use super::vae::LATENT_CHANNELS;
use crate::inference::{
    graph::{int, ints, string, Dim, Dtype, Value},
    layers::Layers,
};

const STAGES: [usize; 3] = [2048, 1024, 512];
const PRE_BLOCKS: usize = 5;
const MID_BLOCKS: usize = 3;
const POST_BLOCKS: usize = 3;
const ADAPTER_BLOCKS: usize = 2;
const NORM_EPSILON: f32 = 1e-12;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Scale {
    Two,
    Four,
}

impl Scale {
    pub(crate) fn factor(self) -> usize {
        match self {
            Self::Two => 2,
            Self::Four => 4,
        }
    }

    pub(crate) fn prefix(self) -> &'static str {
        match self {
            Self::Two => "_models.0.",
            Self::Four => "_models.1.",
        }
    }
}

pub(crate) fn uses_weight(name: &str, scale: Scale) -> bool {
    let Some(local) = name.strip_prefix(scale.prefix()) else {
        return false;
    };
    match scale {
        Scale::Two => local.starts_with("mid_input_proj.") || local.starts_with("x2_branch."),
        Scale::Four => !local.starts_with("mid_input_proj.")
            && !local.starts_with("x2_branch.")
            && !local.starts_with("mid_output_head."),
    }
}

#[derive(Clone, Copy)]
struct Shape {
    channels: usize,
    height: usize,
    width: usize,
}

struct Builder {
    layers: Layers,
    frames: usize,
    latents: Value,
    latent_height: usize,
    prefix: &'static str,
}

impl Builder {
    fn name(&self, local: &str) -> String {
        format!("{}{local}", self.prefix)
    }

    fn weight(&mut self, name: &str, dims: &[i64]) -> Value {
        let stored = self.layers.typed_parameter(name, dims, Dtype::Float16);
        self.layers
            .graph
            .op("Cast", &[&stored], vec![int("to", 1)])
    }

    fn add(&mut self, left: &Value, right: &Value) -> Value {
        self.layers.graph.op("Add", &[left, right], vec![])
    }

    fn conv(&mut self, input: &Value, local: &str, channels: (usize, usize), shape: &mut Shape) -> Value {
        let frames = self.frames as i64;
        let first = self.layers.slice(input, 0, 0, 1);
        let last = self.layers.slice(input, 0, frames - 1, frames);
        let padded = self
            .layers
            .graph
            .op("Concat", &[&first, input, &last], vec![int("axis", 0)]);
        let weight_name = self.name(&format!("{local}.weight"));
        let bias_name = self.name(&format!("{local}.bias"));
        let tap_dims = [channels.1 as i64, channels.0 as i64, 3, 3];
        let bias = self.weight(&bias_name, &[channels.1 as i64]);
        let mut sum: Option<Value> = None;
        for offset in 0..3 {
            let tap = self.weight(&format!("{weight_name}.tap{offset}"), &tap_dims);
            let window = self.layers.slice(&padded, 0, offset, offset + frames);
            let mut inputs = vec![&window, &tap];
            if offset == 0 {
                inputs.push(&bias);
            }
            let term = self.layers.graph.op(
                "Conv",
                &inputs,
                vec![ints("kernel_shape", &[3, 3]), ints("pads", &[1, 1, 1, 1])],
            );
            sum = Some(match sum {
                Some(total) => self.add(&total, &term),
                None => term,
            });
        }
        shape.channels = channels.1;
        sum.unwrap_or_else(|| unreachable!())
    }

    fn pointwise(&mut self, input: &Value, local: &str, channels: (usize, usize)) -> Value {
        let (inputs, outputs) = (channels.0 as i64, channels.1 as i64);
        let weight_name = self.name(&format!("{local}.weight"));
        let bias_name = self.name(&format!("{local}.bias"));
        let weight = self.weight(&weight_name, &[outputs, inputs, 1, 1]);
        let bias = self.weight(&bias_name, &[outputs]);
        self.layers.graph.op(
            "Conv",
            &[input, &weight, &bias],
            vec![ints("kernel_shape", &[1, 1])],
        )
    }

    fn spatial_conv(&mut self, input: &Value, local: &str, channels: usize) -> Value {
        let width = channels as i64;
        let weight_name = self.name(&format!("{local}.weight"));
        let bias_name = self.name(&format!("{local}.bias"));
        let weight = self.weight(&weight_name, &[width, width, 3, 3]);
        let bias = self.weight(&bias_name, &[width]);
        self.layers.graph.op(
            "Conv",
            &[input, &weight, &bias],
            vec![ints("kernel_shape", &[3, 3]), ints("pads", &[1, 1, 1, 1])],
        )
    }

    fn rms_norm(&mut self, input: &Value, local: &str, channels: usize) -> Value {
        let axes = self.layers.graph.int64s(&[1]);
        let norm = self
            .layers
            .graph
            .op("ReduceL2", &[input, &axes], vec![int("keepdims", 1)]);
        let floor = self.layers.graph.scalar(NORM_EPSILON, Dtype::Float32);
        let norm = self.layers.graph.op("Max", &[&norm, &floor], vec![]);
        let normalized = self.layers.graph.op("Div", &[input, &norm], vec![]);
        let gamma_name = self.name(&format!("{local}.gamma"));
        let gamma = self.weight(&gamma_name, &[channels as i64, 1, 1, 1]);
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

    fn modulated_norm(&mut self, input: &Value, local: &str, shape: Shape) -> Value {
        let normalized = self.rms_norm(input, &format!("{local}.norm"), shape.channels);
        let latents = self.latents.clone();
        let factor = shape.height / self.latent_height;
        let scale = self.pointwise(
            &latents,
            &format!("{local}.conv_y"),
            (LATENT_CHANNELS, shape.channels),
        );
        let scale = self.nearest(&scale, factor);
        let shift = self.pointwise(
            &latents,
            &format!("{local}.conv_b"),
            (LATENT_CHANNELS, shape.channels),
        );
        let shift = self.nearest(&shift, factor);
        let scaled = self.layers.graph.op("Mul", &[&normalized, &scale], vec![]);
        self.add(&scaled, &shift)
    }

    fn residual(&mut self, input: &Value, local: &str, outputs: usize, shape: &mut Shape) -> Value {
        let inputs = shape.channels;
        let hidden = self.modulated_norm(input, &format!("{local}.norm1"), *shape);
        let hidden = self.layers.silu(&hidden);
        let hidden = self.conv(&hidden, &format!("{local}.conv1"), (inputs, outputs), shape);
        let hidden = self.modulated_norm(&hidden, &format!("{local}.norm2"), *shape);
        let hidden = self.layers.silu(&hidden);
        let hidden = self.conv(&hidden, &format!("{local}.conv2"), (outputs, outputs), shape);
        let shortcut = match inputs == outputs {
            true => input.clone(),
            false => self.pointwise(input, &format!("{local}.shortcut"), (inputs, outputs)),
        };
        self.add(&shortcut, &hidden)
    }

    fn blocks(&mut self, input: &Value, local: &str, count: usize, outputs: usize, shape: &mut Shape) -> Value {
        let mut hidden = input.clone();
        for index in 0..count {
            hidden = self.residual(&hidden, &format!("{local}.{index}"), outputs, shape);
        }
        hidden
    }

    fn refine(&mut self, input: &Value, local: &str, channels: usize) -> Value {
        let refined = self.spatial_conv(input, &format!("{local}.spatial_conv"), channels);
        let hidden = self.add(input, &refined);
        self.pointwise(&hidden, &format!("{local}.linear"), (channels, channels))
    }

    fn upsample(&mut self, input: &Value, local: &str, shape: &mut Shape) -> Value {
        let hidden = self.nearest(input, 2);
        shape.height *= 2;
        shape.width *= 2;
        self.refine(&hidden, local, shape.channels)
    }

    fn head(&mut self, input: &Value, local: &str, shape: &mut Shape) -> Value {
        let hidden = self.modulated_norm(input, &format!("{local}.norm"), *shape);
        let hidden = self.layers.silu(&hidden);
        let inputs = shape.channels;
        self.conv(&hidden, &format!("{local}.conv"), (inputs, LATENT_CHANNELS), shape)
    }
}

pub(crate) fn build(
    scale: Scale,
    frames: usize,
    height: usize,
    width: usize,
) -> Result<(Model, Vec<String>), String> {
    let mut layers = Layers::new(Dtype::Float32);
    let latents = layers.graph.input(
        "latents",
        Dtype::Float32,
        &[frames, LATENT_CHANNELS, height, width].map(|value| Dim::Fixed(value as i64)),
    );
    let mut builder = Builder {
        layers,
        frames,
        latents: latents.clone(),
        latent_height: height,
        prefix: scale.prefix(),
    };
    let mut shape = Shape {
        channels: LATENT_CHANNELS,
        height,
        width,
    };
    let [wide, middle, narrow] = STAGES;
    let output = match scale {
        Scale::Two => {
            let hidden = builder.conv(&latents, "mid_input_proj.0", (LATENT_CHANNELS, wide), &mut shape);
            let hidden = builder.blocks(&hidden, "x2_branch.adapter", ADAPTER_BLOCKS, wide, &mut shape);
            let hidden = builder.refine(&hidden, "x2_branch.finisher", wide);
            let hidden = builder.blocks(&hidden, "x2_branch.mid_blocks", MID_BLOCKS, middle, &mut shape);
            let hidden = builder.upsample(&hidden, "x2_branch.upsample", &mut shape);
            let hidden = builder.blocks(&hidden, "x2_branch.blocks", POST_BLOCKS, narrow, &mut shape);
            builder.head(&hidden, "x2_branch.output_proj", &mut shape)
        }
        Scale::Four => {
            let hidden = builder.conv(&latents, "input_proj.0", (LATENT_CHANNELS, wide), &mut shape);
            let hidden = builder.blocks(&hidden, "pre_blocks", PRE_BLOCKS, wide, &mut shape);
            let hidden = builder.upsample(&hidden, "upsample_1", &mut shape);
            let hidden = builder.blocks(&hidden, "mid_blocks", MID_BLOCKS, middle, &mut shape);
            let hidden = builder.upsample(&hidden, "upsample_2", &mut shape);
            let hidden = builder.blocks(&hidden, "post_blocks", POST_BLOCKS, narrow, &mut shape);
            builder.head(&hidden, "output_proj", &mut shape)
        }
    };
    let dims = [frames, LATENT_CHANNELS, shape.height, shape.width].map(|value| Dim::Fixed(value as i64));
    builder
        .layers
        .graph
        .output(&output, "upscaled", Dtype::Float32, &dims);
    Ok((builder.layers.graph.build()?, builder.layers.weights))
}
