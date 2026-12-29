use std::{
    io::{ErrorKind, Read, Write},
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    thread::JoinHandle,
};

use crate::inference::tiles::Planar;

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

fn command(name: &str) -> Result<Command, String> {
    let mut command = Command::new(crate::ffmpeg::tool(name)?);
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

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Channels {
    Rgb,
    Rgba,
}

impl Channels {
    fn count(self) -> usize {
        match self {
            Self::Rgb => 3,
            Self::Rgba => 4,
        }
    }

    fn raw_format(self) -> &'static str {
        match self {
            Self::Rgb => "rgb24",
            Self::Rgba => "rgba",
        }
    }

    fn encoder_arguments(self) -> &'static [&'static str] {
        match self {
            Self::Rgb => &["-pix_fmt", "yuv420p"],
            Self::Rgba => &[
                "-pix_fmt",
                "yuva420p",
                "-auto-alt-ref",
                "0",
                "-metadata:s:v:0",
                "alpha_mode=1",
            ],
        }
    }
}

struct Ffmpeg {
    child: Child,
    errors: Option<JoinHandle<Vec<u8>>>,
}

impl Ffmpeg {
    fn start(command: &mut Command) -> Result<Self, String> {
        let mut child = command
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("Could not start ffmpeg: {error}"))?;
        let mut stderr = child.stderr.take().ok_or("ffmpeg has no error output")?;
        let errors = std::thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = stderr.read_to_end(&mut buffer);
            buffer
        });
        Ok(Self {
            child,
            errors: Some(errors),
        })
    }

    fn finish(mut self) -> Result<(), String> {
        let status = self.child.wait().map_err(|error| error.to_string())?;
        let errors = self
            .errors
            .take()
            .and_then(|errors| errors.join().ok())
            .unwrap_or_default();
        if status.success() {
            Ok(())
        } else {
            Err(failure("ffmpeg", &errors))
        }
    }
}

impl Drop for Ffmpeg {
    fn drop(&mut self) {
        if self.errors.is_some() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

pub(crate) struct FrameReader {
    ffmpeg: Ffmpeg,
    frames: ChildStdout,
}

impl FrameReader {
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        let mut ffmpeg = Ffmpeg::start(
            command("ffmpeg")?
                .arg("-i")
                .arg(path)
                .args(["-map", "0:v:0", "-f", "rawvideo"])
                .args(["-pix_fmt", Channels::Rgb.raw_format(), "-"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped()),
        )?;
        let frames = ffmpeg.child.stdout.take().ok_or("ffmpeg has no output")?;
        Ok(Self { ffmpeg, frames })
    }

    pub(crate) fn read(&mut self, frame: &mut [u8]) -> Result<bool, String> {
        match self.frames.read_exact(frame) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == ErrorKind::UnexpectedEof => Ok(false),
            Err(error) => Err(format!("Could not read decoded frames: {error}")),
        }
    }

    pub(crate) fn finish(self) -> Result<(), String> {
        let Self { ffmpeg, frames } = self;
        drop(frames);
        ffmpeg.finish()
    }
}

pub(crate) struct FrameWriter {
    ffmpeg: Ffmpeg,
    frames: ChildStdin,
    row: usize,
    padding_rows: usize,
    encoded_height: usize,
}

impl FrameWriter {
    pub(crate) fn create(
        width: usize,
        height: usize,
        channels: Channels,
        frame_rate: (u32, u32),
        audio: Option<&Path>,
        output: &Path,
    ) -> Result<Self, String> {
        let encoded_height = height.next_multiple_of(ENCODED_HEIGHT_MULTIPLE);
        let mut command = command("ffmpeg")?;
        command
            .args(["-y", "-f", "rawvideo"])
            .args(["-pix_fmt", channels.raw_format()])
            .args(["-s", &format!("{width}x{encoded_height}")])
            .args(["-framerate", &format!("{}/{}", frame_rate.0, frame_rate.1)])
            .args(["-i", "-"]);
        if let Some(audio) = audio {
            command
                .arg("-i")
                .arg(audio)
                .args(["-map", "0:v:0", "-map", "1:a:0"])
                .args(["-c:a", "libopus", "-shortest"]);
        }
        command
            .args(["-c:v", "libvpx-vp9", "-crf", "18", "-b:v", "0"])
            .args(["-deadline", "good", "-cpu-used", "4", "-row-mt", "1"])
            .args(["-colorspace", "bt709"])
            .args(channels.encoder_arguments())
            .args(["-f", "webm"])
            .arg(output)
            .stdin(Stdio::piped())
            .stdout(Stdio::null());
        let mut ffmpeg = Ffmpeg::start(&mut command)?;
        let frames = ffmpeg.child.stdin.take().ok_or("ffmpeg has no input")?;
        Ok(Self {
            ffmpeg,
            frames,
            row: channels.count() * width,
            padding_rows: encoded_height - height,
            encoded_height,
        })
    }

