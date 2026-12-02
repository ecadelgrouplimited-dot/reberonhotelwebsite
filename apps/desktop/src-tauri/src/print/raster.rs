//! PNG to 1-bit raster for receipt logos. A port of `pngToRasterCommand`:
//! nearest-neighbour resize to a fixed width, and a pixel is dark when it is
//! opaque and its luminance is below 170.

use thiserror::Error;

/// The logo width SBB used: it fits 58 mm and centres on 80 mm.
pub const DEFAULT_WIDTH_PX: u32 = 384;

/// Refuse absurd source images before allocating for them.
const MAX_SOURCE_PX: u32 = 4096;
/// GS v 0 takes a 16-bit height. Logos are far smaller, so cap them sensibly.
const MAX_OUTPUT_HEIGHT: u32 = 1200;

#[derive(Debug, Error)]
pub enum RasterError {
    #[error("not a readable PNG: {0}")]
    Decode(String),
    #[error("image is {0}×{1}; the most a logo can be is {MAX_SOURCE_PX}×{MAX_SOURCE_PX}")]
    TooLarge(u32, u32),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Raster {
    width: u32,
    height: u32,
    bits: Vec<u8>,
}

impl Raster {
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn width(&self) -> u32 {
        self.width
    }
    pub fn height(&self) -> u32 {
        self.height
    }
    pub fn row_bytes(&self) -> usize {
        self.width.div_ceil(8) as usize
    }
    /// Row-major, MSB first, 1 = print a dot.
    pub fn bits(&self) -> &[u8] {
        &self.bits
    }

    pub fn from_png(png_bytes: &[u8], target_width: u32) -> Result<Raster, RasterError> {
        let mut decoder = png::Decoder::new(png_bytes);
        decoder.set_transformations(png::Transformations::normalize_to_color8());
        let mut reader = decoder.read_info().map_err(|e| RasterError::Decode(e.to_string()))?;
        let (sw, sh) = {
            let info = reader.info();
            (info.width, info.height)
        };
        if sw == 0 || sh == 0 {
            return Err(RasterError::Decode("empty image".into()));
        }
        if sw > MAX_SOURCE_PX || sh > MAX_SOURCE_PX {
            return Err(RasterError::TooLarge(sw, sh));
        }
        let mut buf = vec![0; reader.output_buffer_size()];
        let frame = reader.next_frame(&mut buf).map_err(|e| RasterError::Decode(e.to_string()))?;
        let data = &buf[..frame.buffer_size()];
        let channels = frame.color_type.samples();
        let stride = frame.line_size;

        let tw = target_width.max(8);
        let th = ((sh as u64 * tw as u64 + sw as u64 / 2) / sw as u64).clamp(1, MAX_OUTPUT_HEIGHT as u64) as u32;
        let row_bytes = tw.div_ceil(8) as usize;
        let mut bits = vec![0u8; row_bytes * th as usize];

        for y in 0..th {
            let sy = ((y as u64 * sh as u64) / th as u64).min(sh as u64 - 1) as usize;
            for x in 0..tw {
                let sx = ((x as u64 * sw as u64) / tw as u64).min(sw as u64 - 1) as usize;
                let px = &data[sy * stride + sx * channels..][..channels];
                let (lum, alpha) = match channels {
                    1 => (px[0] as f32, 255),
                    2 => (px[0] as f32, px[1]),
                    3 => (0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32, 255),
                    _ => (0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32, px[3]),
                };
                if alpha >= 128 && lum < 170.0 {
                    bits[y as usize * row_bytes + (x as usize >> 3)] |= 0x80 >> (x & 7);
                }
            }
        }
        Ok(Raster { width: tw, height: th, bits })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A `w`×`h` RGBA PNG: left half black, right half white, and the bottom
    /// row fully transparent black.
    fn sample_png(w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, w, h);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut wr = enc.write_header().unwrap();
            let mut data = Vec::new();
            for y in 0..h {
                for x in 0..w {
                    let v = if x < w / 2 { 0 } else { 255 };
                    let a = if y == h - 1 { 0 } else { 255 };
                    data.extend_from_slice(&[v, v, v, a]);
                }
            }
            wr.write_image_data(&data).unwrap();
        }
        out
    }

    #[test]
    fn scales_to_target_width_and_keeps_aspect() {
        let r = Raster::from_png(&sample_png(100, 50), 384).unwrap();
        assert_eq!((r.width(), r.height()), (384, 192));
        assert_eq!(r.row_bytes(), 48);
        assert_eq!(r.bits().len(), 48 * 192);
    }

    #[test]
    fn dark_left_light_right_transparent_bottom() {
        let r = Raster::from_png(&sample_png(16, 4), 16).unwrap();
        // 16 px wide → 2 bytes per row. Left 8 dark, right 8 light.
        assert_eq!(&r.bits()[0..2], &[0xff, 0x00]);
        // Last row is transparent: nothing printed even though it is black.
        assert_eq!(&r.bits()[6..8], &[0x00, 0x00]);
    }

    #[test]
    fn rejects_garbage_and_giants() {
        assert!(matches!(Raster::from_png(b"not a png", 384), Err(RasterError::Decode(_))));
        assert!(matches!(Raster::from_png(&sample_png(5000, 2), 384), Err(RasterError::TooLarge(..))));
    }
}
