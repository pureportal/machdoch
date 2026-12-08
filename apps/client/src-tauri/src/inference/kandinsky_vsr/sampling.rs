use super::{
    config::{Config, Schedule},
    transformer::BLOCK_SIDE,
};

pub(crate) struct Steps {
    pub(crate) raw: Vec<f32>,
    pub(crate) segments: Vec<f32>,
    pub(crate) sigmas: Vec<f32>,
}

fn shift_time(raw: f32, shift: f32) -> f32 {
    shift * raw / (1.0 + (shift - 1.0) * raw)
}

fn unwarp(sigma: f32, shift: f32) -> f32 {
    sigma / (shift + (1.0 - shift) * sigma)
}

pub(crate) fn steps(schedule: &Schedule) -> Steps {
    let count = schedule.nfe;
    let segment = 1.0 / (count as f32 - (1.0 - schedule.final_step_size_scale));
    let mut segments = vec![segment; count - 1];
    segments.push(segment * schedule.final_step_size_scale);
    let mut raw = Vec::with_capacity(count);
    let mut current = 1.0f32;
    for segment in &segments {
        raw.push(current);
        current = (current - segment).max(schedule.eps);
    }
    let sigmas = raw
        .iter()
        .map(|value| shift_time(*value, schedule.shift))
        .collect();
    Steps {
        raw,
        segments,
        sigmas,
    }
}

pub(crate) fn policy_step(
    schedule: &Schedule,
    steps: &Steps,
    step: usize,
    prediction: &[f32],
    sample: &[f32],
    channels: usize,
) -> Vec<f32> {
    let shift = schedule.shift;
    let eps = schedule.eps;
    let grid = schedule.n_grid;
    let sigma_source = steps.sigmas[step];
    let raw_source = steps.raw[step];
    let segment = steps.segments[step];
    let policy_source = unwarp(sigma_source, shift);
    let policy_destination = (policy_source - segment).max(0.0);
    let policy_segment = (policy_source - policy_destination).max(eps);
    let raw_end = (raw_source - segment).max(eps);
    let delta = raw_source - raw_end;
    let substeps = ((delta * schedule.num_policy_substeps as f32).round_ties_even() as usize).max(1);
    let substep = delta / substeps as f32;
    let tokens = sample.len() / channels;
    let mut estimates = vec![0f32; grid * sample.len()];
    for token in 0..tokens {
        for index in 0..grid {
            for channel in 0..channels {
                let value = sample[token * channels + channel];
                let velocity = prediction[(token * grid + index) * channels + channel];
                estimates[index * sample.len() + token * channels + channel] =
                    value - sigma_source * velocity;
            }
        }
    }
    let mut state = sample.to_vec();
    let mut raw = raw_source;
    let mut sigma = sigma_source;
    for _ in 0..substeps {
        let position = (unwarp(sigma, shift) - policy_destination) / policy_segment;
        let position = position.clamp(0.0, 1.0) * (grid - 1) as f32;
        let lower = (position.floor() as usize).min(grid - 2);
        let upper_weight = position - lower as f32;
        let lower_weight = (lower + 1) as f32 - position;
        let lower_values = &estimates[lower * sample.len()..(lower + 1) * sample.len()];
        let upper_values = &estimates[(lower + 1) * sample.len()..(lower + 2) * sample.len()];
        let next_raw = (raw - substep).max(0.0);
        let next_sigma = shift_time(next_raw, shift);
        let denominator = sigma.max(eps);
        let change = next_sigma - sigma;
        for (index, value) in state.iter_mut().enumerate() {
            let clean = lower_weight * lower_values[index] + upper_weight * upper_values[index];
            let velocity = (*value - clean) / denominator;
            *value += velocity * change;
        }
        raw = next_raw;
        sigma = next_sigma;
    }
    state
}

pub(crate) fn time_embedding(config: &Config, timestep: f32) -> Vec<f32> {
    let half = config.model_dim / 2;
    let arguments: Vec<f32> = (0..half)
        .map(|index| {
            let exponent = -(10000f32.ln()) * index as f32 / half as f32;
            timestep * exponent.exp()
        })
        .collect();
    arguments
        .iter()
        .map(|value| value.cos())
        .chain(arguments.iter().map(|value| value.sin()))
        .collect()
}

#[derive(Clone, Copy)]
pub(crate) struct Grid {
    pub(crate) frames: usize,
    pub(crate) height: usize,
    pub(crate) width: usize,
}

impl Grid {
    pub(crate) fn tokens(&self) -> usize {
        self.frames * self.height * self.width
    }

    pub(crate) fn block_grid(&self) -> (usize, usize, usize) {
        (self.frames, self.height / BLOCK_SIDE, self.width / BLOCK_SIDE)
    }

