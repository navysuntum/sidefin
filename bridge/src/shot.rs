//! Screenshots: a PNG as a new file in a folder, or as the clipboard's image.

use std::borrow::Cow;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{is_separator, Path, PathBuf};

const DEFAULT_FOLDER: &str = "~/Pictures/Flipper";

/// A full path from the one in the settings: `~` is the home folder, none the default.
fn folder(text: &str, home: Option<PathBuf>) -> Result<PathBuf, String> {
    let text = if text.trim().is_empty() { DEFAULT_FOLDER } else { text.trim() };
    let path = match text.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(is_separator) => {
            home.ok_or("the home folder is not known")?.join(rest.trim_start_matches(is_separator))
        }
        _ => PathBuf::from(text),
    };
    if path.is_absolute() {
        Ok(path.components().collect()) // with the separators of the system
    } else {
        let root = if cfg!(windows) { "a drive, as C:\\," } else { "/" };
        Err(format!("{text} is not a full path: start it with {root} or ~/"))
    }
}

/// Writes `flipper_<stamp>.png`, or `flipper_<stamp>_2.png` and on where that is taken.
fn write_new(folder: &Path, stamp: &str, png: &[u8]) -> Result<PathBuf, String> {
    fs::create_dir_all(folder).map_err(|e| format!("cannot create {}: {e}", folder.display()))?;
    let mut number = 1;
    loop {
        let suffix = if number == 1 { String::new() } else { format!("_{number}") };
        let path = folder.join(format!("flipper_{stamp}{suffix}.png"));
        // `create_new` checks and creates in one step, so no file is ever replaced.
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                return match file.write_all(png) {
                    Ok(()) => Ok(path),
                    Err(e) => {
                        let _ = fs::remove_file(&path); // ours, and only half written
                        Err(format!("cannot write {}: {e}", path.display()))
                    }
                };
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => number += 1,
            Err(e) => return Err(format!("cannot write {}: {e}", path.display())),
        }
    }
}

pub fn save(png: &[u8], folder_text: &str) -> Result<String, String> {
    let folder = folder(folder_text, std::env::home_dir())?;
    let stamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    Ok(write_new(&folder, &stamp, png)?.display().to_string())
}

/// The PNG's pixels as the clipboard takes them.
fn to_rgba(png: &[u8]) -> Result<arboard::ImageData<'static>, String> {
    let mut decoder = png::Decoder::new(png);
    decoder.set_transformations(png::Transformations::EXPAND);
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let mut rgb = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut rgb).map_err(|e| e.to_string())?;
    let bytes: Vec<u8> = rgb[..info.buffer_size()]
        .chunks_exact(3)
        .flat_map(|p| [p[0], p[1], p[2], 0xff])
        .collect();
    Ok(arboard::ImageData {
        width: info.width as usize,
        height: info.height as usize,
        bytes: Cow::Owned(bytes),
    })
}

/// On Linux a copied picture lives in the program it came from, so this is kept
/// for as long as the bridge runs.
#[derive(Default)]
pub struct Clipboard(Option<arboard::Clipboard>);

impl Clipboard {
    pub fn copy(&mut self, png: &[u8]) -> Result<(), String> {
        let image = to_rgba(png)?;
        self.set(image).map_err(|e| {
            self.0 = None; // the next try connects anew
            format!("cannot use the clipboard: {e}")
        })
    }

    fn set(&mut self, image: arboard::ImageData) -> Result<(), arboard::Error> {
        let clipboard = match &mut self.0 {
            Some(clipboard) => clipboard,
            none => none.insert(arboard::Clipboard::new()?),
        };
        clipboard.set_image(image)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::screen::{self, Colors, Orientation, Style};

    #[test]
    fn folders_are_full_paths() {
        let root = if cfg!(windows) { "C:/home/me" } else { "/home/me" };
        let home = || Some(PathBuf::from(root));
        assert_eq!(folder("", home()).unwrap(), Path::new(root).join("Pictures/Flipper"));
        assert_eq!(folder(" ~/a b ", home()).unwrap(), Path::new(root).join("a b"));
        assert_eq!(folder("~", home()).unwrap(), Path::new(root));
        let full = if cfg!(windows) { r"C:\tmp\x" } else { "/tmp/x" };
        assert_eq!(folder(full, None).unwrap(), Path::new(full));
        assert!(folder("shots", home()).is_err());
        assert!(folder("~other/x", home()).is_err());
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let root = std::env::temp_dir().join(format!("flipper-shot-{}", std::process::id()));
        let folder = root.join("new/deep");
        let names: Vec<_> = [b"1", b"2", b"3"]
            .iter()
            .map(|png| write_new(&folder, "S", *png).unwrap())
            .collect();
        assert_eq!(names, ["flipper_S.png", "flipper_S_2.png", "flipper_S_3.png"].map(|n| folder.join(n)));
        assert_eq!(fs::read(&names[0]).unwrap(), b"1");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_clipboard_gets_the_pixels_of_the_png() {
        let mut data = vec![0u8; screen::FRAME_BYTES];
        data[0] = 1;
        let style = Style { scale: 2, colors: Colors::Mono, orientation: Orientation::Horizontal };
        let image = to_rgba(&screen::to_png(&data, style).unwrap()).unwrap();
        assert_eq!((image.width, image.height), (256, 128));
        assert_eq!(image.bytes[..12], [0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    }
}
