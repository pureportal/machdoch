use std::path::PathBuf;

use image::RgbImage;
use tokio_util::sync::CancellationToken;

use super::{
    canvas, convert::relative_positions, document, is_repeating, study, Picture, CANVAS,
    REPEAT_WINDOW,
};
use crate::inference::{runtime, test_support};

#[test]
fn images_are_centered_on_a_gray_square() {
    let image = RgbImage::from_pixel(400, 200, image::Rgb([255, 255, 255]));
    assert_eq!(canvas::fitted_size((400, 200)), (2048, 1024));
    assert_eq!(canvas::fitted_size((1, 4000)), (1, 2048));
    let pixels = canvas::pixels(&image);
    assert_eq!(pixels.len(), 3 * CANVAS * CANVAS);
    let at = |x: usize, y: usize| pixels[y * CANVAS + x];
    assert!(at(1024, 511) < 0.0);
    assert_eq!(at(1024, 512), 1.0);
    assert_eq!(at(1024, 1535), 1.0);
    assert!(at(1024, 1536) < 0.0);
}

#[test]
fn relative_positions_run_from_the_query_to_the_key() {
    let (shape, table) = relative_positions(&[-1.0, 0.0, 1.0], 1);
    assert_eq!(shape, [2, 1, 2]);
    assert_eq!(table, [0.0, -1.0, 1.0, 0.0]);
}

#[test]
fn endless_patterns_are_recognized() {
    let varied: Vec<i32> = (0..REPEAT_WINDOW as i32).collect();
    let pattern: Vec<i32> = (0..REPEAT_WINDOW as i32).map(|index| index % 150).collect();
    assert!(!is_repeating(&varied));
    assert!(!is_repeating(&pattern[1..]));
    assert!(is_repeating(&pattern));
    assert!(is_repeating(&[varied, pattern].concat()));
}

#[test]
fn the_first_complete_svg_is_kept() {
    let svg = r#"<svg viewBox="0 0 8 8"><svg viewBox="0 0 1 1"></svg><path d="M0 0"/></svg>"#;
    assert_eq!(
        document::extract(&format!("Here: <svgx> {svg} and <svg></svg>")).unwrap(),
        svg
    );
    assert!(document::extract("no drawing")
        .unwrap_err()
        .contains("no SVG"));
    assert!(document::extract("<svg><path d='M0")
        .unwrap_err()
        .contains("too detailed"));
    assert!(document::extract("<svg><path></svg>")
        .unwrap_err()
        .contains("unreadable"));
}

#[test]
fn the_drawing_takes_the_shape_of_the_source() {
    let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><g id="background"><path fill="#fff" d="M0 0H1024V1024H0Z"/><path fill="#ff0000" d="M0 0"/></g><path fill="#fff" d="M1 1"/></svg>"##;
    let fitted = document::fit_to_source(svg, (400, 200), false).unwrap();
    let root = roxmltree::Document::parse(&fitted).unwrap();
    let root = root.root_element();
    assert_eq!(root.attribute("viewBox"), Some("0 256 1024 512"));
    assert_eq!(root.attribute("width"), Some("400"));
    assert_eq!(root.attribute("height"), Some("200"));
    assert!(fitted.contains(r##"fill="#fff" d="M0 0H1024V1024H0Z""##));
    let transparent = document::fit_to_source(svg, (200, 200), true).unwrap();
    assert!(!transparent.contains("M0 0H1024V1024H0Z"));
    assert!(transparent.contains("#ff0000"));
    assert!(transparent.contains("M1 1"));
    let empty =
        r##"<svg viewBox="0,0,8,8"><g id="background" fill="white"><path d="M0 0"/></g></svg>"##;
    let transparent = document::fit_to_source(empty, (8, 8), true).unwrap();
    assert!(!transparent.contains("<g"));
    assert!(document::fit_to_source("<svg/>", (8, 8), false).is_err());
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with Unlimited SVG and MACHDOCH_SVG_FIXTURE with <name>.png and <name>.bin reference embeddings"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_SVG_FIXTURE").unwrap());
    let runtime = runtime::runtime_at(&root, test_support::backend()).unwrap();
    let references: Vec<PathBuf> = std::fs::read_dir(&folder)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "bin"))
        .collect();
    let pictures: Vec<Picture> = references
        .iter()
        .map(|path| Picture {
            image: image::open(path.with_extension("png")).unwrap().to_rgb8(),
            transparent: false,
        })
        .collect();
    let subjects = study(&root, runtime, &pictures, &CancellationToken::new()).unwrap();
    assert!(!subjects.is_empty());
    for (path, subject) in references.iter().zip(&subjects) {
        let reference: Vec<f32> = std::fs::read(path)
            .unwrap()
            .chunks_exact(4)
            .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
            .collect();
        let product = |left: &[f32], right: &[f32]| -> f64 {
            left.iter().zip(right).map(|(a, b)| f64::from(a * b)).sum()
        };
        let similarity = product(&subject.embeddings, &reference)
            / (product(&subject.embeddings, &subject.embeddings) * product(&reference, &reference))
                .sqrt();
        eprintln!("{} similarity {similarity:.6}", path.display());
        assert!(similarity > 0.99);
    }
}
