use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use crate::inference::tiles::Planar;

pub(crate) const FFMPEG_COMPONENT: &str = "runtime-ffmpeg";

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct VideoInfo {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) frame_rate: (u32, u32),
    pub(crate) frames: usize,
    pub(crate) has_audio: bool,
    pub(crate) has_alpha: bool,
}

const ENCODED_HEIGHT_MULTIPLE: usize = 8;

fn tool(name: &str) -> Result<PathBuf, String> {
    let platform = crate::install::manifest::current_platform();
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    Ok(crate::install::require(FFMPEG_COMPONENT)?
        .join("runtimes/ffmpeg")
        .join(platform)
        .join(file))
}

fn command(name: &str) -> Result<Command, String> {
    let mut command = Command::new(tool(name)?);
    command.arg("-hide_banner").arg("-loglevel").arg("error");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    Ok(command)
}

fn failure(name: &str, stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let message = text.lines().last().unwrap_or("").trim();
    format!("{name} failed: {message}")
}

fn parse_rate(value: &str) -> Option<(u32, u32)> {
    let (numerator, denominator) = value.split_once('/')?;
    let rate = (numerator.parse().ok()?, denominator.parse().ok()?);
    (rate.0 > 0 && rate.1 > 0).then_some(rate)
}

pub(crate) fn probe(path: &Path) -> Result<VideoInfo, String> {
    let output = command("ffprobe")?
        .args([
            "-count_packets",
            "-show_entries",
            "stream=codec_type,width,height,avg_frame_rate,r_frame_rate,nb_read_packets:stream_tags",
        ])
        .args(["-of", "json"])
        .arg(path)
        .output()
        .map_err(|error| format!("Could not start ffprobe: {error}"))?;
    if !output.status.success() {
        return Err(failure("ffprobe", &output.stderr));
    }
    let report: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("ffprobe returned invalid JSON: {error}"))?;
    let streams = report["streams"]
        .as_array()
        .ok_or("The video has no streams")?;
    let video = streams
        .iter()
        .find(|stream| stream["codec_type"] == "video")
        .ok_or("The file has no video stream")?;
    let dimension = |key: &str| {
        video[key]
            .as_u64()
            .filter(|value| (1..=16_384).contains(value))
            .map(|value| value as usize)
            .ok_or_else(|| format!("The video {key} is invalid"))
    };
    let frame_rate = ["avg_frame_rate", "r_frame_rate"]
        .iter()
        .find_map(|key| video[key].as_str().and_then(parse_rate))
        .ok_or("The video frame rate is invalid")?;
    let frames = video["nb_read_packets"]
        .as_str()
        .and_then(|value| value.parse().ok())
        .filter(|value| *value > 0)
        .ok_or("The video has no frames")?;
    let has_alpha = video["tags"].as_object().is_some_and(|tags| {
        tags.iter()
            .any(|(key, value)| key.eq_ignore_ascii_case("alpha_mode") && value == "1")
    });
    Ok(VideoInfo {
        width: dimension("width")?,
        height: dimension("height")?,
        frame_rate,
        frames,
        has_audio: streams.iter().any(|stream| stream["codec_type"] == "audio"),
        has_alpha,
    })
}

pub(crate) fn read_frames(path: &Path, info: &VideoInfo) -> Result<Vec<Planar>, String> {
    let mut child = command("ffmpeg")?
        .arg("-i")
        .arg(path)
        .args(["-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start ffmpeg: {error}"))?;
    let mut stderr = child.stderr.take().ok_or("ffmpeg has no error output")?;
    let errors = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        buffer
    });
    let mut stdout = child.stdout.take().ok_or("ffmpeg has no output")?;
    let plane = info.width * info.height;
    let mut buffer = vec![0u8; 3 * plane];
    let mut frames = Vec::new();
    loop {
        match stdout.read_exact(&mut buffer) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(error) => return Err(format!("Could not read decoded frames: {error}")),
        }
        let mut frame = Planar::new(3, info.height, info.width);
        for (index, pixel) in buffer.chunks_exact(3).enumerate() {
            for channel in 0..3 {
                frame.data[channel * plane + index] = pixel[channel] as f32 / 127.5 - 1.0;
            }
        }
        frames.push(frame);
    }
    let status = child.wait().map_err(|error| error.to_string())?;
    let stderr = errors.join().unwrap_or_default();
    if !status.success() {
        return Err(failure("ffmpeg", &stderr));
    }
    if frames.is_empty() {
        return Err("The video has no frames".to_string());
    }
    Ok(frames)
}

pub(crate) fn write_video(
    frames: &[Planar],
    frame_rate: (u32, u32),
    audio: Option<&Path>,
    output: &Path,
) -> Result<(usize, usize), String> {
    let (width, height) = (frames[0].width, frames[0].height);
    let encoded_height = height.next_multiple_of(ENCODED_HEIGHT_MULTIPLE);
    let mut command = command("ffmpeg")?;
    command
        .args(["-y", "-f", "rawvideo", "-pix_fmt", "rgb24"])
        .args(["-s", &format!("{width}x{encoded_height}")])
        .args(["-framerate", &format!("{}/{}", frame_rate.0, frame_rate.1)])
        .args(["-i", "-"]);
    if let Some(audio) = audio {
        command.arg("-i").arg(audio).args([
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:a",
            "libopus",
            "-shortest",
        ]);
    }
    command
        .args([
            "-c:v",
            "libvpx-vp9",
            "-crf",
            "18",
            "-b:v",
            "0",
            "-row-mt",
            "1",
        ])
        .args(["-pix_fmt", "yuv420p", "-f", "webm"])
        .arg(output)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start ffmpeg: {error}"))?;
    let mut stderr = child.stderr.take().ok_or("ffmpeg has no error output")?;
    let errors = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        buffer
    });
    let mut stdin = child.stdin.take().ok_or("ffmpeg has no input")?;
    let plane = width * height;
    let row = 3 * width;
    let mut buffer = vec![0u8; row * encoded_height];
    let written = frames.iter().try_for_each(|frame| {
        let (content, padding) = buffer.split_at_mut(3 * plane);
        for (index, pixel) in content.chunks_exact_mut(3).enumerate() {
            for channel in 0..3 {
                pixel[channel] = ((frame.data[channel * plane + index] + 1.0) * 127.5)
                    .round()
                    .clamp(0.0, 255.0) as u8;
            }
        }
        let last_row = &content[content.len() - row..];
        for padded_row in padding.chunks_exact_mut(row) {
            padded_row.copy_from_slice(last_row);
        }
        stdin.write_all(&buffer)
    });
    drop(stdin);
    let status = child.wait().map_err(|error| error.to_string())?;
    let stderr = errors.join().unwrap_or_default();
    if !status.success() {
        return Err(failure("ffmpeg", &stderr));
    }
    written.map_err(|error| format!("Could not encode the video: {error}"))?;
    Ok((width, encoded_height))
}
