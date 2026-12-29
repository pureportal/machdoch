use std::ops::Range;

use roxmltree::{Document, Node};

const TOO_DETAILED: &str =
    "The image is too detailed for a complete SVG. Choose a simpler image, then try again.";
const MALFORMED: &str = "The model drew an unreadable SVG. Try again with a simpler image.";
const ROOT_END: &str = "</svg>";
const WHITE_THRESHOLD: u8 = 245;

pub(super) fn extract(text: &str) -> Result<&str, String> {
    let start = text
        .match_indices("<svg")
        .map(|(position, _)| position)
        .find(|position| {
            text[position + 4..].starts_with(|next: char| next.is_ascii_whitespace() || next == '>')
        })
        .ok_or("The model drew no SVG. Choose another image, then try again.")?;
    let source = &text[start..];
    let mut complete = source
        .match_indices(ROOT_END)
        .map(|(position, _)| &source[..position + ROOT_END.len()])
        .peekable();
    if complete.peek().is_none() {
        return Err(TOO_DETAILED.to_string());
    }
    complete
        .find(|candidate| Document::parse(candidate).is_ok())
        .ok_or_else(|| MALFORMED.to_string())
}

fn canvas(root: Node) -> Result<[f64; 4], String> {
    let invalid = "The model drew an SVG without valid dimensions. Try again.";
    let values = root
        .attribute("viewBox")
        .unwrap_or_default()
        .split(|character: char| character.is_ascii_whitespace() || character == ',')
        .filter(|value| !value.is_empty())
        .map(str::parse::<f64>)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid)?;
    match values[..] {
        [left, top, width, height]
            if values.iter().all(|value| value.is_finite()) && width.min(height) > 0.0 =>
        {
            Ok([left, top, width, height])
        }
        _ => Err(invalid.to_string()),
    }
}

fn is_white(color: &str) -> bool {
    let color = color.trim().to_ascii_lowercase();
    let Some(digits) = color.strip_prefix('#') else {
        return color == "white";
    };
    let channels: Option<Vec<u8>> = match digits.len() {
        3 => digits
            .chars()
            .map(|digit| digit.to_digit(16).map(|value| value as u8 * 17))
            .collect(),
        6 if digits.is_ascii() => (0..3)
            .map(|index| u8::from_str_radix(&digits[2 * index..2 * index + 2], 16).ok())
            .collect(),
        _ => None,
    };
    channels.is_some_and(|channels| channels.iter().all(|value| *value >= WHITE_THRESHOLD))
}

fn white_backgrounds(root: Node) -> Vec<Range<usize>> {
    let mut ranges = Vec::new();
    for group in root
        .children()
        .filter(|node| node.tag_name().name() == "g" && node.attribute("id") == Some("background"))
    {
        let shapes: Vec<Node> = group.children().filter(Node::is_element).collect();
        let white: Vec<Range<usize>> = shapes
            .iter()
            .filter(|shape| {
                shape
                    .attribute("fill")
                    .or_else(|| group.attribute("fill"))
                    .is_some_and(is_white)
            })
            .map(Node::range)
            .collect();
        if white.len() == shapes.len() {
            ranges.push(group.range());
        } else {
            ranges.extend(white);
        }
    }
    ranges
}

fn rounded(value: f64) -> String {
    let text = format!("{value:.2}");
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

pub(super) fn fit_to_source(
    svg: &str,
    (width, height): (u32, u32),
    transparent: bool,
) -> Result<String, String> {
    let document = Document::parse(svg).map_err(|_| MALFORMED)?;
    let root = document.root_element();
    let [left, top, canvas_width, canvas_height] = canvas(root)?;
    let longest = f64::from(width.max(height));
    let content_width = canvas_width * f64::from(width) / longest;
    let content_height = canvas_height * f64::from(height) / longest;
    let view = [
        left + (canvas_width - content_width) / 2.0,
        top + (canvas_height - content_height) / 2.0,
        content_width,
        content_height,
    ]
    .map(rounded)
    .join(" ");
    let mut removed: Vec<Range<usize>> = root
        .attributes()
        .filter(|attribute| matches!(attribute.name(), "viewBox" | "width" | "height"))
        .map(|attribute| attribute.range())
        .collect();
    if transparent {
        removed.extend(white_backgrounds(root));
    }
    removed.sort_by_key(|range| range.start);
    let mut fitted = svg.to_string();
    for range in removed.into_iter().rev() {
        fitted.replace_range(range, "");
    }
    fitted.insert_str(
        "<svg".len(),
        &format!(r#" width="{width}" height="{height}" viewBox="{view}""#),
    );
    Ok(fitted)
}
