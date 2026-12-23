//! The icon images, embedded in the binary. Light is the white tile, dark the black one.

use super::Variant;

macro_rules! tile {
    ($dir:literal) => {
        [
            ("16x16/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/16.png")) as &[u8]),
            ("24x24/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/24.png"))),
            ("32x32/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/32.png"))),
            ("48x48/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/48.png"))),
            ("64x64/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/64.png"))),
            ("128x128/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/128.png"))),
            ("256x256/apps/glade.png", include_bytes!(concat!("../../../assets/icon/", $dir, "/256.png"))),
            ("scalable/apps/glade.svg", include_bytes!(concat!("../../../assets/icon/glade-", $dir, ".svg"))),
        ]
    };
}

type Files = [(&'static str, &'static [u8]); 8];
static LIGHT: Files = tile!("white");
static DARK: Files = tile!("black");

/// Every icon file, by its path in the hicolor icon theme.
pub fn files(icon: Variant) -> &'static Files {
    match icon {
        Variant::Light => &LIGHT,
        Variant::Dark => &DARK,
    }
}

/// The 256 px image, given to windows. The window manager scales it down.
pub fn window_png(icon: Variant) -> &'static [u8] {
    files(icon)[6].1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_png_has_the_size_its_folder_says() {
        for icon in [Variant::Light, Variant::Dark] {
            for (path, bytes) in files(icon).iter().filter(|(path, _)| path.ends_with(".png")) {
                let size: u32 = path.split('x').next().unwrap().parse().unwrap();
                let read = |at: usize| u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap());
                assert_eq!((read(16), read(20)), (size, size), "{icon:?} {path}");
            }
        }
        assert!(files(Variant::Light)[6].0.starts_with("256x256/"));
    }
}
