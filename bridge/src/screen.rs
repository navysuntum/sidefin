//! The Flipper framebuffer: 128x64, one bit a pixel, eight-row pages, LSB on top.
//! It is laid out as the device's own screen shows it, whatever the orientation of
//! the app; a picture is turned by that orientation, so that the app reads upright.

use serde::Deserialize;

pub use crate::proto::screen_frame::Orientation;

pub const WIDTH: usize = 128;
pub const HEIGHT: usize = 64;
pub const FRAME_BYTES: usize = WIDTH * HEIGHT / 8;
const MAX_SCALE: usize = 32;
const INK: [u8; 3] = [0x00, 0x00, 0x00];

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Colors {
    /// Black on the orange of the panel: `ORANGE` in the mod's `face.ts`.
    Panel,
    /// Black on white.
    Mono,
}

impl Colors {
    fn background(self) -> [u8; 3] {
        match self {
            Colors::Panel => [0xff, 0x8c, 0x29],
            Colors::Mono => [0xff, 0xff, 0xff],
        }
    }
}

#[derive(Clone, Copy)]
pub struct Style {
    pub scale: usize,
    pub colors: Colors,
    pub orientation: Orientation,
}

impl Default for Style {
    fn default() -> Self {
        Self { scale: 4, colors: Colors::Panel, orientation: Orientation::Horizontal }
    }
}

pub fn is_set(data: &[u8], x: usize, y: usize) -> bool {
    data[(y / 8) * WIDTH + x] >> (y % 8) & 1 == 1
}

/// Where the framebuffer keeps the pixel an app drew at `x`, `y`: the firmware's
/// `canvas_set_orientation` (U8G2_R0, R2, R3 and R1).
fn turn(orientation: Orientation, x: usize, y: usize) -> (usize, usize) {
    match orientation {
        Orientation::Horizontal => (x, y),
        Orientation::HorizontalFlip => (WIDTH - 1 - x, HEIGHT - 1 - y),
        Orientation::Vertical => (y, HEIGHT - 1 - x),
        Orientation::VerticalFlip => (WIDTH - 1 - y, x),
    }
}

/// A two-colour PNG, enlarged here so that no viewer blurs it.
pub fn to_png(data: &[u8], style: Style) -> Result<Vec<u8>, String> {
    let Style { scale, colors, orientation } = style;
    if data.len() != FRAME_BYTES {
        return Err(format!("frame is {} bytes, expected {FRAME_BYTES}", data.len()));
    }
    if !(1..=MAX_SCALE).contains(&scale) {
        return Err(format!("scale is {scale}, expected 1 to {MAX_SCALE}"));
    }
    let (width, height) = match orientation {
        Orientation::Horizontal | Orientation::HorizontalFlip => (WIDTH, HEIGHT),
        Orientation::Vertical | Orientation::VerticalFlip => (HEIGHT, WIDTH),
    };
    let stride = width * scale / 8; // both widths are multiples of eight
    let mut pixels = Vec::with_capacity(stride * height * scale);
    for y in 0..height {
        let mut row = vec![0u8; stride];
        for x in 0..width {
            let (from_x, from_y) = turn(orientation, x, y);
            if is_set(data, from_x, from_y) {
                for px in x * scale..(x + 1) * scale {
                    row[px / 8] |= 0x80 >> (px % 8);
                }
            }
        }
        for _ in 0..scale {
            pixels.extend_from_slice(&row);
        }
    }

    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, (width * scale) as u32, (height * scale) as u32);
    encoder.set_color(png::ColorType::Indexed);
    encoder.set_depth(png::BitDepth::One);
    encoder.set_palette([colors.background(), INK].concat());
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(&pixels).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The size of the PNG in Flipper pixels, and which of those are ink.
    fn read(png: &[u8], scale: usize) -> (usize, usize, Vec<(usize, usize)>) {
        let mut reader = png::Decoder::new(png).read_info().unwrap();
        let mut pixels = vec![0; reader.output_buffer_size()];
        let info = reader.next_frame(&mut pixels).unwrap();
        let (width, height) = (info.width as usize, info.height as usize);
        let is_ink = |x: usize, y: usize| pixels[y * info.line_size + x / 8] >> (7 - x % 8) & 1 == 1;
        let mut ink = Vec::new();
        for y in 0..height {
            for x in 0..width {
                // Every pixel of a square is the same: nothing is smoothed.
                assert_eq!(is_ink(x, y), is_ink(x / scale * scale, y / scale * scale), "{x},{y}");
                if is_ink(x, y) && x % scale == 0 && y % scale == 0 {
                    ink.push((x / scale, y / scale));
                }
            }
        }
        (width / scale, height / scale, ink)
    }

    #[test]
    fn png_has_each_pixel_in_place() {
        let mut data = vec![0u8; FRAME_BYTES];
        data[0] = 0b0000_0010; // x 0, y 1
        data[7 * WIDTH + 127] = 0b1000_0000; // x 127, y 63
        for scale in [1, 3, 4, 16] {
            let png = to_png(&data, Style { scale, ..Style::default() }).unwrap();
            assert_eq!(read(&png, scale), (128, 64, vec![(0, 1), (127, 63)]));
        }
    }

    #[test]
    fn png_is_turned_upright() {
        // One pixel near the framebuffer's top left corner: x 2, y 0.
        let mut data = vec![0u8; FRAME_BYTES];
        data[2] = 1;
        for (orientation, expected) in [
            (Orientation::Horizontal, (128, 64, vec![(2, 0)])),
            (Orientation::HorizontalFlip, (128, 64, vec![(125, 63)])),
            (Orientation::Vertical, (64, 128, vec![(63, 2)])),
            (Orientation::VerticalFlip, (64, 128, vec![(0, 125)])),
        ] {
            let png = to_png(&data, Style { orientation, ..Style::default() }).unwrap();
            assert_eq!(read(&png, 4), expected, "{orientation:?}");
        }
    }

    #[test]
    fn colors_are_of_the_panel_or_black_and_white() {
        for (colors, palette) in [
            (Colors::Panel, [0xff, 0x8c, 0x29, 0, 0, 0]),
            (Colors::Mono, [0xff, 0xff, 0xff, 0, 0, 0]),
        ] {
            let png = to_png(&[0; FRAME_BYTES], Style { colors, ..Style::default() }).unwrap();
            let reader = png::Decoder::new(png.as_slice()).read_info().unwrap();
            assert_eq!(reader.info().palette.as_deref(), Some(&palette[..]));
        }
    }

    #[test]
    fn wrong_sizes_are_refused() {
        assert!(to_png(&[0; 10], Style::default()).is_err());
        for scale in [0, 33] {
            assert!(to_png(&[0; FRAME_BYTES], Style { scale, ..Style::default() }).is_err());
        }
    }
}
