use std::path::Path;

use crate::inference::weights::SafeTensors;

const FEATURES: usize = 10;
const NEIGHBOUR_OFFSETS: [i64; 6] = [-8, -4, -2, 2, 4, 8];

pub(crate) struct QueryGate {
    first: Vec<f32>,
    first_bias: Vec<f32>,
    second: Vec<f32>,
    second_bias: f32,
    direction: Vec<f32>,
    hidden: usize,
    tau: f32,
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn zscore(values: &[f32]) -> Vec<f32> {
    let count = values.len() as f32;
    if values.len() <= 1 {
        return vec![0.0; values.len()];
    }
    let mean = values.iter().sum::<f32>() / count;
    let deviation = (values.iter().map(|value| (value - mean).powi(2)).sum::<f32>() / count).sqrt();
    if deviation < 1e-6 {
        return vec![0.0; values.len()];
    }
    values
        .iter()
        .map(|value| ((value - mean) / (deviation + 1e-5)).clamp(-3.0, 3.0))
        .collect()
}

fn features(units: &[Vec<f32>], augmentation: &[bool]) -> Vec<[f32; FEATURES]> {
    let length = units.len();
    let width = units[0].len();
    let norms: Vec<f32> = units.iter().map(|unit| dot(unit, unit).sqrt()).collect();
    let z_norm = zscore(&norms);
    let mut mean = vec![0f32; width];
    for unit in units {
        for (target, value) in mean.iter_mut().zip(unit) {
            *target += value / length as f32;
        }
    }
    let mean_norm = dot(&mean, &mean).sqrt().max(1e-12);
    let mean: Vec<f32> = mean.iter().map(|value| value / mean_norm).collect();
    let deviation: Vec<f32> = units
        .iter()
        .map(|unit| (1.0 - dot(unit, &mean)).clamp(0.0, 2.0))
        .collect();
    let z_deviation = zscore(&deviation);
    let (z_jump, local_unique) = match length > 1 {
        true => {
            let steps: Vec<f32> = (0..length - 1)
                .map(|index| (1.0 - dot(&units[index + 1], &units[index])).clamp(0.0, 2.0))
                .collect();
            let mut jump = vec![0f32; length];
            for (index, step) in steps.iter().enumerate() {
                jump[index] += step;
                jump[index + 1] += step;
            }
            for value in &mut jump[1..length - 1] {
                *value *= 0.5;
            }
            let local: Vec<f32> = (0..length)
                .map(|index| {
                    let similarity: f32 = NEIGHBOUR_OFFSETS
                        .iter()
                        .map(|offset| {
                            let neighbour = (index as i64 + offset).clamp(0, length as i64 - 1) as usize;
                            dot(&units[index], &units[neighbour])
                        })
                        .sum();
                    (1.0 - similarity / NEIGHBOUR_OFFSETS.len() as f32).clamp(0.0, 2.0)
                })
                .collect();
            (zscore(&jump), local)
        }
        false => (vec![0.0; length], vec![0.0; length]),
    };
    let log_length = ((length.max(1) as f32 / 32.0).ln() / 3.0).clamp(-1.5, 2.0);
    (0..length)
        .map(|index| {
            let position = match length > 1 {
                true => index as f32 / (length - 1) as f32,
                false => 0.0,
            };
            let augmented = f32::from(u8::from(augmentation[index]));
            [
                z_norm[index],
                deviation[index],
                z_deviation[index],
                z_jump[index],
                local_unique[index],
                0.0,
                0.0,
                augmented,
                position,
                log_length,
            ]
        })
        .collect()
}

impl QueryGate {
    pub(crate) fn load(path: &Path) -> Result<Self, String> {
        let source = SafeTensors::open(&[path.to_path_buf()])?;
        if source.metadata.get("kind").map(String::as_str) != Some("salience_v1") {
            return Err("The query gate is not supported".to_string());
        }
        let tau: f32 = source
            .metadata
            .get("tau")
            .and_then(|value| value.parse().ok())
            .ok_or("The query gate has no temperature")?;
        let (shape, first) = source.f32("mlp_w1")?;
        let hidden = shape[0] as usize;
        if shape.get(1) != Some(&(FEATURES as i64)) {
            return Err("The query gate has an unexpected shape".to_string());
        }
        Ok(Self {
            first,
            first_bias: source.f32("mlp_b1")?.1,
            second: source.f32("mlp_w2")?.1,
            second_bias: source.f32("mlp_b2")?.1[0],
            direction: source.f32("dir_w")?.1,
            hidden,
            tau,
        })
    }

    pub(crate) fn weights(&self, units: &[Vec<f32>], augmentation: &[bool]) -> Vec<f32> {
        let multipliers: Vec<f32> = features(units, augmentation)
            .iter()
            .zip(units)
            .map(|(feature, unit)| {
                let logit = (0..self.hidden)
                    .map(|row| {
                        let value = dot(&self.first[row * FEATURES..(row + 1) * FEATURES], feature)
                            + self.first_bias[row];
                        value / (1.0 + (-value).exp()) * self.second[row]
                    })
                    .sum::<f32>()
                    + self.second_bias
                    + dot(unit, &self.direction);
                (self.tau * logit.tanh()).exp().max(0.05)
            })
            .collect();
        let total = multipliers.iter().sum::<f32>().max(1e-6);
        let scale = units.len() as f32 / total;
        multipliers.iter().map(|value| value * scale).collect()
    }
}
