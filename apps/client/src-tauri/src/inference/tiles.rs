#[derive(Debug, Clone)]
pub(crate) struct Planar {
    pub(crate) channels: usize,
    pub(crate) height: usize,
    pub(crate) width: usize,
    pub(crate) data: Vec<f32>,
}

impl Planar {
    pub(crate) fn new(channels: usize, height: usize, width: usize) -> Self {
        Self {
            channels,
            height,
            width,
            data: vec![0.0; channels * height * width],
        }
    }

    pub(crate) fn at(&self, channel: usize, y: usize, x: usize) -> f32 {
        self.data[(channel * self.height + y) * self.width + x]
    }

    pub(crate) fn window(&self, top: usize, left: usize, height: usize, width: usize) -> Self {
        let mut window = Self::new(self.channels, height, width);
        for channel in 0..self.channels {
            for y in 0..height {
                let source_y = (top + y).min(self.height - 1);
                for x in 0..width {
                    let source_x = (left + x).min(self.width - 1);
                    window.data[(channel * height + y) * width + x] =
                        self.at(channel, source_y, source_x);
                }
            }
        }
        window
    }

    pub(crate) fn crop(&self, height: usize, width: usize) -> Self {
        self.window(0, 0, height, width)
    }
}

pub(crate) fn starts(length: usize, tile: usize, overlap: usize) -> Vec<usize> {
    if length <= tile {
        return vec![0];
    }
    let stride = tile - overlap;
    let mut positions: Vec<usize> = (0..)
        .map(|index| index * stride)
        .take_while(|start| start + tile < length)
        .collect();
    positions.push(length - tile);
    positions
}

pub(crate) fn ramp(position: usize, length: usize, overlap: usize, open_start: bool, open_end: bool) -> f32 {
    let mut weight = 1.0f32;
    if open_start && position < overlap {
        weight = weight.min((position as f32 + 0.5) / overlap as f32);
    }
    let from_end = length - 1 - position;
    if open_end && from_end < overlap {
        weight = weight.min((from_end as f32 + 0.5) / overlap as f32);
    }
    weight
}

pub(crate) struct Blend {
    sum: Planar,
    weights: Vec<f32>,
    overlap: usize,
}

impl Blend {
    pub(crate) fn new(channels: usize, height: usize, width: usize, overlap: usize) -> Self {
        Self {
            sum: Planar::new(channels, height, width),
            weights: vec![0.0; height * width],
            overlap,
        }
    }

    pub(crate) fn add(&mut self, tile: &Planar, top: usize, left: usize) {
        let height = tile.height.min(self.sum.height - top);
        let width = tile.width.min(self.sum.width - left);
        for y in 0..height {
            let vertical = ramp(
                y,
                tile.height,
                self.overlap,
                top > 0,
                top + tile.height < self.sum.height,
            );
            for x in 0..width {
                let weight = vertical
                    * ramp(
                        x,
                        tile.width,
                        self.overlap,
                        left > 0,
                        left + tile.width < self.sum.width,
                    );
                let index = (top + y) * self.sum.width + left + x;
                self.weights[index] += weight;
                for channel in 0..tile.channels {
                    self.sum.data[channel * self.sum.height * self.sum.width + index] +=
                        weight * tile.at(channel, y, x);
                }
            }
        }
    }

    pub(crate) fn finish(mut self) -> Planar {
        let plane = self.sum.height * self.sum.width;
        for channel in 0..self.sum.channels {
            for (index, weight) in self.weights.iter().enumerate() {
                self.sum.data[channel * plane + index] /= weight.max(f32::EPSILON);
            }
        }
        self.sum
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Video {
    pub(crate) frames: Vec<Planar>,
}

impl Video {
    pub(crate) fn height(&self) -> usize {
        self.frames[0].height
    }

    pub(crate) fn width(&self) -> usize {
        self.frames[0].width
    }

    pub(crate) fn window(
        &self,
        frames: std::ops::Range<usize>,
        top: usize,
        left: usize,
        height: usize,
        width: usize,
    ) -> Vec<f32> {
        self.frames[frames]
            .iter()
            .flat_map(|frame| frame.window(top, left, height, width).data)
            .collect()
    }
}

pub(crate) fn split_frames(data: &[f32], channels: usize, height: usize, width: usize) -> Vec<Planar> {
    data.chunks_exact(channels * height * width)
        .map(|frame| Planar {
            channels,
            height,
            width,
            data: frame.to_vec(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlapping_tiles_reassemble_the_source() {
        let mut source = Planar::new(2, 37, 53);
        for (index, value) in source.data.iter_mut().enumerate() {
            *value = (index % 17) as f32;
        }
        let mut blend = Blend::new(2, 37, 53, 4);
        for top in starts(37, 16, 4) {
            for left in starts(53, 16, 4) {
                blend.add(&source.window(top, left, 16, 16), top, left);
            }
        }
        let result = blend.finish();
        for (expected, actual) in source.data.iter().zip(&result.data) {
            assert!((expected - actual).abs() < 1e-4);
        }
    }
}
