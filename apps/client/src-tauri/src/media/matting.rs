use fast_image_resize::{
    images::{Image, ImageRef},
    FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};
use image::{GrayImage, RgbImage};

use super::MediaResult;

fn resize(
    pixels: &[u8],
    pixel_type: PixelType,
    (width, height): (u32, u32),
    (target_width, target_height): (u32, u32),
) -> MediaResult<Vec<u8>> {
    let failure = |error: String| format!("The picture could not be resized: {error}");
    let source = ImageRef::new(width, height, pixels, pixel_type)
        .map_err(|error| failure(error.to_string()))?;
    let mut target = Image::new(target_width, target_height, pixel_type);
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Bilinear));
    Resizer::new()
        .resize(&source, &mut target, &options)
        .map_err(|error| failure(error.to_string()))?;
    Ok(target.into_vec())
}

pub(crate) fn model_input(
    image: &RgbImage,
    side: u32,
    mean: [f32; 3],
    deviation: [f32; 3],
) -> MediaResult<Vec<f32>> {
    let resized = resize(
        image.as_raw(),
        PixelType::U8x3,
        image.dimensions(),
        (side, side),
    )?;
    let plane = (side * side) as usize;
    let mut input = vec![0.0; 3 * plane];
    for (channel, values) in input.chunks_exact_mut(plane).enumerate() {
        for (value, pixel) in values.iter_mut().zip(resized.chunks_exact(3)) {
            *value = (f32::from(pixel[channel]) / 255.0 - mean[channel]) / deviation[channel];
        }
    }
    Ok(input)
}

pub(crate) fn resize_matte(matte: &GrayImage, width: u32, height: u32) -> MediaResult<GrayImage> {
    let resized = resize(
        matte.as_raw(),
        PixelType::U8,
        matte.dimensions(),
        (width, height),
    )?;
    GrayImage::from_raw(width, height, resized)
        .ok_or_else(|| "The mask has an invalid size".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Luma, Rgb};

    #[test]
    fn a_picture_becomes_one_normalized_plane_per_color() {
        let image = RgbImage::from_pixel(64, 32, Rgb([255, 51, 0]));
        let input = model_input(&image, 16, [0.0, 0.2, 0.5], [1.0, 1.0, 0.25]).unwrap();
        assert_eq!(input.len(), 3 * 16 * 16);
        for (values, expected) in input.chunks_exact(16 * 16).zip([1.0, 0.0, -2.0]) {
            assert!(values.iter().all(|value| (value - expected).abs() < 1e-6));
        }
    }

    #[test]
    fn a_resized_matte_keeps_its_sides() {
        let matte = GrayImage::from_fn(64, 64, |x, _| Luma([if x < 32 { 0 } else { 255 }]));
        let resized = resize_matte(&matte, 100, 30).unwrap();
        assert_eq!(resized.dimensions(), (100, 30));
        assert_eq!(resized.get_pixel(10, 15)[0], 0);
        assert_eq!(resized.get_pixel(90, 15)[0], 255);
    }
}
