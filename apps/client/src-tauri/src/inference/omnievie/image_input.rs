use image::{imageops::FilterType, RgbImage};

use super::config::Config;

const MIN_PIXELS: usize = 65_536;
const VISION_ROTARY_THETA: f32 = 10_000.0;

pub(crate) struct ImageInput {
    pub(crate) grid: [usize; 3],
    pub(crate) pixels: Vec<f32>,
    pub(crate) corners: Vec<i64>,
    pub(crate) corner_weights: Vec<f32>,
    pub(crate) cos: Vec<f32>,
    pub(crate) sin: Vec<f32>,
}

impl ImageInput {
    pub(crate) fn patches(&self) -> usize {
        self.grid[1] * self.grid[2]
    }

    pub(crate) fn merged_grid(&self, merge: usize) -> (usize, usize) {
        (self.grid[1] / merge, self.grid[2] / merge)
    }
}

pub(crate) fn smart_resize(height: usize, width: usize, factor: usize, max_pixels: usize) -> Result<(usize, usize), String> {
    if height.max(width) as f64 / height.min(width).max(1) as f64 > 200.0 {
        return Err("This image is too narrow to index.".to_string());
    }
    let round = |value: usize| ((value as f64 / factor as f64).round_ties_even() as usize * factor).max(factor);
    let (mut resized_height, mut resized_width) = (round(height), round(width));
    let area = (height * width) as f64;
    if resized_height * resized_width > max_pixels {
        let beta = (area / max_pixels as f64).sqrt();
        resized_height = factor.max((height as f64 / beta / factor as f64).floor() as usize * factor);
        resized_width = factor.max((width as f64 / beta / factor as f64).floor() as usize * factor);
    } else if resized_height * resized_width < MIN_PIXELS {
        let beta = (MIN_PIXELS as f64 / area).sqrt();
        resized_height = (height as f64 * beta / factor as f64).ceil() as usize * factor;
        resized_width = (width as f64 * beta / factor as f64).ceil() as usize * factor;
    }
    Ok((resized_height, resized_width))
}

fn linspace(end: f32, steps: usize) -> Vec<f32> {
    if steps == 1 {
        return vec![0.0];
    }
    let step = end / (steps - 1) as f32;
    let half = steps / 2;
    (0..steps)
        .map(|index| match index < half {
            true => index as f32 * step,
            false => end - (steps - 1 - index) as f32 * step,
        })
        .collect()
}

fn block_order(height: usize, width: usize, merge: usize) -> Vec<(usize, usize)> {
    let mut order = Vec::with_capacity(height * width);
    for block_row in 0..height / merge {
        for block_column in 0..width / merge {
            for inner_row in 0..merge {
                for inner_column in 0..merge {
                    order.push((block_row * merge + inner_row, block_column * merge + inner_column));
                }
            }
        }
    }
    order
}

pub(crate) fn prepare(image: &RgbImage, config: &Config, max_tokens: usize) -> Result<ImageInput, String> {
    let vision = &config.vision_config;
    let patch = vision.patch_size;
    let merge = vision.spatial_merge_size;
    let factor = patch * merge;
    let (height, width) = smart_resize(
        image.height() as usize,
        image.width() as usize,
        factor,
        max_tokens * factor * factor,
    )?;
    let resized = image::imageops::resize(image, width as u32, height as u32, FilterType::CatmullRom);
    let grid_height = height / patch;
    let grid_width = width / patch;
    let order = block_order(grid_height, grid_width, merge);
    let temporal = vision.temporal_patch_size;
    let mut pixels = Vec::with_capacity(order.len() * config.patch_width());
    for (row, column) in &order {
        for channel in 0..vision.in_channels {
            for _ in 0..temporal {
                for y in 0..patch {
                    for x in 0..patch {
                        let pixel = resized.get_pixel((column * patch + x) as u32, (row * patch + y) as u32);
                        pixels.push(f32::from(pixel.0[channel]) / 255.0 * 2.0 - 1.0);
                    }
                }
            }
        }
    }
    let side = (vision.num_position_embeddings as f64).sqrt() as usize;
    let rows = linspace((side - 1) as f32, grid_height);
    let columns = linspace((side - 1) as f32, grid_width);
    let mut corners = vec![0i64; 4 * order.len()];
    let mut corner_weights = vec![0f32; 4 * order.len()];
    let count = order.len();
    for (index, (row, column)) in order.iter().enumerate() {
        let (y, x) = (rows[*row], columns[*column]);
        let (top, left) = (y as usize, x as usize);
        let (bottom, right) = ((top + 1).min(side - 1), (left + 1).min(side - 1));
        let (dy, dx) = (y - top as f32, x - left as f32);
        let entries = [
            (top * side + left, (1.0 - dy) * (1.0 - dx)),
            (top * side + right, (1.0 - dy) * dx),
            (bottom * side + left, dy * (1.0 - dx)),
            (bottom * side + right, dy * dx),
        ];
        for (corner, (position, weight)) in entries.into_iter().enumerate() {
            corners[corner * count + index] = position as i64;
            corner_weights[corner * count + index] = weight;
        }
    }
    let head_dim = vision.hidden_size / vision.num_heads;
    let quarter = head_dim / 4;
    let frequencies: Vec<f32> = (0..quarter)
        .map(|index| 1.0 / VISION_ROTARY_THETA.powf((2 * index) as f32 / (head_dim / 2) as f32))
        .collect();
    let mut cos = Vec::with_capacity(count * head_dim);
    let mut sin = Vec::with_capacity(count * head_dim);
    for (row, column) in &order {
        let angles: Vec<f32> = frequencies
            .iter()
            .map(|frequency| *row as f32 * frequency)
            .chain(frequencies.iter().map(|frequency| *column as f32 * frequency))
            .collect();
        for _ in 0..2 {
            cos.extend(angles.iter().map(|angle| angle.cos()));
            sin.extend(angles.iter().map(|angle| angle.sin()));
        }
    }
    Ok(ImageInput {
        grid: [1, grid_height, grid_width],
        pixels,
        corners,
        corner_weights,
        cos,
        sin,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resizes_like_the_reference_processor() {
        assert_eq!(smart_resize(400, 640, 32, 1280 * 1024).unwrap(), (384, 640));
        assert_eq!(smart_resize(4000, 3000, 32, 1280 * 1024).unwrap(), (1312, 960));
        assert_eq!(smart_resize(100, 100, 32, 1280 * 1024).unwrap(), (256, 256));
    }

    #[test]
    fn spaces_positions_like_torch_linspace() {
        assert_eq!(linspace(47.0, 3), vec![0.0, 23.5, 47.0]);
        assert_eq!(block_order(4, 4, 2)[..4], [(0, 0), (0, 1), (1, 0), (1, 1)]);
    }
}
