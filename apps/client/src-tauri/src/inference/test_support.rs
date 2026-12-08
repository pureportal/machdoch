use std::{collections::HashMap, path::Path};

use super::{
    device::Backend,
    tiles::{Planar, Video},
};

pub(crate) fn backend() -> Backend {
    match std::env::var("MACHDOCH_TEST_BACKEND").as_deref() {
        Ok("cpu") => Backend::Cpu,
        Ok("cuda") => Backend::Cuda,
        _ => Backend::Directml,
    }
}

pub(crate) fn fixture(
    directory: &Path,
    shapes: &HashMap<String, Vec<usize>>,
    name: &str,
) -> Planar {
    let bytes = std::fs::read(directory.join(format!("{name}.f32"))).unwrap();
    let data: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect();
    let shape = &shapes[name];
    Planar {
        channels: shape[0],
        height: shape[1],
        width: shape[2],
        data,
    }
}

pub(crate) fn fixture_video(
    directory: &Path,
    shapes: &HashMap<String, Vec<usize>>,
    name: &str,
) -> Video {
    let bytes = std::fs::read(directory.join(format!("{name}.f32"))).unwrap();
    let data: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect();
    let (channels, frames, height, width) = (
        shapes[name][0],
        shapes[name][1],
        shapes[name][2],
        shapes[name][3],
    );
    let plane = height * width;
    let frames = (0..frames)
        .map(|frame| {
            let mut planar = Planar::new(channels, height, width);
            for channel in 0..channels {
                let start = (channel * frames + frame) * plane;
                planar.data[channel * plane..(channel + 1) * plane]
                    .copy_from_slice(&data[start..start + plane]);
            }
            planar
        })
        .collect();
    Video { frames }
}

pub(crate) fn errors(actual: &Planar, expected: &Planar) -> (f32, f32) {
    let maximum = actual
        .data
        .iter()
        .zip(&expected.data)
        .map(|(a, b)| (a - b).abs())
        .fold(0f32, f32::max);
    let mean = actual
        .data
        .iter()
        .zip(&expected.data)
        .map(|(a, b)| (a - b).abs())
        .sum::<f32>()
        / actual.data.len() as f32;
    (maximum, mean)
}

pub(crate) fn psnr(actual: &Planar, expected: &Planar) -> f64 {
    let squared: f64 = actual
        .data
        .iter()
        .zip(&expected.data)
        .map(|(a, b)| ((a.clamp(-1.0, 1.0) - b.clamp(-1.0, 1.0)) as f64 / 2.0).powi(2))
        .sum();
    10.0 * (1.0 / (squared / actual.data.len() as f64)).log10()
}

pub(crate) fn ssim(actual: &Planar, expected: &Planar) -> f64 {
    let luminance = |image: &Planar, y: usize, x: usize| -> f64 {
        let channel = |index: usize| (image.at(index, y, x).clamp(-1.0, 1.0) as f64 + 1.0) / 2.0;
        0.299 * channel(0) + 0.587 * channel(1) + 0.114 * channel(2)
    };
    let (c1, c2) = (0.01f64.powi(2), 0.03f64.powi(2));
    let window = 8;
    let mut total = 0.0;
    let mut count = 0;
    for top in (0..actual.height - window + 1).step_by(4) {
        for left in (0..actual.width - window + 1).step_by(4) {
            let mut values = Vec::with_capacity(window * window);
            for y in top..top + window {
                for x in left..left + window {
                    values.push((luminance(actual, y, x), luminance(expected, y, x)));
                }
            }
            let n = values.len() as f64;
            let mean_a = values.iter().map(|value| value.0).sum::<f64>() / n;
            let mean_b = values.iter().map(|value| value.1).sum::<f64>() / n;
            let variance_a = values
                .iter()
                .map(|value| (value.0 - mean_a).powi(2))
                .sum::<f64>()
                / n;
            let variance_b = values
                .iter()
                .map(|value| (value.1 - mean_b).powi(2))
                .sum::<f64>()
                / n;
            let covariance = values
                .iter()
                .map(|value| (value.0 - mean_a) * (value.1 - mean_b))
                .sum::<f64>()
                / n;
            total += ((2.0 * mean_a * mean_b + c1) * (2.0 * covariance + c2))
                / ((mean_a.powi(2) + mean_b.powi(2) + c1) * (variance_a + variance_b + c2));
            count += 1;
        }
    }
    total / count as f64
}