    pub(crate) fn encoded_height(&self) -> usize {
        self.encoded_height
    }

    pub(crate) fn write(&mut self, frame: &[u8]) -> Result<(), String> {
        let last_row = &frame[frame.len() - self.row..];
        self.frames
            .write_all(frame)
            .and_then(|()| (0..self.padding_rows).try_for_each(|_| self.frames.write_all(last_row)))
            .map_err(|error| format!("Could not encode the video: {error}"))
    }

    pub(crate) fn finish(self) -> Result<(), String> {
        let Self { ffmpeg, frames, .. } = self;
        drop(frames);
        ffmpeg.finish()
    }
}

pub(crate) fn describe_output(
    (width, height): (usize, usize),
    frames: usize,
    frame_rate: (u32, u32),
    has_audio: bool,
) -> serde_json::Value {
    let fps = frame_rate.0 as f64 / frame_rate.1 as f64;
    serde_json::json!({
        "schemaVersion": 1,
        "output": {
            "fileName": "output.webm",
            "width": width,
            "height": height,
            "numFrames": frames,
            "fps": fps,
            "durationSeconds": frames as f64 / fps,
            "hasAudio": has_audio,
        },
    })
}

pub(crate) fn read_frames(path: &Path, info: &VideoInfo) -> Result<Vec<Planar>, String> {
    let mut reader = FrameReader::open(path)?;
    let plane = info.width * info.height;
    let mut buffer = vec![0u8; 3 * plane];
    let mut frames = Vec::new();
    while reader.read(&mut buffer)? {
        let mut frame = Planar::new(3, info.height, info.width);
        for (index, pixel) in buffer.chunks_exact(3).enumerate() {
            for channel in 0..3 {
                frame.data[channel * plane + index] = pixel[channel] as f32 / 127.5 - 1.0;
            }
        }
        frames.push(frame);
    }
    reader.finish()?;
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
    let mut writer = FrameWriter::create(width, height, Channels::Rgb, frame_rate, audio, output)?;
    let plane = width * height;
    let mut buffer = vec![0u8; 3 * plane];
    let written = frames.iter().try_for_each(|frame| {
        for (index, pixel) in buffer.chunks_exact_mut(3).enumerate() {
            for channel in 0..3 {
                pixel[channel] = ((frame.data[channel * plane + index] + 1.0) * 127.5)
                    .round()
                    .clamp(0.0, 255.0) as u8;
            }
        }
        writer.write(&buffer)
    });
    let encoded_height = writer.encoded_height();
    writer.finish()?;
    written?;
    Ok((width, encoded_height))
}

#[cfg(test)]
mod tests {
    use super::*;

    const COLORS: [[u8; 3]; 4] = [[200, 40, 40], [40, 180, 60], [40, 60, 200], [224, 172, 140]];
    const PATCH: usize = 32;

    #[test]
    #[ignore = "needs the installed FFmpeg component; set MACHDOCH_COMPONENTS_DIR"]
    fn written_videos_state_and_keep_their_colors() {
        crate::ffmpeg::use_installed_ffmpeg();
        let (width, height) = (PATCH * COLORS.len(), 64);
        for (channels, name) in [(Channels::Rgb, "opaque"), (Channels::Rgba, "transparent")] {
            let path = std::env::temp_dir().join(format!(
                "machdoch-colors-{name}-{}.webm",
                std::process::id()
            ));
            let frame: Vec<u8> = (0..width * height)
                .flat_map(|index| {
                    let [red, green, blue] = COLORS[index % width / PATCH];
                    [red, green, blue, 255].into_iter().take(channels.count())
                })
                .collect();
            let mut writer =
                FrameWriter::create(width, height, channels, (12, 1), None, &path).unwrap();
            for _ in 0..3 {
                writer.write(&frame).unwrap();
            }
            writer.finish().unwrap();

            let report = command("ffprobe")
                .unwrap()
                .args(["-show_entries", "stream=color_space", "-of", "csv=p=0"])
                .arg(&path)
                .output()
                .unwrap();
            assert_eq!(String::from_utf8_lossy(&report.stdout).trim(), "bt709");
            assert_eq!(probe(&path).unwrap().has_alpha, channels == Channels::Rgba);

            let mut decoded = vec![0; 3 * width * height];
            let mut reader = FrameReader::open(&path).unwrap();
            assert!(reader.read(&mut decoded).unwrap());
            drop(reader);
            std::fs::remove_file(&path).unwrap();
            for (patch, expected) in COLORS.iter().enumerate() {
                let start = 3 * (width * height / 2 + patch * PATCH + PATCH / 2);
                for (measured, expected) in decoded[start..start + 3].iter().zip(expected) {
                    assert!(
                        measured.abs_diff(*expected) <= 4,
                        "{name}: {measured} {expected}"
                    );
                }
            }
        }
    }
}
