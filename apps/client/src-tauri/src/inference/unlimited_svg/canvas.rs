use image::{imageops::FilterType, RgbImage};

use super::CANVAS;

const BORDER: f32 = 127.0 / 127.5 - 1.0;

pub(super) fn fitted_size((width, height): (u32, u32)) -> (u32, u32) {
    let side = CANVAS as u32;
    let shorter = |short: u32, long: u32| {
        ((f64::from(short) / f64::from(long) * f64::from(side)).round_ties_even() as u32).max(1)
    };
    if width > height {
        (side, shorter(height, width))
    } else {
        (shorter(width, height), side)
    }
}

pub(super) fn pixels(image: &RgbImage) -> Vec<f32> {
    let (width, height) = fitted_size(image.dimensions());
    let resized = image::imageops::resize(image, width, height, FilterType::CatmullRom);
    let margin = |length: u32| (f64::from(CANVAS as u32 - length) / 2.0).round_ties_even() as usize;
    let (left, top) = (margin(width), margin(height));
    let mut pixels = vec![BORDER; 3 * CANVAS * CANVAS];
    for (x, y, pixel) in resized.enumerate_pixels() {
        let position = (top + y as usize) * CANVAS + left + x as usize;
        for (channel, value) in pixel.0.iter().enumerate() {
            pixels[channel * CANVAS * CANVAS + position] = f32::from(*value) / 127.5 - 1.0;
        }
    }
    pixels
}