    pub(crate) fn blocks(&self) -> usize {
        let (frames, rows, columns) = self.block_grid();
        frames * rows * columns
    }

    pub(crate) fn order(&self) -> Vec<usize> {
        let (frames, rows, columns) = self.block_grid();
        let mut order = Vec::with_capacity(self.tokens());
        for frame in 0..frames {
            for row in 0..rows {
                for column in 0..columns {
                    for inner_row in 0..BLOCK_SIDE {
                        for inner_column in 0..BLOCK_SIDE {
                            let y = row * BLOCK_SIDE + inner_row;
                            let x = column * BLOCK_SIDE + inner_column;
                            order.push((frame * self.height + y) * self.width + x);
                        }
                    }
                }
            }
        }
        order
    }
}

pub(crate) fn rope(config: &Config, grid: Grid, order: &[usize]) -> (Vec<f32>, Vec<f32>) {
    let frequencies = |dim: usize| -> Vec<f32> {
        let half = dim / 2;
        (0..half)
            .map(|index| (-(10000f32.ln()) * index as f32 / half as f32).exp())
            .collect()
    };
    let axes = config.axes_dims.map(frequencies);
    let pairs = config.head_dim() / 2;
    let mut cos = Vec::with_capacity(order.len() * pairs);
    let mut sin = Vec::with_capacity(order.len() * pairs);
    for source in order {
        let x = source % grid.width;
        let y = (source / grid.width) % grid.height;
        let frame = source / (grid.width * grid.height);
        for (axis, position) in [frame, y, x].into_iter().enumerate() {
            for frequency in &axes[axis] {
                let angle = position as f32 * frequency / config.rope_scale[axis];
                cos.push(angle.cos());
                sin.push(angle.sin());
            }
        }
    }
    (cos, sin)
}

pub(crate) fn sliding_tiles(config: &Config, grid: Grid) -> Vec<f32> {
    let (frames, rows, columns) = grid.block_grid();
    let [time, height, width] = config.nabla_window.map(|window| window / 2);
    let count = grid.blocks();
    let mut mask = vec![0f32; count * count];
    let coordinates: Vec<(usize, usize, usize)> = (0..frames)
        .flat_map(|frame| {
            (0..rows).flat_map(move |row| (0..columns).map(move |column| (frame, row, column)))
        })
        .collect();
    for (query, a) in coordinates.iter().enumerate() {
        for (key, b) in coordinates.iter().enumerate() {
            let near = a.0.abs_diff(b.0) <= time
                && a.1.abs_diff(b.1) <= height
                && a.2.abs_diff(b.2) <= width;
            if near {
                mask[query * count + key] = 1.0;
            }
        }
    }
    mask
}

pub(crate) fn tile_positions(length: usize, tile: usize, overlap: f32, snap: usize) -> Vec<usize> {
    if tile >= length {
        return vec![0];
    }
    let span = (length - tile) / snap;
    let stride = ((tile as f32 * (1.0 - overlap) / snap as f32).floor() as usize).max(1);
    let count = span.div_ceil(stride) + 1;
    (0..count)
        .map(|index| ((index * span) as f64 / (count - 1) as f64).round_ties_even() as usize * snap)
        .collect()
}

pub(crate) fn hann(height: usize, width: usize) -> Vec<f32> {
    let window = |length: usize| -> Vec<f32> {
        let full = length + 2;
        (1..=length)
            .map(|index| {
                0.5 - 0.5 * (2.0 * std::f64::consts::PI * index as f64 / full as f64).cos()
            })
            .map(|value| value as f32)
            .collect()
    };
    let rows = window(height);
    let columns = window(width);
    rows.iter()
        .flat_map(|row| columns.iter().map(move |column| row * column))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tile_positions_match_the_pipeline() {
        assert_eq!(tile_positions(360, 256, 0.2, 16), vec![0, 96]);
        assert_eq!(tile_positions(256, 256, 0.2, 16), vec![0]);
        assert_eq!(tile_positions(1080, 256, 0.2, 16), vec![0, 160, 320, 496, 656, 816]);
    }

    #[test]
    fn distilled_schedule_has_two_steps() {
        let schedule = Schedule {
            num_train_timesteps: 1000,
            shift: 5.0,
            n_grid: 10,
            eps: 1e-6,
            final_step_size_scale: 0.5,
            num_policy_substeps: 128,
            nfe: 2,
        };
        let steps = steps(&schedule);
        assert_eq!(steps.raw.len(), 2);
        assert!((steps.sigmas[0] - 1.0).abs() < 1e-6);
        assert!((steps.sigmas[1] - 5.0 / 7.0).abs() < 1e-5);
    }
}
